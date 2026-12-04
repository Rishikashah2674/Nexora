import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

import StoryModel, { STORY_TTL_MS } from '../Models/storyModel.js';
import postModel from '../Models/postModel.js';
import UserModel from '../Models/userModel.js';
import NotificationModel from '../Models/notificationModel.js';
import { signUploadCleanupToken, validateUploadFileType } from '../Routes/UploadRoute.js';
import {
    isStoryExpired,
    safeDeleteStoryMediaFile,
    cleanupExpiredStories,
    createStory,
    getActiveStories,
    getStoryById,
    recordStoryView,
    getStoryViewers,
    toggleStoryLike,
    deleteStory
} from '../Controllers/StoryController.js';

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
    const hex = String(suffix).replace(/[^a-f0-9]/gi, 'a').slice(-24);
    return hex.padStart(24, '0');
}

describe('Nexora Story Management & Security Suite', () => {
    const mahiId = makeObjectId('1001');
    const zeelId = makeObjectId('2002');
    const strangerId = makeObjectId('3003');

    test('createStory persists strictly in StoryModel (never PostModel or post notifications) with 24h expiry', async () => {
        const origStorySave = StoryModel.prototype.save;
        const origPostSave = postModel.prototype.save;
        const origNotifSave = NotificationModel.prototype.save;
        const origNotifFindOneAndUpdate = NotificationModel.findOneAndUpdate;
        const origUserFind = UserModel.find;

        const savedStories = [];
        let postSaveCalls = 0;
        let notifCalls = 0;

        StoryModel.prototype.save = async function () {
            if (!this._id) this._id = makeObjectId('5001');
            this.createdAt = this.createdAt || new Date();
            savedStories.push(this);
            return this;
        };
        postModel.prototype.save = async function () {
            postSaveCalls += 1;
            return this;
        };
        NotificationModel.prototype.save = async function () {
            notifCalls += 1;
            return this;
        };
        NotificationModel.findOneAndUpdate = async () => {
            notifCalls += 1;
            return null;
        };
        UserModel.find = async () => [
            { _id: mahiId, firstname: 'Mahi', lastname: 'Shah', username: 'mahi_s' }
        ];

        try {
            const filename = 'nexora-1700000000111-abcdef1234567890.png';
            const uploadToken = signUploadCleanupToken(filename, mahiId, {
                mediaType: 'image',
                uploadPurpose: 'story_media'
            });

            const req = {
                userId: mahiId,
                body: {
                    userId: zeelId, // spoofed body userId must be ignored
                    mediaType: 'image',
                    filename,
                    uploadToken,
                    mimeType: 'image/png',
                    size: 12345,
                    caption: 'Behind the scenes!'
                }
            };
            const res = createMockRes();
            await createStory(req, res);

            assert.equal(res.statusCode, 201);
            assert.equal(savedStories.length, 1);
            assert.equal(postSaveCalls, 0);
            assert.equal(notifCalls, 0);
            assert.equal(res.data.story.userId, mahiId);
            assert.equal(res.data.story.mediaType, 'image');
            assert.equal(res.data.story.filename, filename);
            assert.equal(res.data.story.caption, 'Behind the scenes!');

            const createdMs = new Date(res.data.story.createdAt).getTime();
            const expiresMs = new Date(res.data.story.expiresAt).getTime();
            assert.ok(expiresMs - createdMs >= STORY_TTL_MS - 2000);
            assert.ok(expiresMs - createdMs <= STORY_TTL_MS + 2000);
        } finally {
            StoryModel.prototype.save = origStorySave;
            postModel.prototype.save = origPostSave;
            NotificationModel.prototype.save = origNotifSave;
            NotificationModel.findOneAndUpdate = origNotifFindOneAndUpdate;
            UserModel.find = origUserFind;
        }
    });

    test('createStory rejects wrong uploadPurpose, wrong user token, invalid file types, and spoofed files', async () => {
        const typeCheckBad = validateUploadFileType(
            { originalname: 'malware.exe', mimetype: 'application/octet-stream' },
            'image'
        );
        assert.equal(typeCheckBad.valid, false);

        const mismatchVideoCheck = validateUploadFileType(
            { originalname: 'fake.mp4', mimetype: 'image/png' },
            'video'
        );
        assert.equal(mismatchVideoCheck.valid, false);

        const filename = 'nexora-1700000000222-1234567890abcdef.webp';
        // Using post_media token for story must be rejected
        const wrongPurposeToken = signUploadCleanupToken(filename, mahiId, {
            mediaType: 'image',
            uploadPurpose: 'post_media'
        });
        const reqWrongPurpose = {
            userId: mahiId,
            body: {
                mediaType: 'image',
                filename,
                uploadToken: wrongPurposeToken
            }
        };
        const resWrongPurpose = createMockRes();
        await createStory(reqWrongPurpose, resWrongPurpose);
        assert.equal(resWrongPurpose.statusCode, 403);

        // Using another user's story_media token must be rejected
        const otherUserToken = signUploadCleanupToken(filename, zeelId, {
            mediaType: 'image',
            uploadPurpose: 'story_media'
        });
        const reqOtherToken = {
            userId: mahiId,
            body: {
                mediaType: 'image',
                filename,
                uploadToken: otherUserToken
            }
        };
        const resOtherToken = createMockRes();
        await createStory(reqOtherToken, resOtherToken);
        assert.equal(resOtherToken.statusCode, 403);
    });

    test('24-hour expiration excludes expired stories, cleans DB & orphaned files, and preserves post-referenced files', async () => {
        const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nexora-story-exp-'));
        const expiredOnlyFile = 'nexora-1700000000333-aaaa1111bbbb2222.png';
        const sharedWithPostFile = 'nexora-1700000000444-cccc3333dddd4444.png';
        await fs.promises.writeFile(path.join(tmpDir, expiredOnlyFile), 'expired-story-bytes');
        await fs.promises.writeFile(path.join(tmpDir, sharedWithPostFile), 'shared-post-bytes');

        const origStoryFind = StoryModel.find;
        const origStoryDeleteMany = StoryModel.deleteMany;
        const origStoryExists = StoryModel.exists;
        const origPostExists = postModel.exists;
        const origNotifDeleteMany = NotificationModel.deleteMany;

        const now = new Date('2026-12-05T12:00:00.000Z');
        const activeStory = {
            _id: makeObjectId('6001'),
            userId: mahiId,
            mediaType: 'image',
            filename: 'nexora-1700000000555-eeee5555ffff6666.png',
            createdAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
            expiresAt: new Date(now.getTime() + 22 * 60 * 60 * 1000)
        };
        const expiredStoryA = {
            _id: makeObjectId('6002'),
            userId: mahiId,
            mediaType: 'image',
            filename: expiredOnlyFile,
            createdAt: new Date(now.getTime() - 25 * 60 * 60 * 1000),
            expiresAt: new Date(now.getTime() - 1 * 60 * 60 * 1000)
        };
        const expiredStoryB = {
            _id: makeObjectId('6003'),
            userId: zeelId,
            mediaType: 'image',
            filename: sharedWithPostFile,
            createdAt: new Date(now.getTime() - 26 * 60 * 60 * 1000),
            expiresAt: new Date(now.getTime() - 2 * 60 * 60 * 1000)
        };

        assert.equal(isStoryExpired(activeStory, now), false);
        assert.equal(isStoryExpired(expiredStoryA, now), true);

        let store = [activeStory, expiredStoryA, expiredStoryB];
        StoryModel.find = async (filter = {}) => {
            if (filter?.expiresAt?.$lte) {
                return store.filter((s) => s.expiresAt <= filter.expiresAt.$lte);
            }
            if (filter?.expiresAt?.$gt) {
                return store.filter((s) => s.expiresAt > filter.expiresAt.$gt);
            }
            return store;
        };
        StoryModel.deleteMany = async (filter = {}) => {
            const ids = (filter?._id?.$in || []).map(String);
            const before = store.length;
            store = store.filter((s) => !ids.includes(String(s._id)));
            return { deletedCount: before - store.length };
        };
        StoryModel.exists = async (filter = {}) => {
            return store.some(
                (s) =>
                    s.filename === filter.filename &&
                    (!filter._id?.$ne || String(s._id) !== String(filter._id.$ne))
            );
        };
        postModel.exists = async (filter = {}) => {
            const conds = filter?.$or || [];
            const fn = conds[0]?.image || conds[1]?.['media.filename'];
            return fn === sharedWithPostFile ? { _id: 'post_shared' } : null;
        };
        NotificationModel.deleteMany = async () => ({ deletedCount: 0 });

        try {
            const cleanupRes = await cleanupExpiredStories(now, { baseDir: tmpDir });
            assert.equal(cleanupRes.cleanedCount, 2);
            assert.equal(store.length, 1);
            assert.equal(store[0]._id, activeStory._id);

            // Expired-only file was deleted from disk, but shared-with-post file stayed intact
            assert.equal(fs.existsSync(path.join(tmpDir, expiredOnlyFile)), false);
            assert.equal(fs.existsSync(path.join(tmpDir, sharedWithPostFile)), true);

            // Direct safeDeleteStoryMediaFile check on protected asset
            const protectedRes = await safeDeleteStoryMediaFile({
                filename: 'defaultProfile.png',
                baseDir: tmpDir
            });
            assert.equal(protectedRes.deleted, false);
        } finally {
            StoryModel.find = origStoryFind;
            StoryModel.deleteMany = origStoryDeleteMany;
            StoryModel.exists = origStoryExists;
            postModel.exists = origPostExists;
            NotificationModel.deleteMany = origNotifDeleteMany;
            await fs.promises.rm(tmpDir, { recursive: true, force: true });
        }
    });

    test('privacy, viewer permissions, likes, notifications, and owner-only deletion work securely', async () => {
        const origStoryFind = StoryModel.find;
        const origStoryFindById = StoryModel.findById;
        const origStoryUpdateOne = StoryModel.updateOne;
        const origStoryFindByIdAndUpdate = StoryModel.findByIdAndUpdate;
        const origStoryDeleteOne = StoryModel.deleteOne;
        const origStoryDeleteMany = StoryModel.deleteMany;
        const origUserFind = UserModel.find;
        const origNotifFindOne = NotificationModel.findOne;
        const origNotifFindOneAndUpdate = NotificationModel.findOneAndUpdate;
        const origNotifDeleteMany = NotificationModel.deleteMany;

        const now = new Date();
        const zeelStoryId = makeObjectId('7001');
        const mahiPrivateStoryId = makeObjectId('7002');

        let stories = [
            {
                _id: zeelStoryId,
                userId: zeelId,
                mediaType: 'image',
                filename: 'nexora-1700000000777-1111222233334444.jpg',
                caption: 'Public video shoot',
                createdAt: new Date(now.getTime() - 3600 * 1000),
                expiresAt: new Date(now.getTime() + 23 * 3600 * 1000),
                likes: [],
                viewers: []
            },
            {
                _id: mahiPrivateStoryId,
                userId: mahiId,
                mediaType: 'video',
                filename: 'nexora-1700000000888-5555666677778888.mp4',
                caption: 'Followers-only clip',
                createdAt: new Date(now.getTime() - 1800 * 1000),
                expiresAt: new Date(now.getTime() + 23.5 * 3600 * 1000),
                likes: [],
                viewers: []
            }
        ];

        const users = {
            [mahiId]: {
                _id: mahiId,
                firstname: 'Mahi',
                lastname: 'Shah',
                username: 'mahi_s',
                isPrivate: true,
                followers: [zeelId] // Zeel follows Mahi; Stranger does NOT
            },
            [zeelId]: {
                _id: zeelId,
                firstname: 'Zeel',
                lastname: 'Patel',
                username: 'zeel_p',
                isPrivate: false,
                followers: []
            },
            [strangerId]: {
                _id: strangerId,
                firstname: 'Rohan',
                lastname: 'Mehta',
                username: 'rohan_m',
                isPrivate: false,
                followers: []
            }
        };

        const notifs = [];

        StoryModel.find = async (filter = {}) => {
            if (filter?.expiresAt?.$lte) {
                return stories.filter((s) => s.expiresAt <= filter.expiresAt.$lte);
            }
            if (filter?.expiresAt?.$gt) {
                return stories.filter((s) => s.expiresAt > filter.expiresAt.$gt);
            }
            return stories;
        };
        StoryModel.findById = async (id) =>
            stories.find((s) => String(s._id) === String(id)) || null;
        StoryModel.updateOne = async (filter, update) => {
            const target = stories.find((s) => String(s._id) === String(filter._id));
            if (target && update?.$push?.viewers) {
                const already = target.viewers.some(
                    (v) => String(v.userId) === String(update.$push.viewers.userId)
                );
                if (!already) target.viewers.push(update.$push.viewers);
            }
            return { modifiedCount: 1 };
        };
        StoryModel.findByIdAndUpdate = async (id, update) => {
            const target = stories.find((s) => String(s._id) === String(id));
            if (!target) return null;
            if (update?.$addToSet?.likes) {
                if (!target.likes.includes(update.$addToSet.likes)) {
                    target.likes.push(update.$addToSet.likes);
                }
            }
            if (update?.$pull?.likes) {
                target.likes = target.likes.filter((u) => u !== update.$pull.likes);
            }
            return target;
        };
        StoryModel.deleteOne = async (filter) => {
            const before = stories.length;
            stories = stories.filter((s) => String(s._id) !== String(filter._id));
            return { deletedCount: before - stories.length };
        };
        StoryModel.deleteMany = async () => ({ deletedCount: 0 });

        UserModel.find = async (filter = {}) => {
            const ids = (filter?._id?.$in || []).map(String);
            return ids.map((id) => users[id]).filter(Boolean);
        };

        NotificationModel.findOne = async (filter) =>
            notifs.find(
                (n) =>
                    n.recipientId === filter.recipientId &&
                    n.senderId === filter.senderId &&
                    n.type === filter.type &&
                    n.storyId === filter.storyId
            ) || null;
        NotificationModel.findOneAndUpdate = async (_filter, update) => {
            const doc = { _id: makeObjectId('9001'), ...(update.$setOnInsert || {}) };
            notifs.push(doc);
            return doc;
        };
        NotificationModel.deleteMany = async (filter) => {
            const before = notifs.length;
            for (let i = notifs.length - 1; i >= 0; i--) {
                const n = notifs[i];
                if (
                    (!filter.storyId || n.storyId === filter.storyId) &&
                    (!filter.type || n.type === filter.type)
                ) {
                    notifs.splice(i, 1);
                }
            }
            return { deletedCount: before - notifs.length };
        };

        try {
            // 1. Stranger cannot view Mahi's private story via feed or direct GET
            const strangerFeedRes = createMockRes();
            await getActiveStories({ userId: strangerId }, strangerFeedRes);
            assert.equal(strangerFeedRes.statusCode, 200);
            assert.equal(strangerFeedRes.data.stories.length, 1);
            assert.equal(strangerFeedRes.data.stories[0]._id, zeelStoryId);
            // Non-owner must NOT receive viewer metadata
            assert.equal(strangerFeedRes.data.stories[0].viewers, undefined);
            assert.equal(strangerFeedRes.data.stories[0].viewersCount, undefined);

            const strangerPrivateGet = createMockRes();
            await getStoryById({ userId: strangerId, params: { id: mahiPrivateStoryId } }, strangerPrivateGet);
            assert.equal(strangerPrivateGet.statusCode, 403);

            // 2. Approved follower Zeel CAN view and like Mahi's private story
            const zeelViewRes = createMockRes();
            await recordStoryView({ userId: zeelId, params: { id: mahiPrivateStoryId } }, zeelViewRes);
            assert.equal(zeelViewRes.statusCode, 200);

            const zeelLikeRes = createMockRes();
            await toggleStoryLike({ userId: zeelId, params: { id: mahiPrivateStoryId } }, zeelLikeRes);
            assert.equal(zeelLikeRes.statusCode, 200);
            assert.equal(zeelLikeRes.data.liked, true);
            assert.equal(notifs.length, 1);
            assert.equal(notifs[0].type, 'story_like');
            assert.equal(notifs[0].storyId, mahiPrivateStoryId);
            assert.equal(notifs[0].postId, null);

            // 3. Only owner (Mahi) can access viewer list; non-owner Zeel gets 403
            const zeelInspectViewers = createMockRes();
            await getStoryViewers({ userId: zeelId, params: { id: mahiPrivateStoryId } }, zeelInspectViewers);
            assert.equal(zeelInspectViewers.statusCode, 403);

            const mahiInspectViewers = createMockRes();
            await getStoryViewers({ userId: mahiId, params: { id: mahiPrivateStoryId } }, mahiInspectViewers);
            assert.equal(mahiInspectViewers.statusCode, 200);
            assert.equal(mahiInspectViewers.data.viewersCount, 1);
            assert.equal(mahiInspectViewers.data.viewers[0].user.username, 'zeel_p');

            // 4. Non-owner cannot delete Mahi's story; owner Mahi can delete cleanly
            const zeelDeleteRes = createMockRes();
            await deleteStory({ userId: zeelId, params: { id: mahiPrivateStoryId } }, zeelDeleteRes);
            assert.equal(zeelDeleteRes.statusCode, 403);

            const mahiDeleteRes = createMockRes();
            await deleteStory({ userId: mahiId, params: { id: mahiPrivateStoryId } }, mahiDeleteRes);
            assert.equal(mahiDeleteRes.statusCode, 200);
            assert.equal(notifs.length, 0);

            // Deleted story is no longer retrievable
            const afterDeleteGet = createMockRes();
            await getStoryById({ userId: zeelId, params: { id: mahiPrivateStoryId } }, afterDeleteGet);
            assert.equal(afterDeleteGet.statusCode, 404);
        } finally {
            StoryModel.find = origStoryFind;
            StoryModel.findById = origStoryFindById;
            StoryModel.updateOne = origStoryUpdateOne;
            StoryModel.findByIdAndUpdate = origStoryFindByIdAndUpdate;
            StoryModel.deleteOne = origStoryDeleteOne;
            StoryModel.deleteMany = origStoryDeleteMany;
            UserModel.find = origUserFind;
            NotificationModel.findOne = origNotifFindOne;
            NotificationModel.findOneAndUpdate = origNotifFindOneAndUpdate;
            NotificationModel.deleteMany = origNotifDeleteMany;
        }
    });
});
