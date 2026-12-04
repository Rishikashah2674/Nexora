import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';

import postModel, { MAX_POST_DESC_LENGTH } from '../Models/postModel.js';
import UserModel from '../Models/userModel.js';
import {
    updatePost,
    deletePost,
    getPost,
    safeDeletePostMediaFile
} from '../Controllers/PostController.js';
import postReducer from '../../client/src/reducers/postReducer.js';
import * as PostRequest from '../../client/src/api/PostRequest.js';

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

describe('Module 2.2: Post Editing, Deletion & Single Post Detail', () => {

    describe('Part 1: Post Editing (updatePost)', () => {
        test('1 & 7. Post owner can edit caption, sets isEdited & editedAt, and returns enriched post', async () => {
            const postId = new mongoose.Types.ObjectId().toString();
            const ownerId = new mongoose.Types.ObjectId().toString();

            const originalFindPost = postModel.findById;
            const originalFindUser = UserModel.findById;
            let capturedUpdate = null;

            postModel.findById = async () => ({
                _id: postId,
                userId: ownerId,
                desc: 'Original caption',
                image: 'nexora-1700000000000-0123456789abcdef.jpg',
                likes: ['u2'],
                createdAt: new Date('2026-10-01T10:00:00Z'),
                updateOne: async (op) => {
                    capturedUpdate = op.$set;
                    return { modifiedCount: 1 };
                }
            });
            UserModel.findById = async () => ({
                _id: ownerId,
                firstname: 'Rishika',
                lastname: 'Shah',
                username: 'rishika_s',
                profilePicture: 'avatar.png',
                password: 'SECRET_PASSWORD_HASH'
            });

            try {
                const req = {
                    params: { id: postId },
                    userId: ownerId,
                    body: { desc: '  Updated caption text!  ' }
                };
                const res = createMockRes();
                await updatePost(req, res);

                assert.equal(res.statusCode, 200);
                assert.equal(capturedUpdate.desc, 'Updated caption text!');
                assert.equal(capturedUpdate.isEdited, true);
                assert.ok(capturedUpdate.editedAt instanceof Date);

                assert.equal(res.data.desc, 'Updated caption text!');
                assert.equal(res.data.image, 'nexora-1700000000000-0123456789abcdef.jpg');
                assert.equal(res.data.isEdited, true);
                assert.equal(res.data.author.username, 'rishika_s');
                assert.equal(res.data.author.password, undefined);
            } finally {
                postModel.findById = originalFindPost;
                UserModel.findById = originalFindUser;
            }
        });

        test('2. Non-owner (including an admin) cannot edit another user post (403)', async () => {
            const postId = new mongoose.Types.ObjectId().toString();
            const ownerId = new mongoose.Types.ObjectId().toString();
            const otherUserOrAdminId = new mongoose.Types.ObjectId().toString();

            const originalFindPost = postModel.findById;
            const originalFindUser = UserModel.findById;

            postModel.findById = async () => ({
                _id: postId,
                userId: ownerId,
                desc: 'Original owner text',
                image: ''
            });
            UserModel.findById = async () => ({
                _id: otherUserOrAdminId,
                isAdmin: true // Even an admin cannot edit someone else's post
            });

            try {
                const req = {
                    params: { id: postId },
                    userId: otherUserOrAdminId,
                    body: { desc: 'Modified by non-owner' }
                };
                const res = createMockRes();
                await updatePost(req, res);

                assert.equal(res.statusCode, 403);
            } finally {
                postModel.findById = originalFindPost;
                UserModel.findById = originalFindUser;
            }
        });

        test('3. Owner can replace an image with a new validated image filename', async () => {
            const postId = new mongoose.Types.ObjectId().toString();
            const ownerId = new mongoose.Types.ObjectId().toString();
            const newImg = 'nexora-1700000000099-fedcba9876543210.webp';

            const originalFindPost = postModel.findById;
            const originalFindUser = UserModel.findById;
            const originalExists = postModel.exists;
            let capturedUpdate = null;

            postModel.findById = async () => ({
                _id: postId,
                userId: ownerId,
                desc: 'Keep this caption',
                image: 'nonexistent-old-image.jpg',
                updateOne: async (op) => {
                    capturedUpdate = op.$set;
                    return { modifiedCount: 1 };
                }
            });
            postModel.exists = async () => null;
            UserModel.findById = async () => ({ _id: ownerId, firstname: 'Owner', lastname: 'One' });

            try {
                const req = {
                    params: { id: postId },
                    userId: ownerId,
                    body: { image: newImg }
                };
                const res = createMockRes();
                await updatePost(req, res);

                assert.equal(res.statusCode, 200);
                assert.equal(capturedUpdate.image, newImg);
                assert.equal(res.data.image, newImg);
                assert.equal(res.data.desc, 'Keep this caption');
            } finally {
                postModel.findById = originalFindPost;
                UserModel.findById = originalFindUser;
                postModel.exists = originalExists;
            }
        });

        test('4. Owner can remove an existing image while keeping a caption', async () => {
            const postId = new mongoose.Types.ObjectId().toString();
            const ownerId = new mongoose.Types.ObjectId().toString();

            const originalFindPost = postModel.findById;
            const originalFindUser = UserModel.findById;
            const originalExists = postModel.exists;
            let capturedUpdate = null;

            postModel.findById = async () => ({
                _id: postId,
                userId: ownerId,
                desc: 'Remaining meaningful caption',
                image: 'nonexistent-removed-image.png',
                updateOne: async (op) => {
                    capturedUpdate = op.$set;
                    return { modifiedCount: 1 };
                }
            });
            postModel.exists = async () => null;
            UserModel.findById = async () => ({ _id: ownerId, firstname: 'Owner', lastname: 'One' });

            try {
                const req = {
                    params: { id: postId },
                    userId: ownerId,
                    body: { removeImage: true }
                };
                const res = createMockRes();
                await updatePost(req, res);

                assert.equal(res.statusCode, 200);
                assert.equal(capturedUpdate.image, '');
                assert.equal(res.data.image, '');
                assert.equal(res.data.desc, 'Remaining meaningful caption');
            } finally {
                postModel.findById = originalFindPost;
                UserModel.findById = originalFindUser;
                postModel.exists = originalExists;
            }
        });

        test('5 & 6. Rejects empty post updates and descriptions exceeding 2,200 characters (400)', async () => {
            const postId = new mongoose.Types.ObjectId().toString();
            const ownerId = new mongoose.Types.ObjectId().toString();

            const originalFindPost = postModel.findById;
            postModel.findById = async () => ({
                _id: postId,
                userId: ownerId,
                desc: 'Some caption',
                image: ''
            });

            try {
                const emptyRes = createMockRes();
                await updatePost({
                    params: { id: postId },
                    userId: ownerId,
                    body: { desc: '   ', removeImage: true }
                }, emptyRes);
                assert.equal(emptyRes.statusCode, 400);
                assert.match(emptyRes.data.message, /cannot be empty/i);

                const tooLongRes = createMockRes();
                await updatePost({
                    params: { id: postId },
                    userId: ownerId,
                    body: { desc: 'x'.repeat(MAX_POST_DESC_LENGTH + 1) }
                }, tooLongRes);
                assert.equal(tooLongRes.statusCode, 400);
                assert.match(tooLongRes.data.message, /2200 characters/i);
            } finally {
                postModel.findById = originalFindPost;
            }
        });
    });

    describe('Part 2: Post Deletion & Safe Media Cleanup (deletePost & safeDeletePostMediaFile)', () => {
        test('8 & 13. Post owner can delete post; missing media file does not fail deletion', async () => {
            const postId = new mongoose.Types.ObjectId().toString();
            const ownerId = new mongoose.Types.ObjectId().toString();

            const originalFindPost = postModel.findById;
            const originalExists = postModel.exists;
            let deletedFromDb = false;

            postModel.findById = async () => ({
                _id: postId,
                userId: ownerId,
                image: 'missing-on-disk-file-999.jpg',
                deleteOne: async () => {
                    deletedFromDb = true;
                }
            });
            postModel.exists = async () => null;

            try {
                const res = createMockRes();
                await deletePost({ params: { id: postId }, userId: ownerId }, res);
                assert.equal(res.statusCode, 200);
                assert.equal(deletedFromDb, true);
                assert.equal(res.data._id, postId);
            } finally {
                postModel.findById = originalFindPost;
                postModel.exists = originalExists;
            }
        });

        test('9 & 10. Non-owner rejected (403); database-verified admin allowed to delete', async () => {
            const postId = new mongoose.Types.ObjectId().toString();
            const ownerId = new mongoose.Types.ObjectId().toString();
            const attackerId = new mongoose.Types.ObjectId().toString();
            const adminId = new mongoose.Types.ObjectId().toString();

            const originalFindPost = postModel.findById;
            const originalFindUser = UserModel.findById;

            let deletedByAdmin = false;
            postModel.findById = async () => ({
                _id: postId,
                userId: ownerId,
                image: '', // text-only or no image
                deleteOne: async () => {
                    deletedByAdmin = true;
                }
            });
            UserModel.findById = async (id) => {
                if (id === adminId) return { _id: adminId, isAdmin: true };
                return { _id: id, isAdmin: false };
            };

            try {
                const forbiddenRes = createMockRes();
                await deletePost({ params: { id: postId }, userId: attackerId }, forbiddenRes);
                assert.equal(forbiddenRes.statusCode, 403);
                assert.equal(deletedByAdmin, false);

                const adminRes = createMockRes();
                await deletePost({ params: { id: postId }, userId: adminId }, adminRes);
                assert.equal(adminRes.statusCode, 200);
                assert.equal(deletedByAdmin, true);
            } finally {
                postModel.findById = originalFindPost;
                UserModel.findById = originalFindUser;
            }
        });

        test('11 & 12. safeDeletePostMediaFile only removes unreferenced files inside images dir and never deletes protected/default files', async () => {
            const rootTmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nexora-media-del-'));
            const imagesDir = path.join(rootTmp, 'images');
            await fs.promises.mkdir(imagesDir, { recursive: true });

            const postImage = 'nexora-1700000000123-abcdef1234567890.png';
            const postImgPath = path.join(imagesDir, postImage);
            const defaultProfilePath = path.join(imagesDir, 'defaultProfile.png');
            const defaultCoverPath = path.join(imagesDir, 'defaultCover.jpg');
            const outsideFilePath = path.join(rootTmp, 'outside-secret.txt');

            await fs.promises.writeFile(postImgPath, 'img-data');
            await fs.promises.writeFile(defaultProfilePath, 'default-profile');
            await fs.promises.writeFile(defaultCoverPath, 'default-cover');
            await fs.promises.writeFile(outsideFilePath, 'keep-me');

            const originalExists = postModel.exists;
            postModel.exists = async () => null;

            try {
                // Path traversal outside imagesDir must fail
                const traversalRes = await safeDeletePostMediaFile('../outside-secret.txt', imagesDir);
                assert.equal(traversalRes.deleted, false);
                assert.equal(fs.existsSync(outsideFilePath), true);

                // Protected default assets must never be deleted
                const defProfileRes = await safeDeletePostMediaFile('defaultProfile.png', imagesDir);
                assert.equal(defProfileRes.deleted, false);
                assert.equal(fs.existsSync(defaultProfilePath), true);

                const defCoverRes = await safeDeletePostMediaFile('defaultCover.jpg', imagesDir);
                assert.equal(defCoverRes.deleted, false);
                assert.equal(fs.existsSync(defaultCoverPath), true);

                // Valid post image inside imagesDir is safely deleted
                const okRes = await safeDeletePostMediaFile(postImage, imagesDir);
                assert.equal(okRes.deleted, true);
                assert.equal(fs.existsSync(postImgPath), false);

                // Missing file returns missing: true cleanly without throwing
                const missingRes = await safeDeletePostMediaFile('does-not-exist.jpg', imagesDir);
                assert.equal(missingRes.deleted, false);
                assert.equal(missingRes.missing, true);
            } finally {
                postModel.exists = originalExists;
                await fs.promises.rm(rootTmp, { recursive: true, force: true });
            }
        });
    });

    describe('Part 5: Single Post Detail API & Legacy Post Compatibility', () => {
        test('14 & 15. getPost enforces private access, supports legacy posts, and enriches author', async () => {
            const postId = new mongoose.Types.ObjectId().toString();
            const ownerId = new mongoose.Types.ObjectId().toString();
            const followerId = new mongoose.Types.ObjectId().toString();
            const strangerId = new mongoose.Types.ObjectId().toString();

            const originalFindPost = postModel.findById;
            const originalFindUser = UserModel.findById;

            // Legacy post without isEdited / editedAt fields
            postModel.findById = async () => ({
                _id: postId,
                userId: ownerId,
                desc: 'Legacy post content',
                image: '1686729699082img1.jpg',
                likes: []
            });
            UserModel.findById = async () => ({
                _id: ownerId,
                firstname: 'Legacy',
                lastname: 'Creator',
                username: null, // legacy account
                isPrivate: true,
                isDeactivated: false,
                isBanned: false,
                followers: [followerId],
                password: 'HASH'
            });

            try {
                // Stranger blocked with 403
                const strangerRes = createMockRes();
                await getPost({ params: { id: postId }, userId: strangerId }, strangerRes);
                assert.equal(strangerRes.statusCode, 403);

                // Approved follower succeeds and receives enriched legacy post
                const followerRes = createMockRes();
                await getPost({ params: { id: postId }, userId: followerId }, followerRes);
                assert.equal(followerRes.statusCode, 200);
                assert.equal(followerRes.data.desc, 'Legacy post content');
                assert.equal(followerRes.data.author.firstname, 'Legacy');
                assert.equal(followerRes.data.author.username, null);
                assert.equal(followerRes.data.author.password, undefined);
            } finally {
                postModel.findById = originalFindPost;
                UserModel.findById = originalFindUser;
            }
        });

        test('Frontend PostRequest & PostReducer handle single-post, update, and delete state cleanly', () => {
            assert.equal(typeof PostRequest.getPost, 'function');
            assert.equal(typeof PostRequest.updatePost, 'function');
            assert.equal(typeof PostRequest.deletePost, 'function');

            const initial = {
                posts: [
                    { _id: 'p1', desc: 'Original' },
                    { _id: 'p2', desc: 'Second' }
                ],
                currentPost: { _id: 'p1', desc: 'Original' },
                loading: false,
                detailLoading: false,
                error: false,
                detailError: null,
                uploading: false
            };

            const afterUpdate = postReducer(initial, {
                type: 'UPDATE_POST_SUCCESS',
                data: { _id: 'p1', desc: 'Edited!', isEdited: true }
            });
            assert.equal(afterUpdate.posts[0].desc, 'Edited!');
            assert.equal(afterUpdate.currentPost.isEdited, true);

            const afterDelete = postReducer(afterUpdate, {
                type: 'DELETE_POST_SUCCESS',
                data: 'p1'
            });
            assert.equal(afterDelete.posts.length, 1);
            assert.equal(afterDelete.posts[0]._id, 'p2');
            assert.equal(afterDelete.currentPost, null);
        });
    });
});
