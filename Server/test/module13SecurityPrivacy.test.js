import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

import UserModel, { validateEmail, validatePassword } from '../Models/userModel.js';
import postModel from '../Models/postModel.js';
import authMiddleWare, { optionalAuthMiddleWare } from '../Middleware/authMiddleWare.js';
import {
    registerUser,
    loginUser,
    forgotPassword,
    resetPassword
} from '../Controllers/AuthController.js';
import {
    changePassword,
    deactivateAccount,
    getUser,
    getAllUsers,
    followUser,
    acceptFollowRequest,
    updateUser
} from '../Controllers/UserController.js';
import {
    getPost,
    getUserPosts,
    like_dislike_Post,
    timeline
} from '../Controllers/PostController.js';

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

describe('Module 1.3: Account Security, Privacy & Settings', () => {

    describe('Validation Rules (Email & Password Complexity)', () => {
        test('validateEmail accepts valid emails and rejects malformed ones', () => {
            assert.equal(validateEmail('Alex.Morgan@Nexora.com').valid, true);
            assert.equal(validateEmail('Alex.Morgan@Nexora.com').email, 'alex.morgan@nexora.com');
            assert.equal(validateEmail('invalid-email').valid, false);
            assert.equal(validateEmail('missing@domain').valid, false);
            assert.equal(validateEmail('').valid, false);
        });

        test('validatePassword enforces >= 8 chars, at least 1 number, and at least 1 special character', () => {
            assert.equal(validatePassword('StrongPass1!').valid, true);
            assert.equal(validatePassword('Sh0rt!').valid, false); // < 8 chars
            assert.equal(validatePassword('NoNumbersHere!').valid, false); // missing number
            assert.equal(validatePassword('NoSpecialChar123').valid, false); // missing special char
        });

        test('registerUser rejects weak passwords and invalid emails on backend', async () => {
            const originalFindOne = UserModel.findOne;
            UserModel.findOne = async () => null;

            try {
                const badEmailReq = {
                    body: {
                        firstname: 'Jane',
                        lastname: 'Doe',
                        username: 'jane_valid',
                        email: 'not-an-email',
                        password: 'ValidPass1!'
                    }
                };
                const res1 = createMockRes();
                await registerUser(badEmailReq, res1);
                assert.equal(res1.statusCode, 400);
                assert.match(res1.data.message, /valid email/i);

                const weakPassReq = {
                    body: {
                        firstname: 'Jane',
                        lastname: 'Doe',
                        username: 'jane_valid',
                        email: 'jane@nexora.com',
                        password: 'weakpassword'
                    }
                };
                const res2 = createMockRes();
                await registerUser(weakPassReq, res2);
                assert.equal(res2.statusCode, 400);
                assert.match(res2.data.message, /number|special character|8/i);
            } finally {
                UserModel.findOne = originalFindOne;
            }
        });
    });

    describe('Part A: Change Password & Session Invalidation', () => {
        test('Rejects changePassword when current password is incorrect (400)', async () => {
            const salt = await bcrypt.genSalt(10);
            const currentHash = await bcrypt.hash('OldSecret1!', salt);
            const userId = '64a1b2c3d4e5f6a7b8c9d111';

            const originalFindById = UserModel.findById;
            UserModel.findById = async () => ({
                _id: userId,
                password: currentHash,
                isDeactivated: false,
                tokenVersion: 0
            });

            try {
                const req = {
                    userId,
                    body: {
                        currentPassword: 'WrongPassword1!',
                        newPassword: 'NewSecret2@'
                    }
                };
                const res = createMockRes();
                await changePassword(req, res);

                assert.equal(res.statusCode, 400);
                assert.match(res.data.message, /current password is incorrect/i);
            } finally {
                UserModel.findById = originalFindById;
            }
        });

        test('Hashes new password, increments tokenVersion, and invalidates prior JWTs', async () => {
            const salt = await bcrypt.genSalt(10);
            const oldHash = await bcrypt.hash('OldSecret1!', salt);
            const userId = '64a1b2c3d4e5f6a7b8c9d112';

            const oldToken = jwt.sign(
                { id: userId, email: 'user@nexora.com', tokenVersion: 0 },
                TEST_SECRET
            );

            let savedState = {
                _id: userId,
                email: 'user@nexora.com',
                username: 'secure_user',
                password: oldHash,
                isDeactivated: false,
                tokenVersion: 0
            };

            const originalFindById = UserModel.findById;
            const originalFindAndUpdate = UserModel.findByIdAndUpdate;

            UserModel.findById = async () => ({ ...savedState });
            UserModel.findByIdAndUpdate = async (_id, updateOp) => {
                savedState = {
                    ...savedState,
                    ...updateOp.$set,
                    _doc: { ...savedState, ...updateOp.$set }
                };
                return savedState;
            };

            try {
                const req = {
                    userId,
                    body: {
                        currentPassword: 'OldSecret1!',
                        newPassword: 'BrandNewPass2#'
                    }
                };
                const res = createMockRes();
                await changePassword(req, res);

                assert.equal(res.statusCode, 200);
                assert.equal(res.data.user.password, undefined);
                assert.ok(res.data.token);
                assert.equal(savedState.tokenVersion, 1);
                assert.notEqual(savedState.password, 'BrandNewPass2#');
                assert.equal(await bcrypt.compare('BrandNewPass2#', savedState.password), true);

                // Prior JWT with tokenVersion: 0 must now be rejected by authMiddleWare
                const oldTokenReq = { headers: { authorization: `Bearer ${oldToken}` }, body: {} };
                const oldTokenRes = createMockRes();
                let nextCalled = false;
                await authMiddleWare(oldTokenReq, oldTokenRes, () => { nextCalled = true; });
                assert.equal(oldTokenRes.statusCode, 401);
                assert.equal(nextCalled, false);

                // Newly issued JWT with tokenVersion: 1 must pass authMiddleWare
                const newTokenReq = { headers: { authorization: `Bearer ${res.data.token}` }, body: {} };
                const newTokenRes = createMockRes();
                let newNextCalled = false;
                await authMiddleWare(newTokenReq, newTokenRes, () => { newNextCalled = true; });
                assert.equal(newNextCalled, true);
            } finally {
                UserModel.findById = originalFindById;
                UserModel.findByIdAndUpdate = originalFindAndUpdate;
            }
        });
    });

    describe('Part B: Forgot Password & Reset Password Token Security', () => {
        test('forgotPassword never reveals whether an email exists and stores only SHA-256 hash', async () => {
            let storedUser = {
                _id: '64a1b2c3d4e5f6a7b8c9d201',
                email: 'alice@nexora.com',
                isDeactivated: false,
                passwordResetToken: null,
                passwordResetExpires: null,
                save: async function () { return this; }
            };

            const originalFindOne = UserModel.findOne;
            UserModel.findOne = async (query) => {
                if (query.email === 'alice@nexora.com') return storedUser;
                return null;
            };

            try {
                const resExisting = createMockRes();
                await forgotPassword({ body: { email: 'alice@nexora.com' } }, resExisting);

                const resMissing = createMockRes();
                await forgotPassword({ body: { email: 'nonexistent@nexora.com' } }, resMissing);

                assert.equal(resExisting.statusCode, 200);
                assert.equal(resMissing.statusCode, 200);
                // Responses must be identical so existence is never leaked
                assert.equal(resExisting.data.message, resMissing.data.message);
                // Token must never appear in response payload
                assert.equal(JSON.stringify(resExisting.data).includes(storedUser.passwordResetToken), false);
                // Stored token must be a 64-char SHA-256 hex digest with expiry in 15-30 min range
                assert.match(storedUser.passwordResetToken, /^[a-f0-9]{64}$/);
                const diffMs = storedUser.passwordResetExpires.getTime() - Date.now();
                assert.ok(diffMs > 14 * 60 * 1000 && diffMs <= 21 * 60 * 1000);
            } finally {
                UserModel.findOne = originalFindOne;
            }
        });

        test('resetPassword succeeds once with valid SHA-256 matched token and rejects reuse, expired, or invalid tokens', async () => {
            const rawToken = crypto.randomBytes(32).toString('hex');
            const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');

            const userRecord = {
                _id: '64a1b2c3d4e5f6a7b8c9d202',
                email: 'bob@nexora.com',
                password: 'old_hashed_password',
                passwordResetToken: hashedToken,
                passwordResetExpires: new Date(Date.now() + 15 * 60 * 1000),
                isDeactivated: false,
                tokenVersion: 2,
                save: async function () { return this; }
            };

            const originalFindOne = UserModel.findOne;
            UserModel.findOne = async (query) => {
                if (
                    userRecord.passwordResetToken &&
                    query.passwordResetToken === userRecord.passwordResetToken &&
                    userRecord.passwordResetExpires > new Date()
                ) {
                    return userRecord;
                }
                return null;
            };

            try {
                // Invalid token rejected
                const badRes = createMockRes();
                await resetPassword({ params: { token: 'invalid_token_abc' }, body: { password: 'NewValid1!' } }, badRes);
                assert.equal(badRes.statusCode, 400);
                assert.match(badRes.data.message, /invalid or has expired/i);

                // Valid token accepted once
                const goodRes = createMockRes();
                await resetPassword({ params: { token: rawToken }, body: { password: 'ResetPass9$' } }, goodRes);
                assert.equal(goodRes.statusCode, 200);
                assert.equal(userRecord.passwordResetToken, null);
                assert.equal(userRecord.passwordResetExpires, null);
                assert.equal(userRecord.tokenVersion, 3);
                assert.equal(await bcrypt.compare('ResetPass9$', userRecord.password), true);

                // Reusing the same token must fail
                const reuseRes = createMockRes();
                await resetPassword({ params: { token: rawToken }, body: { password: 'AnotherPass9$' } }, reuseRes);
                assert.equal(reuseRes.statusCode, 400);
                assert.match(reuseRes.data.message, /invalid or has expired/i);

                // Expired token must fail
                const expiredRaw = 'expired_token_123';
                userRecord.passwordResetToken = crypto.createHash('sha256').update(expiredRaw).digest('hex');
                userRecord.passwordResetExpires = new Date(Date.now() - 5000);
                const expiredRes = createMockRes();
                await resetPassword({ params: { token: expiredRaw }, body: { password: 'AnotherPass9$' } }, expiredRes);
                assert.equal(expiredRes.statusCode, 400);
            } finally {
                UserModel.findOne = originalFindOne;
            }
        });
    });

    describe('Part C: Server-Side Account Privacy & Follow Request Enforcement', () => {
        const ownerId = '64a1b2c3d4e5f6a7b8c9d301';
        const followerId = '64a1b2c3d4e5f6a7b8c9d302';
        const strangerId = '64a1b2c3d4e5f6a7b8c9d303';

        const privateUserDoc = {
            _id: ownerId,
            firstname: 'Private',
            lastname: 'Creator',
            username: 'private_creator',
            email: 'private@nexora.com',
            worksAt: 'Confidential Lab',
            about: 'Secret Bio',
            livesin: 'Hidden City',
            country: 'Hidden Land',
            relationship: 'Private',
            isPrivate: true,
            isDeactivated: false,
            followers: [followerId],
            following: ['someone_else'],
            followRequests: [strangerId],
            _doc: {
                _id: ownerId,
                firstname: 'Private',
                lastname: 'Creator',
                username: 'private_creator',
                email: 'private@nexora.com',
                worksAt: 'Confidential Lab',
                about: 'Secret Bio',
                livesin: 'Hidden City',
                country: 'Hidden Land',
                relationship: 'Private',
                isPrivate: true,
                isDeactivated: false,
                followers: [followerId],
                following: ['someone_else'],
                followRequests: [strangerId]
            }
        };

        test('getUser enforces privacy for non-follower vs follower vs owner', async () => {
            const originalFindById = UserModel.findById;
            UserModel.findById = async () => privateUserDoc;

            try {
                // Non-follower / Stranger sees basic identity + bio, never sensitive metadata/lists
                const resStranger = createMockRes();
                await getUser({ params: { id: ownerId }, userId: strangerId }, resStranger);
                assert.equal(resStranger.statusCode, 200);
                assert.equal(resStranger.data.isPrivateRestricted, true);
                assert.equal(resStranger.data.hasRequestedFollow, true);
                assert.equal(resStranger.data.about, 'Secret Bio');
                assert.equal(resStranger.data.email, undefined);
                assert.equal(resStranger.data.worksAt, undefined);
                assert.equal(resStranger.data.livesin, undefined);
                assert.equal(resStranger.data.country, undefined);
                assert.equal(resStranger.data.relationship, undefined);
                assert.equal(resStranger.data.followers, undefined);
                assert.equal(resStranger.data.following, undefined);

                // Approved Follower
                const resFollower = createMockRes();
                await getUser({ params: { id: ownerId }, userId: followerId }, resFollower);
                assert.equal(resFollower.statusCode, 200);
                assert.equal(resFollower.data.isPrivateRestricted, false);
                assert.equal(resFollower.data.worksAt, 'Confidential Lab');
                assert.equal(resFollower.data.about, 'Secret Bio');
                assert.deepEqual(resFollower.data.followers, [followerId]);

                // Owner
                const resOwner = createMockRes();
                await getUser({ params: { id: ownerId }, userId: ownerId }, resOwner);
                assert.equal(resOwner.statusCode, 200);
                assert.equal(resOwner.data.isPrivateRestricted, false);
                assert.equal(resOwner.data.email, 'private@nexora.com');
            } finally {
                UserModel.findById = originalFindById;
            }
        });

        test('Direct post API calls (getPost, getUserPosts, like_dislike_Post) block non-followers of private accounts', async () => {
            const postId = new mongoose.Types.ObjectId().toString();
            const originalFindUser = UserModel.findById;
            const originalFindPostById = postModel.findById;
            const originalFindPosts = postModel.find;

            UserModel.findById = async () => privateUserDoc;
            postModel.findById = async () => ({
                _id: postId,
                userId: ownerId,
                desc: 'Private photo post',
                likes: [],
                updateOne: async () => {}
            });
            postModel.find = async () => [{
                _id: postId,
                userId: ownerId,
                desc: 'Private photo post',
                createdAt: new Date()
            }];

            try {
                // Stranger blocked on getPost
                const resPostStranger = createMockRes();
                await getPost({ params: { id: postId }, userId: strangerId }, resPostStranger);
                assert.equal(resPostStranger.statusCode, 403);

                // Unauthenticated blocked on getUserPosts
                const resUserPostsAnon = createMockRes();
                await getUserPosts({ params: { userId: ownerId }, userId: null }, resUserPostsAnon);
                assert.equal(resUserPostsAnon.statusCode, 403);

                // Stranger blocked from liking private post
                const resLikeStranger = createMockRes();
                await like_dislike_Post({ params: { id: postId }, userId: strangerId }, resLikeStranger);
                assert.equal(resLikeStranger.statusCode, 403);

                // Approved follower allowed on getPost and getUserPosts
                const resPostFollower = createMockRes();
                await getPost({ params: { id: postId }, userId: followerId }, resPostFollower);
                assert.equal(resPostFollower.statusCode, 200);

                const resUserPostsFollower = createMockRes();
                await getUserPosts({ params: { userId: ownerId }, userId: followerId }, resUserPostsFollower);
                assert.equal(resUserPostsFollower.statusCode, 200);
                assert.equal(resUserPostsFollower.data.length, 1);
            } finally {
                UserModel.findById = originalFindUser;
                postModel.findById = originalFindPostById;
                postModel.find = originalFindPosts;
            }
        });

        test('followUser creates pending request for private account and acceptFollowRequest approves it', async () => {
            const targetState = {
                _id: ownerId,
                isPrivate: true,
                isDeactivated: false,
                followers: [],
                followRequests: [],
                updateOne: async function (op) {
                    if (op.$addToSet?.followRequests && !this.followRequests.includes(op.$addToSet.followRequests)) {
                        this.followRequests.push(op.$addToSet.followRequests);
                    }
                    if (op.$pull?.followRequests) {
                        this.followRequests = this.followRequests.filter((id) => id !== op.$pull.followRequests);
                    }
                    if (op.$addToSet?.followers && !this.followers.includes(op.$addToSet.followers)) {
                        this.followers.push(op.$addToSet.followers);
                    }
                }
            };
            const requesterState = {
                _id: strangerId,
                isDeactivated: false,
                following: [],
                updateOne: async function (op) {
                    if (op.$addToSet?.following && !this.following.includes(op.$addToSet.following)) {
                        this.following.push(op.$addToSet.following);
                    }
                }
            };

            const originalFindById = UserModel.findById;
            UserModel.findById = async (id) => (id === ownerId ? targetState : requesterState);

            try {
                const followRes = createMockRes();
                await followUser({ params: { id: ownerId }, userId: strangerId, body: {} }, followRes);
                assert.equal(followRes.statusCode, 200);
                assert.equal(followRes.data.status, 'requested');
                assert.deepEqual(targetState.followRequests, [strangerId]);
                assert.deepEqual(targetState.followers, []); // Not added immediately

                const acceptRes = createMockRes();
                await acceptFollowRequest({ params: { id: ownerId }, userId: ownerId, body: { requesterId: strangerId } }, acceptRes);
                assert.equal(acceptRes.statusCode, 200);
                assert.deepEqual(targetState.followRequests, []);
                assert.deepEqual(targetState.followers, [strangerId]);
                assert.deepEqual(requesterState.following, [ownerId]);
            } finally {
                UserModel.findById = originalFindById;
            }
        });

        test('updateUser allows toggling isPrivate safely without privilege escalation', async () => {
            const originalFindAndUpdate = UserModel.findByIdAndUpdate;
            let capturedUpdate = null;
            UserModel.findByIdAndUpdate = async (_id, op) => {
                capturedUpdate = op.$set;
                return {
                    _id: ownerId,
                    email: 'owner@nexora.com',
                    isPrivate: capturedUpdate.isPrivate,
                    isAdmin: false,
                    _doc: { _id: ownerId, email: 'owner@nexora.com', isPrivate: capturedUpdate.isPrivate, isAdmin: false }
                };
            };

            try {
                const res = createMockRes();
                await updateUser({
                    params: { id: ownerId },
                    userId: ownerId,
                    body: { isPrivate: true, isAdmin: true }
                }, res);

                assert.equal(res.statusCode, 200);
                assert.equal(capturedUpdate.isPrivate, true);
                assert.equal(capturedUpdate.isAdmin, undefined);
            } finally {
                UserModel.findByIdAndUpdate = originalFindAndUpdate;
            }
        });
    });

    describe('Part D: Account Deactivation & Auth Protection', () => {
        test('deactivateAccount requires valid password, soft-deactivates without deleting, and blocks login & tokens', async () => {
            const salt = await bcrypt.genSalt(10);
            const passwordHash = await bcrypt.hash('Deactivate1!', salt);
            const userId = '64a1b2c3d4e5f6a7b8c9d401';

            let userState = {
                _id: userId,
                email: 'deact@nexora.com',
                password: passwordHash,
                isDeactivated: false,
                deactivatedAt: null,
                tokenVersion: 0,
                _doc: {
                    _id: userId,
                    email: 'deact@nexora.com',
                    password: passwordHash,
                    isDeactivated: false
                }
            };

            const originalFindById = UserModel.findById;
            const originalFindOne = UserModel.findOne;
            const originalFindAndUpdate = UserModel.findByIdAndUpdate;

            UserModel.findById = async () => ({ ...userState });
            UserModel.findOne = async () => ({ ...userState, _doc: { ...userState } });
            UserModel.findByIdAndUpdate = async (_id, op) => {
                userState = { ...userState, ...op.$set, _doc: { ...userState, ...op.$set } };
                return userState;
            };

            try {
                // Wrong password fails
                const badPassRes = createMockRes();
                await deactivateAccount({ userId, body: { password: 'WrongPassword1!' } }, badPassRes);
                assert.equal(badPassRes.statusCode, 400);
                assert.equal(userState.isDeactivated, false);

                // Correct password soft-deactivates
                const validToken = jwt.sign({ id: userId, email: userState.email, tokenVersion: 0 }, TEST_SECRET);
                const okRes = createMockRes();
                await deactivateAccount({ userId, body: { password: 'Deactivate1!' } }, okRes);
                assert.equal(okRes.statusCode, 200);
                assert.equal(userState.isDeactivated, true);
                assert.ok(userState.deactivatedAt instanceof Date);
                assert.equal(userState.tokenVersion, 1);

                // Deactivated user login rejected
                const loginRes = createMockRes();
                await loginUser({ body: { email: 'deact@nexora.com', password: 'Deactivate1!' } }, loginRes);
                assert.equal(loginRes.statusCode, 403);
                assert.match(loginRes.data.message, /deactivated/i);

                // Deactivated profile hidden on getUser & getAllUsers
                const getProfileRes = createMockRes();
                await getUser({ params: { id: userId }, userId: null }, getProfileRes);
                assert.equal(getProfileRes.statusCode, 404);

                // Active session token rejected by authMiddleWare
                const mwRes = createMockRes();
                let nextCalled = false;
                await authMiddleWare({ headers: { authorization: `Bearer ${validToken}` }, body: {} }, mwRes, () => { nextCalled = true; });
                assert.equal(mwRes.statusCode, 401);
                assert.equal(nextCalled, false);
            } finally {
                UserModel.findById = originalFindById;
                UserModel.findOne = originalFindOne;
                UserModel.findByIdAndUpdate = originalFindAndUpdate;
            }
        });

        test('getAllUsers excludes deactivated accounts and timeline filters deactivated/private posts', async () => {
            const activeUserId = new mongoose.Types.ObjectId().toString();
            const deactivatedId = new mongoose.Types.ObjectId().toString();
            const privateNonFollowedId = new mongoose.Types.ObjectId().toString();

            const originalUserFind = UserModel.find;
            const originalUserAggregate = UserModel.aggregate;
            const originalPostFind = postModel.find;

            UserModel.find = async () => [
                { _id: activeUserId, firstname: 'Active', lastname: 'User', isDeactivated: false, isPrivate: false, followers: [], _doc: { _id: activeUserId, firstname: 'Active', lastname: 'User', isDeactivated: false, isPrivate: false, followers: [] } },
                { _id: deactivatedId, firstname: 'Gone', lastname: 'User', isDeactivated: true, isPrivate: false, followers: [], _doc: { _id: deactivatedId, firstname: 'Gone', lastname: 'User', isDeactivated: true, isPrivate: false, followers: [] } },
                { _id: privateNonFollowedId, firstname: 'Hidden', lastname: 'User', isDeactivated: false, isPrivate: true, followers: [], _doc: { _id: privateNonFollowedId, firstname: 'Hidden', lastname: 'User', isDeactivated: false, isPrivate: true, followers: [] } }
            ];
            postModel.find = async () => [
                { _id: 'p1', userId: activeUserId, desc: 'My own post', createdAt: new Date() }
            ];
            UserModel.aggregate = async () => [{
                followingUserPosts: [
                    { _id: 'p2', userId: deactivatedId, desc: 'From deactivated', createdAt: new Date() },
                    { _id: 'p3', userId: privateNonFollowedId, desc: 'From unapproved private', createdAt: new Date() }
                ]
            }];

            try {
                const usersRes = createMockRes();
                await getAllUsers({ userId: activeUserId }, usersRes);
                assert.equal(usersRes.statusCode, 200);
                assert.equal(usersRes.data.some((u) => u._id === deactivatedId), false);

                const timelineRes = createMockRes();
                await timeline({ params: { id: activeUserId }, userId: activeUserId }, timelineRes);
                assert.equal(timelineRes.statusCode, 200);
                assert.equal(timelineRes.data.length, 1);
                assert.equal(timelineRes.data[0]._id, 'p1');
            } finally {
                UserModel.find = originalUserFind;
                UserModel.aggregate = originalUserAggregate;
                postModel.find = originalPostFind;
            }
        });

        test('optionalAuthMiddleWare cleanly attaches null userId when unauthenticated and rejects unauthorized calls to protected endpoints', async () => {
            const optReq = { headers: {} };
            let optNext = false;
            await optionalAuthMiddleWare(optReq, createMockRes(), () => { optNext = true; });
            assert.equal(optNext, true);
            assert.equal(optReq.userId, null);

            const protRes1 = createMockRes();
            await changePassword({ userId: null, body: { currentPassword: 'a', newPassword: 'Valid1!' } }, protRes1);
            assert.equal(protRes1.statusCode, 401);

            const protRes2 = createMockRes();
            await deactivateAccount({ userId: null, body: { password: 'a' } }, protRes2);
            assert.equal(protRes2.statusCode, 401);
        });
    });
});
