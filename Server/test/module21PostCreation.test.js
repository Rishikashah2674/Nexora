import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';

import postModel, { MAX_POST_DESC_LENGTH } from '../Models/postModel.js';
import UserModel from '../Models/userModel.js';
import {
    generateSafeUploadFilename,
    signUploadCleanupToken,
    safeCleanupUploadedFile
} from '../Routes/UploadRoute.js';
import {
    createPost,
    getPost,
    getUserPosts,
    timeline,
    validatePostImageFilename,
    buildPublicAuthorSummary,
    enrichPostsWithAuthors
} from '../Controllers/PostController.js';
import { uploadPost } from '../../client/src/actions/UploadAction.js';
import API from '../../client/src/api/ApiClient.js';

process.env.JWT_KEY = 'MERN_SECRET_KEY_2026';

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

describe('Module 2.1: Post Creation Hardening, Text Posts & Author Enrichment', () => {

    describe('Post Creation & Validation (createPost)', () => {
        test('Creates a text-only post and trims description', async () => {
            const authorId = new mongoose.Types.ObjectId().toString();
            const originalSave = postModel.prototype.save;
            const originalFindById = UserModel.findById;

            let savedDoc = null;
            postModel.prototype.save = async function () {
                savedDoc = this;
                return this;
            };
            UserModel.findById = async () => ({
                _id: authorId,
                firstname: 'Maya',
                lastname: 'Lin',
                username: 'maya_lin',
                profilePicture: 'avatar1.png',
                password: 'SECRET_HASH',
                email: 'maya@nexora.com',
                isAdmin: false
            });

            try {
                const req = {
                    userId: authorId,
                    body: { desc: '   Hello Nexora community!   ' }
                };
                const res = createMockRes();
                await createPost(req, res);

                assert.equal(res.statusCode, 200);
                assert.equal(savedDoc.desc, 'Hello Nexora community!');
                assert.equal(savedDoc.image, '');
                assert.deepEqual(savedDoc.likes, []);
                assert.equal(res.data.author.username, 'maya_lin');
                assert.equal(res.data.author.firstname, 'Maya');
                assert.equal(res.data.author.password, undefined);
                assert.equal(res.data.author.email, undefined);
            } finally {
                postModel.prototype.save = originalSave;
                UserModel.findById = originalFindById;
            }
        });

        test('Creates an image-only post and a text + image post with validated server filename', async () => {
            const authorId = new mongoose.Types.ObjectId().toString();
            const originalSave = postModel.prototype.save;
            postModel.prototype.save = async function () { return this; };

            try {
                const imgOnlyRes = createMockRes();
                await createPost({
                    userId: authorId,
                    body: { desc: '', image: 'nexora-1700000000000-abcdef1234567890.png' }
                }, imgOnlyRes);
                assert.equal(imgOnlyRes.statusCode, 200);
                assert.equal(imgOnlyRes.data.image, 'nexora-1700000000000-abcdef1234567890.png');
                assert.equal(imgOnlyRes.data.desc, '');

                const bothRes = createMockRes();
                await createPost({
                    userId: authorId,
                    body: {
                        desc: 'Sunset view',
                        image: 'nexora-1700000000001-1234567890abcdef.webp'
                    }
                }, bothRes);
                assert.equal(bothRes.statusCode, 200);
                assert.equal(bothRes.data.desc, 'Sunset view');
                assert.equal(bothRes.data.image, 'nexora-1700000000001-1234567890abcdef.webp');
            } finally {
                postModel.prototype.save = originalSave;
            }
        });

        test('Rejects empty post and descriptions exceeding 2,200 characters', async () => {
            const authorId = new mongoose.Types.ObjectId().toString();

            const emptyRes = createMockRes();
            await createPost({ userId: authorId, body: { desc: '   ', image: '' } }, emptyRes);
            assert.equal(emptyRes.statusCode, 400);

            const longDesc = 'a'.repeat(MAX_POST_DESC_LENGTH + 1);
            const tooLongRes = createMockRes();
            await createPost({ userId: authorId, body: { desc: longDesc } }, tooLongRes);
            assert.equal(tooLongRes.statusCode, 400);
            assert.match(tooLongRes.data.message, /2200 characters/i);
        });

        test('Rejects path traversal, external URLs, and invalid extensions for post image filenames', async () => {
            const authorId = new mongoose.Types.ObjectId().toString();
            const badInputs = [
                'https://evil.example.com/tracker.png',
                'http://localhost:5000/images/test.jpg',
                'data:image/png;base64,AAAA',
                '../../etc/passwd.jpg',
                'folder/nested.png',
                'script.sh',
                'anim.gif'
            ];

            for (const badImage of badInputs) {
                const check = validatePostImageFilename(badImage);
                assert.equal(check.valid, false, `Expected rejection for: ${badImage}`);

                const res = createMockRes();
                await createPost({ userId: authorId, body: { desc: 'Test', image: badImage } }, res);
                assert.equal(res.statusCode, 400);
            }
        });
    });

    describe('Upload Filename Safety, Error Propagation & Orphan Cleanup', () => {
        test('Generates unique collision-resistant filenames ignoring client-supplied names', () => {
            const fileMeta = { originalname: 'defaultProfile.png', mimetype: 'image/png' };
            const nameA = generateSafeUploadFilename(fileMeta);
            const nameB = generateSafeUploadFilename(fileMeta);

            assert.notEqual(nameA, nameB);
            assert.notEqual(nameA.toLowerCase(), 'defaultprofile.png');
            assert.match(nameA, /^nexora-\d+-[a-f0-9]{16}\.png$/);
            assert.match(nameB, /^nexora-\d+-[a-f0-9]{16}\.png$/);
        });

        test('uploadPost Redux action propagates errors to caller after dispatching UPLOAD_FAIL', async () => {
            const originalPost = API.post;
            API.post = async () => {
                const err = new Error('Server validation failed');
                err.response = { status: 400, data: { message: 'Post content cannot exceed 2200 characters' } };
                throw err;
            };

            const dispatched = [];
            const mockDispatch = (action) => dispatched.push(action);

            try {
                await assert.rejects(async () => {
                    await uploadPost({ desc: 'Test' })(mockDispatch);
                });
                assert.equal(dispatched[0].type, 'UPLOAD_START');
                assert.equal(dispatched[1].type, 'UPLOAD_FAIL');
            } finally {
                API.post = originalPost;
            }
        });

        test('safeCleanupUploadedFile removes only the exact file created by the requester when unreferenced', async () => {
            const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nexora-upload-test-'));
            const userId = new mongoose.Types.ObjectId().toString();
            const otherUserId = new mongoose.Types.ObjectId().toString();
            const generatedName = `nexora-${Date.now()}-0123456789abcdef.jpg`;
            const targetPath = path.join(tmpDir, generatedName);
            const protectedPath = path.join(tmpDir, 'defaultProfile.png');

            await fs.promises.writeFile(targetPath, 'dummy-image-bytes');
            await fs.promises.writeFile(protectedPath, 'protected-asset');

            const token = signUploadCleanupToken(generatedName, userId);

            const originalExists = postModel.exists;
            postModel.exists = async () => null; // Not referenced by any post

            try {
                // Other user cannot delete the uploaded file
                const wrongUserResult = await safeCleanupUploadedFile({
                    filename: generatedName,
                    uploadToken: token,
                    requesterId: otherUserId,
                    baseDir: tmpDir
                });
                assert.equal(wrongUserResult.cleaned, false);
                assert.equal(fs.existsSync(targetPath), true);

                // Protected filename cannot be cleaned up even with forged call
                const protectedResult = await safeCleanupUploadedFile({
                    filename: 'defaultProfile.png',
                    uploadToken: signUploadCleanupToken('defaultProfile.png', userId),
                    requesterId: userId,
                    baseDir: tmpDir
                });
                assert.equal(protectedResult.cleaned, false);
                assert.equal(fs.existsSync(protectedPath), true);

                // Exact uploader with valid token deletes only the newly uploaded file
                const validResult = await safeCleanupUploadedFile({
                    filename: generatedName,
                    uploadToken: token,
                    requesterId: userId,
                    baseDir: tmpDir
                });
                assert.equal(validResult.cleaned, true);
                assert.equal(fs.existsSync(targetPath), false);
                assert.equal(fs.existsSync(protectedPath), true);
            } finally {
                postModel.exists = originalExists;
                await fs.promises.rm(tmpDir, { recursive: true, force: true });
            }
        });
    });

    describe('Author Enrichment & Privacy / Safety Preservation', () => {
        test('buildPublicAuthorSummary handles active, legacy (no username), and deleted/unavailable authors safely', () => {
            const activeAuthor = buildPublicAuthorSummary({
                _id: 'u1',
                firstname: 'Jordan',
                lastname: 'Lee',
                username: 'jordan_lee',
                profilePicture: 'jordan.png',
                email: 'jordan@nexora.com',
                password: 'HASH',
                passwordResetToken: 'RESET',
                tokenVersion: 3,
                isAdmin: true
            });
            assert.equal(activeAuthor.firstname, 'Jordan');
            assert.equal(activeAuthor.lastname, 'Lee');
            assert.equal(activeAuthor.username, 'jordan_lee');
            assert.equal(activeAuthor.profilePicture, 'jordan.png');
            assert.equal(activeAuthor.password, undefined);
            assert.equal(activeAuthor.email, undefined);
            assert.equal(activeAuthor.passwordResetToken, undefined);
            assert.equal(activeAuthor.tokenVersion, undefined);
            assert.equal(activeAuthor.isAdmin, undefined);

            const legacyAuthor = buildPublicAuthorSummary({
                _id: 'u2',
                firstname: 'Legacy',
                lastname: 'Member',
                profilePicture: null
            });
            assert.equal(legacyAuthor.firstname, 'Legacy');
            assert.equal(legacyAuthor.username, null);
            assert.equal(legacyAuthor.isUnavailable, false);

            const missingAuthor = buildPublicAuthorSummary(null, 'deleted_99');
            assert.equal(missingAuthor.isUnavailable, true);
            assert.equal(missingAuthor.firstname, 'Unavailable');

            const bannedAuthor = buildPublicAuthorSummary({ _id: 'u3', isBanned: true, firstname: 'Banned' });
            assert.equal(bannedAuthor.isUnavailable, true);
        });

        test('timeline and getUserPosts enrich posts with real author details using batch lookup while enforcing privacy', async () => {
            const viewerId = new mongoose.Types.ObjectId().toString();
            const friendId = new mongoose.Types.ObjectId().toString();
            const privateNonFollowerId = new mongoose.Types.ObjectId().toString();

            const originalPostFind = postModel.find;
            const originalUserFind = UserModel.find;
            const originalUserFindById = UserModel.findById;
            const originalAggregate = UserModel.aggregate;

            const viewerDoc = {
                _id: viewerId,
                firstname: 'Viewer',
                lastname: 'One',
                username: 'viewer_one',
                profilePicture: 'viewer.png',
                password: 'SECRET',
                isPrivate: false,
                isDeactivated: false,
                isBanned: false,
                followers: []
            };
            const friendDoc = {
                _id: friendId,
                firstname: 'Friend',
                lastname: 'Two',
                username: null, // legacy user without username
                profilePicture: 'friend.jpg',
                password: 'SECRET',
                isPrivate: true,
                isDeactivated: false,
                isBanned: false,
                followers: [viewerId]
            };
            const privateDoc = {
                _id: privateNonFollowerId,
                firstname: 'Private',
                lastname: 'Stranger',
                username: 'private_stranger',
                isPrivate: true,
                isDeactivated: false,
                isBanned: false,
                followers: []
            };

            let userFindCallCount = 0;
            postModel.find = async () => [
                { _id: 'post_self', userId: viewerId, desc: 'Self post', createdAt: new Date() }
            ];
            UserModel.aggregate = async () => [{
                followingUserPosts: [
                    { _id: 'post_friend', userId: friendId, desc: 'Friend post', createdAt: new Date() },
                    { _id: 'post_private', userId: privateNonFollowerId, desc: 'Hidden', createdAt: new Date() }
                ]
            }];
            UserModel.find = async () => {
                userFindCallCount += 1;
                return [viewerDoc, friendDoc, privateDoc];
            };
            UserModel.findById = async (id) => (id === friendId ? friendDoc : privateDoc);

            try {
                const tlRes = createMockRes();
                await timeline({ params: { id: viewerId }, userId: viewerId }, tlRes);
                assert.equal(tlRes.statusCode, 200);
                // Only 1 batch UserModel.find query for all authors (no N+1)
                assert.equal(userFindCallCount, 1);
                // Private unfollowed post excluded
                assert.equal(tlRes.data.length, 2);

                const friendPost = tlRes.data.find((p) => p._id === 'post_friend');
                assert.equal(friendPost.author.firstname, 'Friend');
                assert.equal(friendPost.author.username, null);
                assert.equal(friendPost.author.profilePicture, 'friend.jpg');
                assert.equal(friendPost.author.password, undefined);

                // Direct profile posts fetch allowed for approved follower and enriched
                const profRes = createMockRes();
                postModel.find = async () => [
                    { _id: 'post_friend', userId: friendId, desc: 'Friend post', createdAt: new Date() }
                ];
                await getUserPosts({ params: { userId: friendId }, userId: viewerId }, profRes);
                assert.equal(profRes.statusCode, 200);
                assert.equal(profRes.data[0].author.firstname, 'Friend');

                // Direct single post fetch for non-follower of private account blocked
                const singleBlockedRes = createMockRes();
                const originalFindPostById = postModel.findById;
                postModel.findById = async () => ({
                    _id: new mongoose.Types.ObjectId().toString(),
                    userId: privateNonFollowerId,
                    desc: 'Hidden'
                });
                await getPost({ params: { id: new mongoose.Types.ObjectId().toString() }, userId: viewerId }, singleBlockedRes);
                assert.equal(singleBlockedRes.statusCode, 403);
                postModel.findById = originalFindPostById;

                // Batch enrichment handles missing authors safely
                UserModel.find = async () => [];
                const enrichedOrphans = await enrichPostsWithAuthors([{ _id: 'p_orphan', userId: 'deleted_123', desc: 'Old post' }]);
                assert.equal(enrichedOrphans[0].author.isUnavailable, true);
            } finally {
                postModel.find = originalPostFind;
                UserModel.find = originalUserFind;
                UserModel.findById = originalUserFindById;
                UserModel.aggregate = originalAggregate;
            }
        });
    });
});
