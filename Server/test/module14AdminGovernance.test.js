import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

import UserModel from '../Models/userModel.js';
import AdminLogModel from '../Models/adminLogModel.js';
import authMiddleWare from '../Middleware/authMiddleWare.js';
import adminMiddleWare from '../Middleware/adminMiddleWare.js';
import { loginUser } from '../Controllers/AuthController.js';
import { updateUser, deleteUser } from '../Controllers/UserController.js';
import {
    getAdminOverview,
    getAdminUsers,
    getAdminUserDetails,
    updateUserRole,
    banUser,
    unbanUser
} from '../Controllers/AdminController.js';

const TEST_SECRET = 'MERN_SECRET_KEY_2026';
process.env.JWT_KEY = TEST_SECRET;

function createMockRes() {
    const res = {
        statusCode: 200,
        data: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.data = payload;
            return this;
        }
    };
    return res;
}

function createChainableQuery(result) {
    return {
        sort() {
            return this;
        },
        skip() {
            return this;
        },
        limit() {
            return Promise.resolve(result);
        }
    };
}

describe('Module 1.4: Admin Dashboard & Governance', () => {

    describe('Part A: Admin Authorization Middleware (adminMiddleWare)', () => {
        test('Rejects unauthenticated requests with 401', async () => {
            const req = { headers: {} };
            const res = createMockRes();
            let nextCalled = false;

            await adminMiddleWare(req, res, () => { nextCalled = true; });
            assert.equal(res.statusCode, 401);
            assert.equal(nextCalled, false);
        });

        test('Rejects normal users with 403 even if JWT payload claims isAdmin: true (verifies against MongoDB)', async () => {
            const normalUserId = new mongoose.Types.ObjectId().toString();
            const forgedClaimToken = jwt.sign(
                { id: normalUserId, email: 'member@nexora.com', isAdmin: true, tokenVersion: 0 },
                TEST_SECRET
            );

            const originalFindById = UserModel.findById;
            UserModel.findById = async () => ({
                _id: normalUserId,
                email: 'member@nexora.com',
                isAdmin: false, // MongoDB confirms user is NOT an admin
                isDeactivated: false,
                isBanned: false,
                tokenVersion: 0
            });

            try {
                const req = { headers: { authorization: `Bearer ${forgedClaimToken}` }, body: {} };
                const res = createMockRes();
                let nextCalled = false;

                await adminMiddleWare(req, res, () => { nextCalled = true; });
                assert.equal(res.statusCode, 403);
                assert.match(res.data.message, /Administrator privileges required/i);
                assert.equal(nextCalled, false);
            } finally {
                UserModel.findById = originalFindById;
            }
        });

        test('Allows access when MongoDB confirms active isAdmin === true', async () => {
            const adminId = new mongoose.Types.ObjectId().toString();
            const adminToken = jwt.sign(
                { id: adminId, email: 'admin@nexora.com', isAdmin: true, tokenVersion: 0 },
                TEST_SECRET
            );

            const originalFindById = UserModel.findById;
            UserModel.findById = async () => ({
                _id: adminId,
                email: 'admin@nexora.com',
                username: 'root_admin',
                isAdmin: true,
                isDeactivated: false,
                isBanned: false,
                tokenVersion: 0
            });

            try {
                const req = { headers: { authorization: `Bearer ${adminToken}` }, body: {} };
                const res = createMockRes();
                let nextCalled = false;

                await adminMiddleWare(req, res, () => { nextCalled = true; });
                assert.equal(nextCalled, true);
                assert.equal(req.userId, adminId);
                assert.equal(req.adminUser.isAdmin, true);
            } finally {
                UserModel.findById = originalFindById;
            }
        });

        test('Users cannot promote themselves to admin through profile updates (updateUser)', async () => {
            const userId = new mongoose.Types.ObjectId().toString();
            let appliedUpdate = null;

            const originalFindAndUpdate = UserModel.findByIdAndUpdate;
            UserModel.findByIdAndUpdate = async (_id, op) => {
                appliedUpdate = op.$set;
                return {
                    _id: userId,
                    email: 'member@nexora.com',
                    firstname: 'Member',
                    isAdmin: false,
                    _doc: { _id: userId, email: 'member@nexora.com', firstname: 'Member', isAdmin: false }
                };
            };

            try {
                const req = {
                    params: { id: userId },
                    userId,
                    body: {
                        firstname: 'Updated',
                        isAdmin: true,
                        isBanned: false
                    }
                };
                const res = createMockRes();
                await updateUser(req, res);

                assert.equal(res.statusCode, 200);
                assert.equal(appliedUpdate.isAdmin, undefined);
                assert.equal(appliedUpdate.isBanned, undefined);
            } finally {
                UserModel.findByIdAndUpdate = originalFindAndUpdate;
            }
        });
    });

    describe('Part B: Admin User Management, Pagination, Search & Sanitization', () => {
        test('getAdminOverview returns accurate user counts from database', async () => {
            const originalCount = UserModel.countDocuments;
            UserModel.countDocuments = async (query) => {
                if (Object.keys(query).length === 0) return 42;
                if (query.isAdmin === true) return 3;
                if (query.isDeactivated === true) return 4;
                if (query.isBanned === true) return 2;
                return 36; // active
            };

            try {
                const res = createMockRes();
                await getAdminOverview({}, res);
                assert.equal(res.statusCode, 200);
                assert.deepEqual(res.data, {
                    totalUsers: 42,
                    activeUsers: 36,
                    deactivatedUsers: 4,
                    bannedUsers: 2,
                    adminUsers: 3
                });
            } finally {
                UserModel.countDocuments = originalCount;
            }
        });

        test('getAdminUsers supports pagination, search, status filtering, and never exposes sensitive tokens or hashes', async () => {
            const sampleId = new mongoose.Types.ObjectId().toString();
            let capturedFilter = null;

            const originalFind = UserModel.find;
            const originalCount = UserModel.countDocuments;

            UserModel.find = (filter) => {
                capturedFilter = filter;
                return createChainableQuery([
                    {
                        _id: sampleId,
                        username: 'alex_creator',
                        firstname: 'Alex',
                        lastname: 'Creator',
                        email: 'alex@nexora.com',
                        password: 'SECRET_BCRYPT_HASH',
                        passwordResetToken: 'SECRET_RESET_HASH',
                        passwordResetExpires: new Date(),
                        tokenVersion: 4,
                        isAdmin: false,
                        isPrivate: true,
                        isDeactivated: false,
                        isBanned: true,
                        banReason: 'Spam violations',
                        followers: ['u1', 'u2'],
                        following: ['u3'],
                        createdAt: new Date()
                    }
                ]);
            };
            UserModel.countDocuments = async () => 15;

            try {
                const req = {
                    query: {
                        page: '2',
                        limit: '5',
                        search: 'alex',
                        status: 'banned'
                    }
                };
                const res = createMockRes();
                await getAdminUsers(req, res);

                assert.equal(res.statusCode, 200);
                assert.equal(capturedFilter.isBanned, true);
                assert.ok(Array.isArray(capturedFilter.$or));
                assert.equal(res.data.pagination.page, 2);
                assert.equal(res.data.pagination.limit, 5);
                assert.equal(res.data.pagination.total, 15);
                assert.equal(res.data.pagination.totalPages, 3);

                const returned = res.data.users[0];
                assert.equal(returned.username, 'alex_creator');
                assert.equal(returned.password, undefined);
                assert.equal(returned.passwordResetToken, undefined);
                assert.equal(returned.passwordResetExpires, undefined);
                assert.equal(returned.tokenVersion, undefined);
            } finally {
                UserModel.find = originalFind;
                UserModel.countDocuments = originalCount;
            }
        });

        test('getAdminUserDetails omits sensitive credentials and returns recent audit logs', async () => {
            const targetId = new mongoose.Types.ObjectId().toString();
            const originalFindById = UserModel.findById;
            const originalLogFind = AdminLogModel.find;

            UserModel.findById = async () => ({
                _id: targetId,
                username: 'target_member',
                firstname: 'Target',
                lastname: 'Member',
                email: 'target@nexora.com',
                password: 'HASHED_PASSWORD',
                passwordResetToken: 'HASHED_TOKEN',
                isAdmin: false,
                isBanned: false,
                isDeactivated: false
            });
            AdminLogModel.find = () => createChainableQuery([
                { _id: 'log1', action: 'UNBAN_USER', adminId: 'admin1', targetUserId: targetId }
            ]);

            try {
                const res = createMockRes();
                await getAdminUserDetails({ params: { id: targetId } }, res);
                assert.equal(res.statusCode, 200);
                assert.equal(res.data.user.password, undefined);
                assert.equal(res.data.user.passwordResetToken, undefined);
                assert.equal(res.data.recentLogs.length, 1);
            } finally {
                UserModel.findById = originalFindById;
                AdminLogModel.find = originalLogFind;
            }
        });
    });

    describe('Part B & E: Role Management, Last Admin Protection, Ban/Unban & Activity Logs', () => {
        test('Blocks demoting or deleting the last active administrator', async () => {
            const onlyAdminId = new mongoose.Types.ObjectId().toString();
            const originalFindById = UserModel.findById;
            const originalCount = UserModel.countDocuments;

            UserModel.findById = async () => ({
                _id: onlyAdminId,
                username: 'sole_admin',
                isAdmin: true,
                isDeactivated: false,
                isBanned: false
            });
            UserModel.countDocuments = async () => 1; // Only 1 active admin exists

            try {
                // Attempt to demote last active admin
                const demoteRes = createMockRes();
                await updateUserRole(
                    {
                        params: { id: onlyAdminId },
                        userId: onlyAdminId,
                        adminUser: { username: 'sole_admin' },
                        body: { isAdmin: false }
                    },
                    demoteRes
                );
                assert.equal(demoteRes.statusCode, 400);
                assert.match(demoteRes.data.message, /last active administrator/i);

                // Attempt to delete last active admin
                const deleteRes = createMockRes();
                await deleteUser(
                    {
                        params: { id: onlyAdminId },
                        userId: onlyAdminId,
                        body: {}
                    },
                    deleteRes
                );
                assert.equal(deleteRes.statusCode, 400);
                assert.match(deleteRes.data.message, /last active administrator/i);
            } finally {
                UserModel.findById = originalFindById;
                UserModel.countDocuments = originalCount;
            }
        });

        test('Records AdminLog entries when promoting and demoting when multiple admins exist', async () => {
            const actingAdminId = new mongoose.Types.ObjectId().toString();
            const targetId = new mongoose.Types.ObjectId().toString();
            const createdLogs = [];

            let targetState = {
                _id: targetId,
                username: 'promoted_user',
                email: 'promo@nexora.com',
                isAdmin: false,
                isDeactivated: false,
                isBanned: false
            };

            const originalFindById = UserModel.findById;
            const originalCount = UserModel.countDocuments;
            const originalUpdate = UserModel.findByIdAndUpdate;
            const originalCreateLog = AdminLogModel.create;

            UserModel.findById = async () => ({ ...targetState });
            UserModel.countDocuments = async () => 2; // 2 active admins exist
            UserModel.findByIdAndUpdate = async (_id, op) => {
                targetState = { ...targetState, ...op.$set };
                return targetState;
            };
            AdminLogModel.create = async (entry) => {
                createdLogs.push(entry);
                return entry;
            };

            try {
                const promoteRes = createMockRes();
                await updateUserRole(
                    {
                        params: { id: targetId },
                        userId: actingAdminId,
                        adminUser: { username: 'super_admin' },
                        body: { isAdmin: true, reason: 'Community moderator promotion' }
                    },
                    promoteRes
                );
                assert.equal(promoteRes.statusCode, 200);
                assert.equal(promoteRes.data.user.isAdmin, true);
                assert.equal(createdLogs[0].action, 'PROMOTE_ADMIN');
                assert.equal(createdLogs[0].adminId, actingAdminId);
                assert.equal(createdLogs[0].targetUserId, targetId);

                const demoteRes = createMockRes();
                await updateUserRole(
                    {
                        params: { id: targetId },
                        userId: actingAdminId,
                        adminUser: { username: 'super_admin' },
                        body: { isAdmin: false }
                    },
                    demoteRes
                );
                assert.equal(demoteRes.statusCode, 200);
                assert.equal(demoteRes.data.user.isAdmin, false);
                assert.equal(createdLogs[1].action, 'DEMOTE_ADMIN');
            } finally {
                UserModel.findById = originalFindById;
                UserModel.countDocuments = originalCount;
                UserModel.findByIdAndUpdate = originalUpdate;
                AdminLogModel.create = originalCreateLog;
            }
        });

        test('Ban requires reason, blocks login & protected endpoints, preserves deactivation on unban, and logs activity', async () => {
            const adminId = new mongoose.Types.ObjectId().toString();
            const targetId = new mongoose.Types.ObjectId().toString();
            const salt = await bcrypt.genSalt(10);
            const passHash = await bcrypt.hash('UserPass1!', salt);
            const createdLogs = [];

            let targetDoc = {
                _id: targetId,
                username: 'bad_actor',
                email: 'bad@nexora.com',
                password: passHash,
                isAdmin: false,
                isDeactivated: true, // Already user-deactivated; ban & unban must keep deactivation distinct
                isBanned: false,
                banReason: null,
                bannedAt: null,
                tokenVersion: 0,
                _doc: null
            };
            targetDoc._doc = { ...targetDoc };

            const originalFindById = UserModel.findById;
            const originalFindOne = UserModel.findOne;
            const originalUpdate = UserModel.findByIdAndUpdate;
            const originalCreateLog = AdminLogModel.create;

            UserModel.findById = async () => ({ ...targetDoc });
            UserModel.findOne = async () => ({ ...targetDoc, _doc: { ...targetDoc } });
            UserModel.findByIdAndUpdate = async (_id, op) => {
                targetDoc = { ...targetDoc, ...op.$set };
                targetDoc._doc = { ...targetDoc };
                return targetDoc;
            };
            AdminLogModel.create = async (entry) => {
                createdLogs.push(entry);
                return entry;
            };

            try {
                // Ban without reason must be rejected
                const noReasonRes = createMockRes();
                await banUser(
                    {
                        params: { id: targetId },
                        userId: adminId,
                        adminUser: { username: 'mod_admin' },
                        body: { reason: ' ' }
                    },
                    noReasonRes
                );
                assert.equal(noReasonRes.statusCode, 400);

                // Valid ban succeeds without deleting account
                const activeToken = jwt.sign(
                    { id: targetId, email: targetDoc.email, tokenVersion: 0 },
                    TEST_SECRET
                );
                const banRes = createMockRes();
                await banUser(
                    {
                        params: { id: targetId },
                        userId: adminId,
                        adminUser: { username: 'mod_admin' },
                        body: { reason: 'Repeated harassment' }
                    },
                    banRes
                );
                assert.equal(banRes.statusCode, 200);
                assert.equal(banRes.data.user.isBanned, true);
                assert.equal(banRes.data.user.banReason, 'Repeated harassment');
                assert.equal(createdLogs[0].action, 'BAN_USER');
                assert.equal(createdLogs[0].reason, 'Repeated harassment');

                // Banned user cannot log in
                const loginRes = createMockRes();
                await loginUser({ body: { email: 'bad@nexora.com', password: 'UserPass1!' } }, loginRes);
                assert.equal(loginRes.statusCode, 403);
                assert.match(loginRes.data.message, /banned/i);

                // Banned user token rejected on protected endpoints
                const mwRes = createMockRes();
                let nextCalled = false;
                await authMiddleWare(
                    { headers: { authorization: `Bearer ${activeToken}` }, body: {} },
                    mwRes,
                    () => { nextCalled = true; }
                );
                assert.equal(mwRes.statusCode, 401);
                assert.equal(nextCalled, false);

                // Unban lifts ban while keeping isDeactivated: true untouched
                const unbanRes = createMockRes();
                await unbanUser(
                    {
                        params: { id: targetId },
                        userId: adminId,
                        adminUser: { username: 'mod_admin' },
                        body: { reason: 'Appeal approved' }
                    },
                    unbanRes
                );
                assert.equal(unbanRes.statusCode, 200);
                assert.equal(unbanRes.data.user.isBanned, false);
                assert.equal(unbanRes.data.user.banReason, null);
                assert.equal(unbanRes.data.user.isDeactivated, true);
                assert.equal(createdLogs[1].action, 'UNBAN_USER');
            } finally {
                UserModel.findById = originalFindById;
                UserModel.findOne = originalFindOne;
                UserModel.findByIdAndUpdate = originalUpdate;
                AdminLogModel.create = originalCreateLog;
            }
        });
    });
});
