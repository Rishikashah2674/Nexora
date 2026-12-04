import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import authMiddleWare from '../Middleware/authMiddleWare.js';
import { createPost, updatePost, deletePost, like_dislike_Post } from '../Controllers/PostController.js';
import { updateUser, deleteUser } from '../Controllers/UserController.js';
import UserModel from '../Models/userModel.js';
import postModel from '../Models/postModel.js';
import mongoose from 'mongoose';

const TEST_SECRET = "MERN_SECRET_KEY_2026";
process.env.JWT_KEY = TEST_SECRET;

// Helper to create mock response object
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

describe('Nexora Security Suite (SEC-01 to SEC-05)', () => {

    describe('Authentication Middleware (authMiddleWare)', () => {
        test('Rejects request without Authorization header with 401', async () => {
            const req = { headers: {} };
            const res = createMockRes();
            let nextCalled = false;

            await authMiddleWare(req, res, () => { nextCalled = true; });

            assert.equal(res.statusCode, 401);
            assert.match(res.data.message, /Access Denied: No token provided/i);
            assert.equal(nextCalled, false);
        });

        test('Rejects request with invalid token format with 401', async () => {
            const req = { headers: { authorization: 'Basic 12345' } };
            const res = createMockRes();
            let nextCalled = false;

            await authMiddleWare(req, res, () => { nextCalled = true; });

            assert.equal(res.statusCode, 401);
            assert.match(res.data.message, /Access Denied: No token provided/i);
            assert.equal(nextCalled, false);
        });

        test('Rejects request with invalid or tampered token with 401', async () => {
            const req = { headers: { authorization: 'Bearer invalid.token.payload' } };
            const res = createMockRes();
            let nextCalled = false;

            await authMiddleWare(req, res, () => { nextCalled = true; });

            assert.equal(res.statusCode, 401);
            assert.match(res.data.message, /Authentication failed/i);
            assert.equal(nextCalled, false);
        });

        test('Accepts valid JWT, attaches req.userId, req.user, and backward-compatible req.body._id', async () => {
            const payload = { id: '64a1b2c3d4e5f6a7b8c9d0e1', email: 'test@nexora.com', isAdmin: false };
            const validToken = jwt.sign(payload, TEST_SECRET);
            const req = { headers: { authorization: `Bearer ${validToken}` }, body: {} };
            const res = createMockRes();
            let nextCalled = false;

            await authMiddleWare(req, res, () => { nextCalled = true; });

            assert.equal(nextCalled, true);
            assert.equal(req.userId, payload.id);
            assert.equal(req.user.email, payload.email);
            assert.equal(req.body._id, payload.id);
        });
    });

    describe('SEC-01: Post Routes Ownership & Security', () => {
        test('createPost: Enforces authenticated req.userId and overrides spoofed userId in body', async () => {
            const req = {
                userId: '64a1b2c3d4e5f6a7b8c9d0e1',
                body: {
                    userId: 'attacker_fake_id', // Spoofed ID
                    desc: 'Safe authenticated post',
                    likes: ['fake_liker_1', 'fake_liker_2'] // Attempted pre-filled likes
                }
            };
            const res = createMockRes();

            // Mock postModel.prototype.save
            const originalSave = postModel.prototype.save;
            let savedDocument = null;
            postModel.prototype.save = async function() {
                savedDocument = this;
                return this;
            };

            try {
                await createPost(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(savedDocument.userId, '64a1b2c3d4e5f6a7b8c9d0e1');
                assert.deepEqual(savedDocument.likes, []);
                assert.equal(savedDocument.desc, 'Safe authenticated post');
            } finally {
                postModel.prototype.save = originalSave;
            }
        });

        test('createPost: Rejects post if both desc and image are empty', async () => {
            const req = {
                userId: '64a1b2c3d4e5f6a7b8c9d0e1',
                body: { desc: '   ', image: '' }
            };
            const res = createMockRes();

            await createPost(req, res);
            assert.equal(res.statusCode, 400);
            assert.match(res.data.message, /Post content or image is required/i);
        });

        test('updatePost: Rejects update if requester is not post owner (403)', async () => {
            const validPostId = new mongoose.Types.ObjectId().toString();
            const req = {
                params: { id: validPostId },
                userId: '64a1b2c3d4e5f6a7b8c9d0e1', // Requester
                body: { desc: 'Unauthorized edit attempt' }
            };
            const res = createMockRes();

            const originalFindPost = postModel.findById;
            const originalFindUser = UserModel.findById;

            postModel.findById = async () => ({
                _id: validPostId,
                userId: 'different_user_id_999',
                desc: 'Original post'
            });
            UserModel.findById = async () => ({ isAdmin: false });

            try {
                await updatePost(req, res);
                assert.equal(res.statusCode, 403);
                assert.match(res.data, /Action forbidden/i);
            } finally {
                postModel.findById = originalFindPost;
                UserModel.findById = originalFindUser;
            }
        });

        test('updatePost: Allows update when requester is owner and whitelists desc/image only', async () => {
            const validPostId = new mongoose.Types.ObjectId().toString();
            const ownerId = '64a1b2c3d4e5f6a7b8c9d0e1';
            const req = {
                params: { id: validPostId },
                userId: ownerId,
                body: {
                    desc: 'Legitimate updated caption',
                    userId: 'spoofed_id_change', // Malicious field change
                    likes: ['spoofed_likes']
                }
            };
            const res = createMockRes();

            let updatePayload = null;
            const originalFindPost = postModel.findById;
            postModel.findById = async () => ({
                _id: validPostId,
                userId: ownerId,
                updateOne: async (payload) => { updatePayload = payload; return { modifiedCount: 1 }; }
            });

            try {
                await updatePost(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(updatePayload.$set.desc, 'Legitimate updated caption');
                assert.equal(updatePayload.$set.userId, undefined);
                assert.equal(updatePayload.$set.likes, undefined);
                assert.equal(updatePayload.$set.isEdited, true);
                assert.ok(updatePayload.$set.editedAt instanceof Date);
            } finally {
                postModel.findById = originalFindPost;
            }
        });

        test('deletePost: Rejects deletion if requester is not author or admin (403)', async () => {
            const validPostId = new mongoose.Types.ObjectId().toString();
            const req = {
                params: { id: validPostId },
                userId: 'attacker_user_id',
                body: {}
            };
            const res = createMockRes();

            const originalFindPost = postModel.findById;
            const originalFindUser = UserModel.findById;

            postModel.findById = async () => ({
                _id: validPostId,
                userId: 'real_author_id'
            });
            UserModel.findById = async () => ({ isAdmin: false });

            try {
                await deletePost(req, res);
                assert.equal(res.statusCode, 403);
                assert.match(res.data, /Action forbidden/i);
            } finally {
                postModel.findById = originalFindPost;
                UserModel.findById = originalFindUser;
            }
        });

        test('deletePost: Allows deletion if requester is a verified database admin', async () => {
            const validPostId = new mongoose.Types.ObjectId().toString();
            const adminId = 'admin_user_id_000';
            const req = {
                params: { id: validPostId },
                userId: adminId,
                body: {}
            };
            const res = createMockRes();

            let deleted = false;
            const originalFindPost = postModel.findById;
            const originalFindUser = UserModel.findById;

            postModel.findById = async () => ({
                _id: validPostId,
                userId: 'some_other_author',
                deleteOne: async () => { deleted = true; }
            });
            UserModel.findById = async (id) => {
                if (id === adminId) return { _id: adminId, isAdmin: true };
                return null;
            };

            try {
                await deletePost(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(deleted, true);
            } finally {
                postModel.findById = originalFindPost;
                UserModel.findById = originalFindUser;
            }
        });

        test('like_dislike_Post: Uses authenticated req.userId rather than request body', async () => {
            const validPostId = new mongoose.Types.ObjectId().toString();
            const authenticUserId = 'authentic_user_777';
            const req = {
                params: { id: validPostId },
                userId: authenticUserId,
                body: { userId: 'spoofed_user_888' }
            };
            const res = createMockRes();

            let pushedItem = null;
            const originalFindPost = postModel.findById;
            const originalFindAndUpdate = postModel.findOneAndUpdate;
            postModel.findById = async () => ({
                _id: validPostId,
                likes: []
            });
            postModel.findOneAndUpdate = async (_filter, updateOp) => {
                if (updateOp.$addToSet) {
                    pushedItem = updateOp.$addToSet.likes;
                }
                return { _id: validPostId, likes: [authenticUserId] };
            };

            try {
                await like_dislike_Post(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(pushedItem, authenticUserId);
            } finally {
                postModel.findById = originalFindPost;
                postModel.findOneAndUpdate = originalFindAndUpdate;
            }
        });
    });

    describe('SEC-04: User Profile Updates & Privilege Escalation Prevention', () => {
        test('updateUser: Rejects update of another user profile with 403', async () => {
            const targetUserId = '64a1b2c3d4e5f6a7b8c9d0e1';
            const req = {
                params: { id: targetUserId },
                userId: 'different_user_999',
                body: { firstname: 'Hacked Name' }
            };
            const res = createMockRes();

            const originalFindUser = UserModel.findById;
            UserModel.findById = async () => ({ isAdmin: false });

            try {
                await updateUser(req, res);
                assert.equal(res.statusCode, 403);
                assert.match(res.data, /Access Denied/i);
            } finally {
                UserModel.findById = originalFindUser;
            }
        });

        test('updateUser: Strips isAdmin, followers, following, and email from update payload', async () => {
            const userId = '64a1b2c3d4e5f6a7b8c9d0e1';
            const req = {
                params: { id: userId },
                userId: userId,
                body: {
                    firstname: 'ValidFirst',
                    about: 'Valid About text',
                    isAdmin: true, // Privilege escalation attack
                    followers: ['fake_1', 'fake_2'], // Relationship tampering
                    following: ['fake_3'],
                    email: 'hijacked@email.com',
                    _id: 'new_id_attempt'
                }
            };
            const res = createMockRes();

            let appliedUpdate = null;
            const originalFindAndUpdate = UserModel.findByIdAndUpdate;

            UserModel.findByIdAndUpdate = async (id, updateOp) => {
                appliedUpdate = updateOp.$set;
                return {
                    _id: userId,
                    email: 'original@nexora.com',
                    firstname: appliedUpdate.firstname,
                    about: appliedUpdate.about,
                    isAdmin: false, // Model should not change admin
                    _doc: {
                        _id: userId,
                        email: 'original@nexora.com',
                        firstname: appliedUpdate.firstname,
                        about: appliedUpdate.about,
                        isAdmin: false,
                        password: 'hashed_password'
                    }
                };
            };

            try {
                await updateUser(req, res);
                assert.equal(res.statusCode, 200);
                // Verify whitelisted fields were accepted
                assert.equal(appliedUpdate.firstname, 'ValidFirst');
                assert.equal(appliedUpdate.about, 'Valid About text');

                // Verify restricted fields were completely excluded
                assert.equal(appliedUpdate.isAdmin, undefined);
                assert.equal(appliedUpdate.followers, undefined);
                assert.equal(appliedUpdate.following, undefined);
                assert.equal(appliedUpdate.email, undefined);
                assert.equal(appliedUpdate._id, undefined);

                // Verify password is omitted from response
                assert.equal(res.data.user.password, undefined);
            } finally {
                UserModel.findByIdAndUpdate = originalFindAndUpdate;
            }
        });
    });

    describe('SEC-05: Account Deletion Authorization & Admin Status Verification', () => {
        test('deleteUser: Rejects unauthorized deletion even if client passes currentUserAdminStatus: true', async () => {
            const targetUserId = 'target_user_to_delete';
            const attackerId = 'attacker_user_456';
            const req = {
                params: { id: targetUserId },
                userId: attackerId,
                body: { currentUserAdminStatus: true } // Attacker attempts client-side admin spoofing
            };
            const res = createMockRes();

            const originalFindUser = UserModel.findById;
            // Database confirms attacker is NOT an admin
            UserModel.findById = async (id) => {
                if (id === attackerId) return { _id: attackerId, isAdmin: false };
                return null;
            };

            try {
                await deleteUser(req, res);
                assert.equal(res.statusCode, 403);
                assert.match(res.data, /Access Denied/i);
            } finally {
                UserModel.findById = originalFindUser;
            }
        });

        test('deleteUser: Allows account owner to delete their own account', async () => {
            const ownerId = 'user_deleting_self_123';
            const req = {
                params: { id: ownerId },
                userId: ownerId,
                body: {}
            };
            const res = createMockRes();

            let deletedId = null;
            const originalFindAndDelete = UserModel.findByIdAndDelete;
            UserModel.findByIdAndDelete = async (id) => {
                deletedId = id;
                return { _id: id };
            };

            try {
                await deleteUser(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(deletedId, ownerId);
                assert.match(res.data, /User deleted successfully/i);
            } finally {
                UserModel.findByIdAndDelete = originalFindAndDelete;
            }
        });

        test('deleteUser: Allows database-verified admin to delete another user account', async () => {
            const targetUserId = 'violating_user_999';
            const adminId = 'verified_admin_001';
            const req = {
                params: { id: targetUserId },
                userId: adminId,
                body: {}
            };
            const res = createMockRes();

            let deletedId = null;
            const originalFindUser = UserModel.findById;
            const originalFindAndDelete = UserModel.findByIdAndDelete;

            UserModel.findById = async (id) => {
                if (id === adminId) return { _id: adminId, isAdmin: true };
                return null;
            };
            UserModel.findByIdAndDelete = async (id) => {
                deletedId = id;
                return { _id: id };
            };

            try {
                await deleteUser(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(deletedId, targetUserId);
                assert.match(res.data, /User deleted successfully/i);
            } finally {
                UserModel.findById = originalFindUser;
                UserModel.findByIdAndDelete = originalFindAndDelete;
            }
        });
    });

    describe('SEC-02 & SEC-03: Safe Filename & Upload Security Logic', () => {
        test('Filename Sanitization: Strips directory traversal and non-safe characters', async () => {
            const path = await import('path');
            const crypto = await import('crypto');

            const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
            const PROTECTED_FILENAMES = new Set(['defaultprofile.png', 'defaultcover.jpg']);

            function sanitizeFilename(clientName, file) {
                const detectedExt = (path.extname(file.originalname) || '').toLowerCase();
                const fallbackExt = file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : '.jpg';
                const ext = ALLOWED_EXTENSIONS.has(detectedExt) ? detectedExt : fallbackExt;

                let safeName = null;
                if (clientName && typeof clientName === 'string' && clientName.trim()) {
                    const base = path.basename(clientName.trim());
                    const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_');
                    const cleanExt = (path.extname(cleaned) || '').toLowerCase();

                    if (
                        cleaned &&
                        ALLOWED_EXTENSIONS.has(cleanExt) &&
                        !PROTECTED_FILENAMES.has(cleaned.toLowerCase())
                    ) {
                        safeName = cleaned;
                    }
                }

                if (!safeName) {
                    const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
                    safeName = `nexora-${uniqueSuffix}${ext}`;
                }
                return safeName;
            }

            // Test Case 1: Traversal attempt is sanitized
            const traversalAttempt = '../../../../etc/passwd.jpg';
            const sanitized1 = sanitizeFilename(traversalAttempt, { originalname: 'test.jpg', mimetype: 'image/jpeg' });
            assert.equal(sanitized1, 'passwd.jpg');
            assert.equal(sanitized1.includes('..'), false);
            assert.equal(sanitized1.includes('/'), false);

            // Test Case 2: Attempt to overwrite default profile picture is blocked and generated safely
            const overwriteAttempt = 'defaultProfile.png';
            const sanitized2 = sanitizeFilename(overwriteAttempt, { originalname: 'avatar.png', mimetype: 'image/png' });
            assert.notEqual(sanitized2.toLowerCase(), 'defaultprofile.png');
            assert.match(sanitized2, /^nexora-/);

            // Test Case 3: Attempt to upload non-image extension like .exe or .sh via client name falls back to safe name
            const scriptAttempt = 'shell.sh';
            const sanitized3 = sanitizeFilename(scriptAttempt, { originalname: 'shell.sh', mimetype: 'image/jpeg' });
            assert.match(sanitized3, /^nexora-.*\.jpg$/);

            // Test Case 4: Valid normal image filename with timestamp is preserved
            const normalUpload = '1792315341198_my_vacation.jpg';
            const sanitized4 = sanitizeFilename(normalUpload, { originalname: 'my_vacation.jpg', mimetype: 'image/jpeg' });
            assert.equal(sanitized4, '1792315341198_my_vacation.jpg');
        });
    });
});
