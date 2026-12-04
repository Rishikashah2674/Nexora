import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'os';
import path from 'path';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

import postModel, {
    MAX_POST_IMAGES,
    MAX_POST_VIDEOS,
    normalizePostMedia
} from '../Models/postModel.js';
import UserModel from '../Models/userModel.js';
import UploadRoute, {
    IMAGES_DIR,
    VIDEOS_DIR,
    MAX_UPLOAD_SIZE_BYTES,
    MAX_VIDEO_UPLOAD_SIZE_BYTES,
    validateUploadFileType,
    generateSafeUploadFilename,
    signUploadCleanupToken,
    verifyUploadToken,
    safeCleanupUploadedFile
} from '../Routes/UploadRoute.js';
import {
    createPost,
    updatePost,
    deletePost,
    getPost,
    safeDeletePostMediaFile
} from '../Controllers/PostController.js';
import * as UploadRequest from '../../client/src/api/UploadRequest.js';
import {
    getNormalizedPostMedia,
    resolveMediaUrl,
    validateSelectedMediaFiles
} from '../../client/src/utils/mediaUtils.js';

process.env.JWT_KEY = process.env.JWT_KEY || 'MERN_SECRET_KEY_2026';

function createMockRes() {
    return {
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
}

function makeObjectId(suffix) {
    const hex = suffix.replace(/[^a-f0-9]/gi, 'a').slice(-24);
    return hex.padStart(24, '0');
}

function makeAuthToken(userId, username = 'tester') {
    return jwt.sign({ username, id: userId, tokenVersion: 0 }, process.env.JWT_KEY, { expiresIn: '1h' });
}

async function withUploadTestServer(fn) {
    const app = express();
    app.use(express.json());
    app.use('/upload', UploadRoute);

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
        return await fn(baseUrl);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
}

describe('Module 2.4: Video Uploads, Multiple Images & Media Management', () => {

    describe('Image Upload Pipeline Tests (1-8)', () => {
        test('1-4. Single image, multiple images (up to 10), and rejection of >10 images & oversized (>5MB) images', async () => {
            const userId = makeObjectId('u24a');
            const token = makeAuthToken(userId);
            const origFindUser = UserModel.findById;
            UserModel.findById = async () => ({
                _id: userId,
                isDeactivated: false,
                isBanned: false,
                tokenVersion: 0
            });

            const createdFiles = [];

            try {
                await withUploadTestServer(async (baseUrl) => {
                    // 1. Single-image upload works
                    const singleForm = new FormData();
                    singleForm.append('file', new Blob(['fake-jpg'], { type: 'image/jpeg' }), 'vacation.jpg');
                    const singleRes = await fetch(`${baseUrl}/upload/`, {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${token}` },
                        body: singleForm
                    });
                    const singleBody = await singleRes.json();
                    assert.equal(singleRes.status, 200);
                    assert.match(singleBody.filename, /^nexora-\d+-[a-f0-9]{16}\.jpg$/);
                    assert.ok(singleBody.uploadToken);
                    createdFiles.push(path.join(IMAGES_DIR, singleBody.filename));

                    // 2 & 3. Multiple-image upload works up to 10 images
                    const multiForm = new FormData();
                    for (let i = 0; i < MAX_POST_IMAGES; i += 1) {
                        multiForm.append(
                            'files',
                            new Blob([`img-${i}`], { type: 'image/webp' }),
                            `photo-${i}.webp`
                        );
                    }
                    const multiRes = await fetch(`${baseUrl}/upload/images`, {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${token}` },
                        body: multiForm
                    });
                    const multiBody = await multiRes.json();
                    assert.equal(multiRes.status, 200);
                    assert.equal(multiBody.count, MAX_POST_IMAGES);
                    assert.equal(multiBody.files.length, MAX_POST_IMAGES);
                    for (const f of multiBody.files) {
                        assert.equal(f.type, 'image');
                        assert.match(f.filename, /^nexora-\d+-[a-f0-9]{16}\.webp$/);
                        createdFiles.push(path.join(IMAGES_DIR, f.filename));
                    }

                    // 4. More than 10 images are rejected
                    const tooManyForm = new FormData();
                    for (let i = 0; i < MAX_POST_IMAGES + 1; i += 1) {
                        tooManyForm.append(
                            'files',
                            new Blob([`extra-${i}`], { type: 'image/png' }),
                            `extra-${i}.png`
                        );
                    }
                    const tooManyRes = await fetch(`${baseUrl}/upload/images`, {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${token}` },
                        body: tooManyForm
                    });
                    const tooManyBody = await tooManyRes.json();
                    assert.equal(tooManyRes.status, 400);
                    assert.match(tooManyBody.message, /Maximum 10 images/i);

                    // 5. Unsupported image format rejected
                    const badTypeForm = new FormData();
                    badTypeForm.append('files', new Blob(['gif-bytes'], { type: 'image/gif' }), 'anim.gif');
                    const badTypeRes = await fetch(`${baseUrl}/upload/images`, {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${token}` },
                        body: badTypeForm
                    });
                    assert.equal(badTypeRes.status, 400);

                    // 6. Oversized image (>5 MB) rejected
                    const oversizedBuf = Buffer.alloc(MAX_UPLOAD_SIZE_BYTES + 1024, 1);
                    const bigImgForm = new FormData();
                    bigImgForm.append('files', new Blob([oversizedBuf], { type: 'image/png' }), 'huge.png');
                    const bigImgRes = await fetch(`${baseUrl}/upload/images`, {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${token}` },
                        body: bigImgForm
                    });
                    const bigImgBody = await bigImgRes.json();
                    assert.equal(bigImgRes.status, 400);
                    assert.match(bigImgBody.message, /5MB/i);
                });
            } finally {
                UserModel.findById = origFindUser;
                for (const fp of createdFiles) {
                    await fs.promises.rm(fp, { force: true });
                }
            }
        });

        test('7 & 8. Unique filenames generated and path traversal from client names prevented', () => {
            const unsafeFile = { originalname: '../../etc/passwd.png', mimetype: 'image/png' };
            const name1 = generateSafeUploadFilename(unsafeFile, 'image');
            const name2 = generateSafeUploadFilename(unsafeFile, 'image');

            assert.notEqual(name1, name2);
            assert.match(name1, /^nexora-\d+-[a-f0-9]{16}\.png$/);
            assert.equal(name1.includes('..'), false);
            assert.equal(name1.includes('/'), false);
            assert.equal(name1.includes('passwd'), false);
        });
    });

    describe('Video Upload Pipeline Tests (1-7)', () => {
        test('1-5. MP4 & WebM uploads succeed; unsupported formats, >50MB, and MIME/extension mismatch rejected', async () => {
            const userId = makeObjectId('u24v');
            const token = makeAuthToken(userId);
            const origFindUser = UserModel.findById;
            UserModel.findById = async () => ({
                _id: userId,
                isDeactivated: false,
                isBanned: false,
                tokenVersion: 0
            });

            const createdVideos = [];

            try {
                await withUploadTestServer(async (baseUrl) => {
                    // 1. MP4 upload works
                    const mp4Form = new FormData();
                    mp4Form.append('file', new Blob(['mp4-bytes'], { type: 'video/mp4' }), 'clip.mp4');
                    const mp4Res = await fetch(`${baseUrl}/upload/video`, {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${token}` },
                        body: mp4Form
                    });
                    const mp4Body = await mp4Res.json();
                    assert.equal(mp4Res.status, 200);
                    assert.equal(mp4Body.type, 'video');
                    assert.match(mp4Body.filename, /^nexora-\d+-[a-f0-9]{16}\.mp4$/);
                    assert.ok(mp4Body.uploadToken);
                    createdVideos.push(path.join(VIDEOS_DIR, mp4Body.filename));

                    // 2. WebM upload works
                    const webmForm = new FormData();
                    webmForm.append('file', new Blob(['webm-bytes'], { type: 'video/webm' }), 'clip.webm');
                    const webmRes = await fetch(`${baseUrl}/upload/video`, {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${token}` },
                        body: webmForm
                    });
                    const webmBody = await webmRes.json();
                    assert.equal(webmRes.status, 200);
                    assert.match(webmBody.filename, /^nexora-\d+-[a-f0-9]{16}\.webm$/);
                    createdVideos.push(path.join(VIDEOS_DIR, webmBody.filename));

                    // 3. Unsupported video format rejected (.mov)
                    const movForm = new FormData();
                    movForm.append('file', new Blob(['mov-bytes'], { type: 'video/quicktime' }), 'movie.mov');
                    const movRes = await fetch(`${baseUrl}/upload/video`, {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${token}` },
                        body: movForm
                    });
                    assert.equal(movRes.status, 400);

                    // 4. Video > 50 MB rejected
                    const hugeVideo = Buffer.alloc(MAX_VIDEO_UPLOAD_SIZE_BYTES + 2048, 0);
                    const bigVidForm = new FormData();
                    bigVidForm.append('file', new Blob([hugeVideo], { type: 'video/mp4' }), 'huge.mp4');
                    const bigVidRes = await fetch(`${baseUrl}/upload/video`, {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${token}` },
                        body: bigVidForm
                    });
                    const bigVidBody = await bigVidRes.json();
                    assert.equal(bigVidRes.status, 400);
                    assert.match(bigVidBody.message, /50MB/i);

                    // 5. Invalid MIME / extension combination rejected
                    const mismatchCheck = validateUploadFileType(
                        { originalname: 'fake.mp4', mimetype: 'image/png' },
                        'video'
                    );
                    assert.equal(mismatchCheck.valid, false);

                    const mismatchForm = new FormData();
                    mismatchForm.append('file', new Blob(['spoof'], { type: 'video/mp4' }), 'spoof.png');
                    const mismatchRes = await fetch(`${baseUrl}/upload/video`, {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${token}` },
                        body: mismatchForm
                    });
                    assert.equal(mismatchRes.status, 400);
                });
            } finally {
                UserModel.findById = origFindUser;
                for (const fp of createdVideos) {
                    await fs.promises.rm(fp, { force: true });
                }
            }
        });

        test('6 & 7. Unique video filenames generated and video token ownership enforced', async () => {
            const ownerA = makeObjectId('aa4');
            const attackerB = makeObjectId('bb4');
            const v1 = generateSafeUploadFilename({ originalname: '../my video.mp4', mimetype: 'video/mp4' }, 'video');
            const v2 = generateSafeUploadFilename({ originalname: '../my video.mp4', mimetype: 'video/mp4' }, 'video');
            assert.notEqual(v1, v2);
            assert.match(v1, /^nexora-\d+-[a-f0-9]{16}\.mp4$/);

            const tokenA = signUploadCleanupToken(v1, ownerA, { mediaType: 'video', uploadPurpose: 'post_media' });
            const ownerCheck = verifyUploadToken({
                filename: v1,
                uploadToken: tokenA,
                requesterId: ownerA,
                expectedType: 'video',
                expectedPurpose: 'post_media'
            });
            assert.equal(ownerCheck.valid, true);

            const spoofCheck = verifyUploadToken({
                filename: v1,
                uploadToken: tokenA,
                requesterId: attackerB,
                expectedType: 'video',
                expectedPurpose: 'post_media'
            });
            assert.equal(spoofCheck.valid, false);
        });
    });

    describe('Post Creation & Editing Tests (1-10)', () => {
        test('1-5. Text-only, legacy single-image, multi-image, and video posts persist cleanly; mixed media rejected', async () => {
            const authorId = makeObjectId('u24c');
            const origSave = postModel.prototype.save;
            const origFindUser = UserModel.findById;

            const savedDocs = [];
            postModel.prototype.save = async function () {
                savedDocs.push(this);
                return this;
            };
            UserModel.findById = async () => ({ _id: authorId, firstname: 'Maya', lastname: 'Shah' });

            const tmpImg1 = path.join(IMAGES_DIR, `nexora-1700000000010-0123456789abcdef.jpg`);
            const tmpImg2 = path.join(IMAGES_DIR, `nexora-1700000000011-0123456789abcdef.png`);
            const tmpVid = path.join(VIDEOS_DIR, `nexora-1700000000012-0123456789abcdef.mp4`);

            try {
                // 1. Text-only post
                const rText = createMockRes();
                await createPost({ userId: authorId, body: { desc: 'Pure text update' } }, rText);
                assert.equal(rText.statusCode, 200);
                assert.equal(rText.data.desc, 'Pure text update');
                assert.equal(rText.data.media.length, 0);

                // 2. Legacy single-image post
                const rLegacy = createMockRes();
                await createPost({
                    userId: authorId,
                    body: { desc: 'Single image', image: 'nexora-1700000000009-abcdef0123456789.jpg' }
                }, rLegacy);
                assert.equal(rLegacy.statusCode, 200);
                assert.equal(rLegacy.data.image, 'nexora-1700000000009-abcdef0123456789.jpg');
                assert.equal(rLegacy.data.media.length, 0);

                // 3. Multi-image post (does not duplicate into legacy `image` field)
                const img1Name = path.basename(tmpImg1);
                const img2Name = path.basename(tmpImg2);
                const rMulti = createMockRes();
                await createPost({
                    userId: authorId,
                    body: {
                        desc: 'Gallery',
                        media: [
                            {
                                type: 'image',
                                filename: img1Name,
                                mimeType: 'image/jpeg',
                                size: 1024,
                                uploadToken: signUploadCleanupToken(img1Name, authorId, { mediaType: 'image' })
                            },
                            {
                                type: 'image',
                                filename: img2Name,
                                mimeType: 'image/png',
                                size: 2048,
                                uploadToken: signUploadCleanupToken(img2Name, authorId, { mediaType: 'image' })
                            }
                        ]
                    }
                }, rMulti);
                assert.equal(rMulti.statusCode, 200);
                assert.equal(rMulti.data.image, '');
                assert.equal(rMulti.data.media.length, 2);
                assert.equal(rMulti.data.media[0].uploadToken, undefined);

                // 4. Video post
                const vidName = path.basename(tmpVid);
                const rVid = createMockRes();
                await createPost({
                    userId: authorId,
                    body: {
                        desc: 'Demo reel',
                        media: [
                            {
                                type: 'video',
                                filename: vidName,
                                mimeType: 'video/mp4',
                                size: 8192,
                                uploadToken: signUploadCleanupToken(vidName, authorId, { mediaType: 'video' })
                            }
                        ]
                    }
                }, rVid);
                assert.equal(rVid.statusCode, 200);
                assert.equal(rVid.data.media.length, 1);
                assert.equal(rVid.data.media[0].type, 'video');

                // 5. Mixed image + video rejected (and cleans up uploaded files!)
                await fs.promises.writeFile(tmpImg1, 'img-bytes');
                await fs.promises.writeFile(tmpVid, 'vid-bytes');
                const origExists = postModel.exists;
                postModel.exists = async () => null;
                try {
                    const rMixed = createMockRes();
                    await createPost({
                        userId: authorId,
                        body: {
                            desc: 'Mixed invalid',
                            media: [
                                {
                                    type: 'image',
                                    filename: img1Name,
                                    uploadToken: signUploadCleanupToken(img1Name, authorId, { mediaType: 'image' })
                                },
                                {
                                    type: 'video',
                                    filename: vidName,
                                    uploadToken: signUploadCleanupToken(vidName, authorId, { mediaType: 'video' })
                                }
                            ]
                        }
                    }, rMixed);
                    assert.equal(rMixed.statusCode, 400);
                    assert.match(rMixed.data.message, /Cannot mix images and video/i);
                    // Failed creation cleaned up uploaded files
                    assert.equal(fs.existsSync(tmpImg1), false);
                    assert.equal(fs.existsSync(tmpVid), false);
                } finally {
                    postModel.exists = origExists;
                }
            } finally {
                postModel.prototype.save = origSave;
                UserModel.findById = origFindUser;
                await fs.promises.rm(tmpImg1, { force: true });
                await fs.promises.rm(tmpImg2, { force: true });
                await fs.promises.rm(tmpVid, { force: true });
            }
        });

        test('6-10. Remove individual image, replace/remove video, and failed edit cleans only new uploads leaving existing intact', async () => {
            const postId = makeObjectId('f24e');
            const ownerId = makeObjectId('a24e');

            const keepImg = 'nexora-1700000000020-1111111111111111.jpg';
            const dropImg = 'nexora-1700000000021-2222222222222222.jpg';
            const oldVid = 'nexora-1700000000022-3333333333333333.mp4';
            const newVid = 'nexora-1700000000023-4444444444444444.webm';

            const keepImgPath = path.join(IMAGES_DIR, keepImg);
            const dropImgPath = path.join(IMAGES_DIR, dropImg);
            const oldVidPath = path.join(VIDEOS_DIR, oldVid);
            const newVidPath = path.join(VIDEOS_DIR, newVid);

            await fs.promises.writeFile(keepImgPath, 'keep');
            await fs.promises.writeFile(dropImgPath, 'drop');
            await fs.promises.writeFile(oldVidPath, 'old-video');
            await fs.promises.writeFile(newVidPath, 'new-video');

            const origFindPost = postModel.findById;
            const origFindUser = UserModel.findById;
            const origExists = postModel.exists;

            postModel.exists = async () => null;
            UserModel.findById = async () => ({ _id: ownerId, firstname: 'Edit', lastname: 'User' });

            try {
                // 6. Remove 1 image individually from multi-image post
                let currentPostDoc = {
                    _id: postId,
                    userId: ownerId,
                    desc: 'Two photos',
                    image: '',
                    media: [
                        { type: 'image', filename: keepImg, order: 0 },
                        { type: 'image', filename: dropImg, order: 1 }
                    ],
                    updateOne: async (op) => {
                        currentPostDoc.desc = op.$set.desc ?? currentPostDoc.desc;
                        currentPostDoc.media = op.$set.media;
                        return { modifiedCount: 1 };
                    }
                };
                postModel.findById = async () => currentPostDoc;

                const rRemoveOne = createMockRes();
                await updatePost({
                    params: { id: postId },
                    userId: ownerId,
                    body: {
                        desc: 'One photo left',
                        media: [{ type: 'image', filename: keepImg, order: 0 }]
                    }
                }, rRemoveOne);
                assert.equal(rRemoveOne.statusCode, 200);
                assert.equal(rRemoveOne.data.media.length, 1);
                assert.equal(fs.existsSync(keepImgPath), true);
                assert.equal(fs.existsSync(dropImgPath), false);

                // 9 & 10. Failed edit (e.g., empty desc + empty media OR DB error) cleans ONLY newly uploaded files and keeps existing media intact
                currentPostDoc = {
                    _id: postId,
                    userId: ownerId,
                    desc: 'Old video post',
                    image: '',
                    media: [{ type: 'video', filename: oldVid, order: 0 }],
                    updateOne: async () => {
                        throw new Error('Simulated DB write failure');
                    }
                };
                postModel.findById = async () => currentPostDoc;

                const rFailedDb = createMockRes();
                await updatePost({
                    params: { id: postId },
                    userId: ownerId,
                    body: {
                        desc: 'Try replace',
                        media: [
                            {
                                type: 'video',
                                filename: newVid,
                                uploadToken: signUploadCleanupToken(newVid, ownerId, { mediaType: 'video' })
                            }
                        ]
                    }
                }, rFailedDb);
                assert.equal(rFailedDb.statusCode, 500);
                // Existing oldVid MUST NOT be deleted when DB update failed, whereas newly uploaded newVid IS cleaned up!
                assert.equal(fs.existsSync(oldVidPath), true);
                assert.equal(fs.existsSync(newVidPath), false);

                // 7. Successful video replacement & removal
                await fs.promises.writeFile(newVidPath, 'new-video-retry');
                currentPostDoc.updateOne = async (op) => {
                    currentPostDoc.media = op.$set.media;
                    return { modifiedCount: 1 };
                };

                const rReplaceVid = createMockRes();
                await updatePost({
                    params: { id: postId },
                    userId: ownerId,
                    body: {
                        desc: 'Replaced with WebM',
                        media: [
                            {
                                type: 'video',
                                filename: newVid,
                                mimeType: 'video/webm',
                                uploadToken: signUploadCleanupToken(newVid, ownerId, { mediaType: 'video' })
                            }
                        ]
                    }
                }, rReplaceVid);
                assert.equal(rReplaceVid.statusCode, 200);
                assert.equal(rReplaceVid.data.media[0].filename, newVid);
                assert.equal(fs.existsSync(oldVidPath), false);
                assert.equal(fs.existsSync(newVidPath), true);
            } finally {
                postModel.findById = origFindPost;
                UserModel.findById = origFindUser;
                postModel.exists = origExists;
                await fs.promises.rm(keepImgPath, { force: true });
                await fs.promises.rm(dropImgPath, { force: true });
                await fs.promises.rm(oldVidPath, { force: true });
                await fs.promises.rm(newVidPath, { force: true });
            }
        });
    });

    describe('Media Cleanup, Ownership & Legacy Compatibility Tests (1-8)', () => {
        test('1-5. Delete post removes all media; preserves shared & protected assets; handles missing files', async () => {
            const postId = makeObjectId('f24d');
            const ownerId = makeObjectId('a24d');

            const ownImg = 'nexora-1700000000030-aaaa1111bbbb2222.jpg';
            const sharedImg = 'nexora-1700000000031-cccc3333dddd4444.png';
            const ownVid = 'nexora-1700000000032-eeee5555ffff6666.mp4';
            const missingImg = 'nexora-1700000000033-9999888877776666.jpg';

            const ownImgPath = path.join(IMAGES_DIR, ownImg);
            const sharedImgPath = path.join(IMAGES_DIR, sharedImg);
            const ownVidPath = path.join(VIDEOS_DIR, ownVid);
            const tmpProtectedDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nexora-prot-'));
            const protectedFile = path.join(tmpProtectedDir, 'defaultProfile.png');

            await fs.promises.writeFile(ownImgPath, 'own-img');
            await fs.promises.writeFile(sharedImgPath, 'shared-img');
            await fs.promises.writeFile(ownVidPath, 'own-vid');
            await fs.promises.writeFile(protectedFile, 'protected-avatar');

            const origFindPost = postModel.findById;
            const origExists = postModel.exists;
            const origUserUpdateMany = UserModel.updateMany;

            postModel.findById = async () => ({
                _id: postId,
                userId: ownerId,
                image: '',
                media: [
                    { type: 'image', filename: ownImg },
                    { type: 'image', filename: sharedImg },
                    { type: 'video', filename: ownVid },
                    { type: 'image', filename: missingImg }
                ],
                deleteOne: async () => ({ deletedCount: 1 })
            });
            // sharedImg is still referenced by another post
            postModel.exists = async (q) => {
                const fn = q?.$or?.[0]?.image;
                return fn === sharedImg ? { _id: 'other-post' } : null;
            };
            UserModel.updateMany = async () => ({ modifiedCount: 0 });

            try {
                const delRes = createMockRes();
                await deletePost({ params: { id: postId }, userId: ownerId }, delRes);
                assert.equal(delRes.statusCode, 200);

                // Own image & video deleted; missing file did not throw; shared file preserved!
                assert.equal(fs.existsSync(ownImgPath), false);
                assert.equal(fs.existsSync(ownVidPath), false);
                assert.equal(fs.existsSync(sharedImgPath), true);

                // Protected/default assets can never be deleted
                const protRes = await safeDeletePostMediaFile('defaultProfile.png', tmpProtectedDir);
                assert.equal(protRes.deleted, false);
                assert.equal(fs.existsSync(protectedFile), true);
            } finally {
                postModel.findById = origFindPost;
                postModel.exists = origExists;
                UserModel.updateMany = origUserUpdateMany;
                await fs.promises.rm(ownImgPath, { force: true });
                await fs.promises.rm(sharedImgPath, { force: true });
                await fs.promises.rm(ownVidPath, { force: true });
                await fs.promises.rm(tmpProtectedDir, { recursive: true, force: true });
            }
        });

        test('6-8. Legacy posts stay readable/editable/deletable & unauthorized user cannot attach another user file', async () => {
            const postId = makeObjectId('f241');
            const ownerId = makeObjectId('a241');
            const attackerId = makeObjectId('b241');
            const victimToken = signUploadCleanupToken(
                'nexora-1700000000040-1212121212121212.jpg',
                ownerId,
                { mediaType: 'image', uploadPurpose: 'post_media' }
            );

            // 6. Legacy post readable via normalizePostMedia & getPost
            const legacyPost = {
                _id: postId,
                userId: ownerId,
                desc: 'Old 2024 post',
                image: 'legacy-photo.jpg',
                media: []
            };
            assert.deepEqual(normalizePostMedia(legacyPost), [
                { type: 'image', filename: 'legacy-photo.jpg', mimeType: '', size: 0, order: 0 }
            ]);

            const origFindPost = postModel.findById;
            const origFindUser = UserModel.findById;
            const origExists = postModel.exists;
            const origUpdateMany = UserModel.updateMany;

            postModel.findById = async () => ({
                ...legacyPost,
                updateOne: async () => ({ modifiedCount: 1 }),
                deleteOne: async () => ({ deletedCount: 1 })
            });
            UserModel.findById = async () => ({ _id: ownerId, firstname: 'Legacy', lastname: 'Owner', isPrivate: false });
            postModel.exists = async () => null;
            UserModel.updateMany = async () => ({ modifiedCount: 0 });

            try {
                // Readable via getPost
                const getRes = createMockRes();
                await getPost({ params: { id: postId }, userId: ownerId }, getRes);
                assert.equal(getRes.statusCode, 200);
                assert.equal(getRes.data.image, 'legacy-photo.jpg');

                // 7. Editable and deletable
                const editRes = createMockRes();
                await updatePost({ params: { id: postId }, userId: ownerId, body: { desc: 'Updated legacy caption' } }, editRes);
                assert.equal(editRes.statusCode, 200);

                const delRes = createMockRes();
                await deletePost({ params: { id: postId }, userId: ownerId }, delRes);
                assert.equal(delRes.statusCode, 200);

                // 8. Attacker cannot attach victim's uploaded file in createPost (403)
                const attackRes = createMockRes();
                await createPost({
                    userId: attackerId,
                    body: {
                        desc: 'Steal upload',
                        media: [
                            {
                                type: 'image',
                                filename: 'nexora-1700000000040-1212121212121212.jpg',
                                uploadToken: victimToken
                            }
                        ]
                    }
                }, attackRes);
                assert.equal(attackRes.statusCode, 403);
            } finally {
                postModel.findById = origFindPost;
                UserModel.findById = origFindUser;
                postModel.exists = origExists;
                UserModel.updateMany = origUpdateMany;
            }
        });
    });

    describe('Frontend Media Utilities & Upload API Contracts', () => {
        test('mediaUtils resolves image/video URLs, normalizes legacy & new media, and enforces selection rules', () => {
            assert.equal(resolveMediaUrl({ type: 'image', filename: 'a.jpg' }), 'http://localhost:5000/images/a.jpg');
            assert.equal(resolveMediaUrl({ type: 'video', filename: 'v.mp4' }), 'http://localhost:5000/videos/v.mp4');

            const legacyNormalized = getNormalizedPostMedia({ image: 'old.png', media: [] });
            assert.equal(legacyNormalized.length, 1);
            assert.equal(legacyNormalized[0].filename, 'old.png');

            // Mixed image + video rejected
            const mixCheck = validateSelectedMediaFiles([
                { name: 'a.jpg', type: 'image/jpeg', size: 1000 },
                { name: 'b.mp4', type: 'video/mp4', size: 2000 }
            ]);
            assert.equal(mixCheck.valid, false);
            assert.match(mixCheck.error, /Cannot select images and a video/i);

            // >10 images rejected
            const manyImgs = Array.from({ length: 11 }, (_, i) => ({
                name: `p${i}.jpg`,
                type: 'image/jpeg',
                size: 1000
            }));
            const maxImgCheck = validateSelectedMediaFiles(manyImgs);
            assert.equal(maxImgCheck.valid, false);
            assert.match(maxImgCheck.error, /maximum of 10 images/i);

            // Video >50MB rejected
            const hugeVidCheck = validateSelectedMediaFiles([
                { name: 'big.mp4', type: 'video/mp4', size: 51 * 1024 * 1024 }
            ]);
            assert.equal(hugeVidCheck.valid, false);
            assert.match(hugeVidCheck.error, /50 MB/i);

            // UploadRequest exports
            assert.equal(typeof UploadRequest.uploadImages, 'function');
            assert.equal(typeof UploadRequest.uploadVideo, 'function');
            assert.equal(typeof UploadRequest.cleanupUploadedMedia, 'function');
        });
    });
});
