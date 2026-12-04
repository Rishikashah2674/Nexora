import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import UserModel from '../Models/userModel.js';
import { checkUsername, updateUser, getUser } from '../Controllers/UserController.js';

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

describe('Module 1.2: Profile Details, Cover Photo & Username Editing', () => {

    describe('Username Availability with Self-Exclusion (checkUsername)', () => {
        test('Allows user to keep their current username via userId query param', async () => {
            const currentUserId = '64a1b2c3d4e5f6a7b8c9d001';
            const req = {
                params: { username: 'current_user_handle' },
                query: { userId: currentUserId }
            };
            const res = createMockRes();

            const originalFindOne = UserModel.findOne;
            UserModel.findOne = async (query) => {
                // If query excludes currentUserId, it finds no other user
                if (query._id && query._id.$ne === currentUserId) {
                    return null;
                }
                return { _id: currentUserId, username: 'current_user_handle' };
            };

            try {
                await checkUsername(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(res.data.available, true);
                assert.equal(res.data.username, 'current_user_handle');
            } finally {
                UserModel.findOne = originalFindOne;
            }
        });

        test('Rejects username if taken by another user even when userId query param is provided', async () => {
            const currentUserId = '64a1b2c3d4e5f6a7b8c9d001';
            const otherUserId = '64a1b2c3d4e5f6a7b8c9d999';
            const req = {
                params: { username: 'taken_by_another' },
                query: { userId: currentUserId }
            };
            const res = createMockRes();

            const originalFindOne = UserModel.findOne;
            UserModel.findOne = async (query) => {
                // Another user with different id exists
                return { _id: otherUserId, username: 'taken_by_another' };
            };

            try {
                await checkUsername(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(res.data.available, false);
                assert.equal(res.data.reason, 'taken');
            } finally {
                UserModel.findOne = originalFindOne;
            }
        });
    });

    describe('Profile Updating & Username Editing (updateUser)', () => {
        test('Successfully updates username when valid and untaken', async () => {
            const userId = '64a1b2c3d4e5f6a7b8c9d001';
            const req = {
                params: { id: userId },
                userId: userId,
                body: {
                    username: 'new_unique_handle',
                    firstname: 'Jane',
                    lastname: 'Doe'
                }
            };
            const res = createMockRes();

            let appliedUpdate = null;
            const originalFindOne = UserModel.findOne;
            const originalFindAndUpdate = UserModel.findByIdAndUpdate;

            UserModel.findOne = async () => null; // No one else has this handle
            UserModel.findByIdAndUpdate = async (id, op) => {
                appliedUpdate = op.$set;
                return {
                    _id: userId,
                    email: 'jane@nexora.com',
                    ...appliedUpdate,
                    _doc: {
                        _id: userId,
                        email: 'jane@nexora.com',
                        ...appliedUpdate
                    }
                };
            };

            try {
                await updateUser(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(appliedUpdate.username, 'new_unique_handle');
                assert.equal(res.data.user.username, 'new_unique_handle');
                assert.ok(res.data.token);
            } finally {
                UserModel.findOne = originalFindOne;
                UserModel.findByIdAndUpdate = originalFindAndUpdate;
            }
        });

        test('Rejects username edit if already taken by another account (400)', async () => {
            const userId = '64a1b2c3d4e5f6a7b8c9d001';
            const req = {
                params: { id: userId },
                userId: userId,
                body: {
                    username: 'taken_username'
                }
            };
            const res = createMockRes();

            const originalFindOne = UserModel.findOne;
            UserModel.findOne = async (query) => {
                // Matches another user
                return { _id: 'other_user_id', username: 'taken_username' };
            };

            try {
                await updateUser(req, res);
                assert.equal(res.statusCode, 400);
                assert.match(res.data.message, /already taken/i);
            } finally {
                UserModel.findOne = originalFindOne;
            }
        });

        test('Rejects username edit with invalid format or reserved name (400)', async () => {
            const userId = '64a1b2c3d4e5f6a7b8c9d001';
            const invalidReq = {
                params: { id: userId },
                userId: userId,
                body: { username: 'a!' } // too short & illegal char
            };
            const res1 = createMockRes();

            await updateUser(invalidReq, res1);
            assert.equal(res1.statusCode, 400);

            const reservedReq = {
                params: { id: userId },
                userId: userId,
                body: { username: 'admin' } // reserved system handle
            };
            const res2 = createMockRes();

            await updateUser(reservedReq, res2);
            assert.equal(res2.statusCode, 400);
            assert.match(res2.data.message, /reserved by Nexora/i);
        });

        test('Allows user to save profile keeping their current username without collision error', async () => {
            const userId = '64a1b2c3d4e5f6a7b8c9d001';
            const req = {
                params: { id: userId },
                userId: userId,
                body: {
                    username: 'my_existing_handle',
                    about: 'Updated bio description'
                }
            };
            const res = createMockRes();

            let appliedUpdate = null;
            const originalFindOne = UserModel.findOne;
            const originalFindAndUpdate = UserModel.findByIdAndUpdate;

            // findOne queries { username: 'my_existing_handle', _id: { $ne: userId } }
            UserModel.findOne = async (query) => {
                // If excluding userId, returns null because only the current user has it
                if (query._id && query._id.$ne === userId) {
                    return null;
                }
                return { _id: userId, username: 'my_existing_handle' };
            };

            UserModel.findByIdAndUpdate = async (id, op) => {
                appliedUpdate = op.$set;
                return {
                    _id: userId,
                    email: 'jane@nexora.com',
                    ...appliedUpdate,
                    _doc: {
                        _id: userId,
                        email: 'jane@nexora.com',
                        ...appliedUpdate
                    }
                };
            };

            try {
                await updateUser(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(appliedUpdate.username, 'my_existing_handle');
                assert.equal(appliedUpdate.about, 'Updated bio description');
            } finally {
                UserModel.findOne = originalFindOne;
                UserModel.findByIdAndUpdate = originalFindAndUpdate;
            }
        });

        test('Preserves existing username if username field is omitted from update payload', async () => {
            const userId = '64a1b2c3d4e5f6a7b8c9d001';
            const req = {
                params: { id: userId },
                userId: userId,
                body: {
                    worksAt: 'Principal Engineer',
                    livesin: 'San Francisco, CA'
                }
            };
            const res = createMockRes();

            let appliedUpdate = null;
            const originalFindAndUpdate = UserModel.findByIdAndUpdate;

            UserModel.findByIdAndUpdate = async (id, op) => {
                appliedUpdate = op.$set;
                return {
                    _id: userId,
                    email: 'jane@nexora.com',
                    username: 'unchanged_handle',
                    ...appliedUpdate,
                    _doc: {
                        _id: userId,
                        email: 'jane@nexora.com',
                        username: 'unchanged_handle',
                        ...appliedUpdate
                    }
                };
            };

            try {
                await updateUser(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(appliedUpdate.username, undefined); // Not modified
                assert.equal(appliedUpdate.worksAt, 'Principal Engineer');
                assert.equal(appliedUpdate.livesin, 'San Francisco, CA');
            } finally {
                UserModel.findByIdAndUpdate = originalFindAndUpdate;
            }
        });

        test('Allows updating coverPicture and profilePicture through whitelisted fields', async () => {
            const userId = '64a1b2c3d4e5f6a7b8c9d001';
            const req = {
                params: { id: userId },
                userId: userId,
                body: {
                    coverPicture: '1686730297284back1.jpg',
                    profilePicture: '1686730297282imgF2.png'
                }
            };
            const res = createMockRes();

            let appliedUpdate = null;
            const originalFindAndUpdate = UserModel.findByIdAndUpdate;

            UserModel.findByIdAndUpdate = async (id, op) => {
                appliedUpdate = op.$set;
                return {
                    _id: userId,
                    ...appliedUpdate,
                    _doc: {
                        _id: userId,
                        ...appliedUpdate
                    }
                };
            };

            try {
                await updateUser(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(appliedUpdate.coverPicture, '1686730297284back1.jpg');
                assert.equal(appliedUpdate.profilePicture, '1686730297282imgF2.png');
            } finally {
                UserModel.findByIdAndUpdate = originalFindAndUpdate;
            }
        });
    });

    describe('Profile Details & Accurate Database Counts (getUser)', () => {
        test('Returns real database followers and following arrays without dummy numbers', async () => {
            const targetUserId = '64a1b2c3d4e5f6a7b8c9d777';
            const req = { params: { id: targetUserId } };
            const res = createMockRes();

            const originalFindById = UserModel.findById;
            UserModel.findById = async (id) => ({
                _id: id,
                firstname: 'Sarah',
                lastname: 'Connor',
                username: 's_connor',
                coverPicture: 'defaultCover.jpg',
                profilePicture: 'defaultProfile.png',
                followers: ['user1', 'user2', 'user3'], // 3 followers
                following: ['user4', 'user5'], // 2 following
                worksAt: 'Cyberdyne Systems',
                livesin: 'Los Angeles',
                country: 'USA',
                relationship: 'Single',
                password: 'hashed_password',
                _doc: {
                    _id: id,
                    firstname: 'Sarah',
                    lastname: 'Connor',
                    username: 's_connor',
                    coverPicture: 'defaultCover.jpg',
                    profilePicture: 'defaultProfile.png',
                    followers: ['user1', 'user2', 'user3'],
                    following: ['user4', 'user5'],
                    worksAt: 'Cyberdyne Systems',
                    livesin: 'Los Angeles',
                    country: 'USA',
                    relationship: 'Single'
                }
            });

            try {
                await getUser(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(res.data.followers.length, 3);
                assert.equal(res.data.following.length, 2);
                assert.equal(res.data.username, 's_connor');
                assert.equal(res.data.password, undefined); // sanitized
            } finally {
                UserModel.findById = originalFindById;
            }
        });

        test('Handles legacy accounts without username gracefully', async () => {
            const legacyUserId = '64a1b2c3d4e5f6a7b8c9d888';
            const req = { params: { id: legacyUserId } };
            const res = createMockRes();

            const originalFindById = UserModel.findById;
            UserModel.findById = async (id) => ({
                _id: id,
                firstname: 'Legacy',
                lastname: 'User',
                // username is undefined
                followers: [],
                following: [],
                password: 'hashed_password',
                _doc: {
                    _id: id,
                    firstname: 'Legacy',
                    lastname: 'User',
                    followers: [],
                    following: []
                }
            });

            try {
                await getUser(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(res.data.username, undefined);
                assert.equal(res.data.firstname, 'Legacy');
                assert.equal(res.data.lastname, 'User');
            } finally {
                UserModel.findById = originalFindById;
            }
        });
    });
});
