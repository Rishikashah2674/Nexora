import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import postModel from '../Models/postModel.js';
import UserModel from '../Models/userModel.js';
import {
    timeline,
    like_dislike_Post,
    bookmarkPost,
    unbookmarkPost,
    getSavedPosts,
    deletePost,
    parseTimelineCursor,
    encodeTimelineCursor
} from '../Controllers/PostController.js';
import postReducer from '../../client/src/reducers/PostReducer.js';
import authReducer from '../../client/src/reducers/AuthReducer.js';
import * as PostRequest from '../../client/src/api/PostRequest.js';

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

function makeObjectId(hexSuffix) {
    return hexSuffix.padStart(24, '0');
}

describe('Module 2.3: Pagination, Likes Hardening & Bookmarks', () => {

    describe('Part 1: Feed Cursor Pagination (timeline)', () => {
        test('1. Fetches first batch with limit, hasMore=true, and valid nextCursor', async () => {
            const viewerId = makeObjectId('a1');
            const friendId = makeObjectId('b1');
            const baseMs = new Date('2026-12-01T12:00:00.000Z').getTime();

            const ownPosts = [
                { _id: makeObjectId('101'), userId: viewerId, desc: 'Post 5', likes: [], createdAt: new Date(baseMs - 1000) },
                { _id: makeObjectId('102'), userId: viewerId, desc: 'Post 3', likes: [], createdAt: new Date(baseMs - 3000) },
                { _id: makeObjectId('103'), userId: viewerId, desc: 'Post 1', likes: [], createdAt: new Date(baseMs - 5000) }
            ];
            const followingPosts = [
                { _id: makeObjectId('104'), userId: friendId, desc: 'Post 4', likes: [], createdAt: new Date(baseMs - 2000) },
                { _id: makeObjectId('105'), userId: friendId, desc: 'Post 2', likes: [], createdAt: new Date(baseMs - 4000) }
            ];

            const origPostFind = postModel.find;
            const origUserAgg = UserModel.aggregate;
            const origUserFind = UserModel.find;

            postModel.find = async () => ownPosts;
            UserModel.aggregate = async () => [{ followingUserPosts: followingPosts }];
            UserModel.find = async () => [
                { _id: viewerId, firstname: 'Viewer', lastname: 'One', username: 'viewer1' },
                { _id: friendId, firstname: 'Friend', lastname: 'Two', username: 'friend2', isPrivate: false }
            ];

            try {
                const req = {
                    params: { id: viewerId },
                    userId: viewerId,
                    query: { limit: '2' }
                };
                const res = createMockRes();
                await timeline(req, res);

                assert.equal(res.statusCode, 200);
                assert.equal(res.data.posts.length, 2);
                assert.deepEqual(res.data.posts.map((p) => p.desc), ['Post 5', 'Post 4']);
                assert.equal(res.data.pagination.limit, 2);
                assert.equal(res.data.pagination.count, 2);
                assert.equal(res.data.pagination.hasMore, true);
                assert.ok(parseTimelineCursor(res.data.pagination.nextCursor).valid);
                assert.equal(res.data.posts[0].author.username, 'viewer1');
                assert.equal(res.data.posts[1].author.username, 'friend2');
            } finally {
                postModel.find = origPostFind;
                UserModel.aggregate = origUserAgg;
                UserModel.find = origUserFind;
            }
        });

        test('2 & 3. Fetches subsequent pages with cursor in consistent descending order without duplicates', async () => {
            const viewerId = makeObjectId('a2');
            const sameTimestamp = new Date('2026-12-01T15:00:00.000Z');
            const olderTimestamp = new Date('2026-12-01T14:00:00.000Z');

            // Includes two posts with identical createdAt timestamps to verify deterministic (createdAt, _id) tie-breaking
            const ownPosts = [
                { _id: makeObjectId('20a'), userId: viewerId, desc: 'Tie Older ID', likes: [], createdAt: sameTimestamp },
                { _id: makeObjectId('20f'), userId: viewerId, desc: 'Tie Newer ID', likes: [], createdAt: sameTimestamp },
                { _id: makeObjectId('205'), userId: viewerId, desc: 'Oldest Post', likes: [], createdAt: olderTimestamp }
            ];

            const origPostFind = postModel.find;
            const origUserAgg = UserModel.aggregate;
            const origUserFind = UserModel.find;

            postModel.find = async () => ownPosts;
            UserModel.aggregate = async () => [{ followingUserPosts: [] }];
            UserModel.find = async () => [{ _id: viewerId, firstname: 'A', lastname: 'B', username: 'ab' }];

            try {
                const res1 = createMockRes();
                await timeline({ params: { id: viewerId }, userId: viewerId, query: { limit: '2' } }, res1);
                assert.equal(res1.statusCode, 200);
                assert.deepEqual(res1.data.posts.map((p) => p.desc), ['Tie Newer ID', 'Tie Older ID']);
                assert.equal(res1.data.pagination.hasMore, true);

                const res2 = createMockRes();
                await timeline(
                    { params: { id: viewerId }, userId: viewerId, query: { limit: '2', cursor: res1.data.pagination.nextCursor } },
                    res2
                );
                assert.equal(res2.statusCode, 200);
                assert.deepEqual(res2.data.posts.map((p) => p.desc), ['Oldest Post']);
                assert.equal(res2.data.pagination.hasMore, false);
                assert.equal(res2.data.pagination.nextCursor, null);

                const allReturnedIds = [...res1.data.posts, ...res2.data.posts].map((p) => p._id);
                assert.equal(new Set(allReturnedIds).size, 3);
            } finally {
                postModel.find = origPostFind;
                UserModel.aggregate = origUserAgg;
                UserModel.find = origUserFind;
            }
        });

        test('4. Rejects malformed cursor (400) and clamps invalid/excessive limit', async () => {
            const viewerId = makeObjectId('a3');
            const origPostFind = postModel.find;
            const origUserAgg = UserModel.aggregate;
            const origUserFind = UserModel.find;

            postModel.find = async () => [];
            UserModel.aggregate = async () => [{ followingUserPosts: [] }];
            UserModel.find = async () => [];

            try {
                const badCursorRes = createMockRes();
                await timeline({ params: { id: viewerId }, userId: viewerId, query: { cursor: 'not-a-valid-cursor' } }, badCursorRes);
                assert.equal(badCursorRes.statusCode, 400);
                assert.match(badCursorRes.data.message, /Invalid pagination cursor/i);

                const clampedLimitRes = createMockRes();
                await timeline({ params: { id: viewerId }, userId: viewerId, query: { limit: '999' } }, clampedLimitRes);
                assert.equal(clampedLimitRes.statusCode, 200);
                assert.equal(clampedLimitRes.data.pagination.limit, 25);

                const invalidLimitRes = createMockRes();
                await timeline({ params: { id: viewerId }, userId: viewerId, query: { limit: '-3' } }, invalidLimitRes);
                assert.equal(invalidLimitRes.statusCode, 200);
                assert.equal(invalidLimitRes.data.pagination.limit, 10);
            } finally {
                postModel.find = origPostFind;
                UserModel.aggregate = origUserAgg;
                UserModel.find = origUserFind;
            }
        });

        test('5. Prevents duplicate posts across batches even when a new post is inserted between page requests', async () => {
            const viewerId = makeObjectId('a4');
            const baseMs = new Date('2026-12-01T18:00:00.000Z').getTime();
            const store = [
                { _id: makeObjectId('303'), userId: viewerId, desc: 'P3', likes: [], createdAt: new Date(baseMs - 1000) },
                { _id: makeObjectId('302'), userId: viewerId, desc: 'P2', likes: [], createdAt: new Date(baseMs - 2000) },
                { _id: makeObjectId('301'), userId: viewerId, desc: 'P1', likes: [], createdAt: new Date(baseMs - 3000) }
            ];

            const origPostFind = postModel.find;
            const origUserAgg = UserModel.aggregate;
            const origUserFind = UserModel.find;

            postModel.find = async () => [...store];
            UserModel.aggregate = async () => [{ followingUserPosts: [] }];
            UserModel.find = async () => [{ _id: viewerId, firstname: 'User', lastname: 'Four', username: 'u4' }];

            try {
                // Page 1 returns P3, P2
                const res1 = createMockRes();
                await timeline({ params: { id: viewerId }, userId: viewerId, query: { limit: '2' } }, res1);
                assert.deepEqual(res1.data.posts.map((p) => p.desc), ['P3', 'P2']);

                // User creates a brand-new post (P4) while scrolling before loading page 2
                store.unshift({ _id: makeObjectId('304'), userId: viewerId, desc: 'P4', likes: [], createdAt: new Date(baseMs) });

                // Offset pagination would shift P2 back onto page 2; cursor pagination still returns strictly P1
                const res2 = createMockRes();
                await timeline({ params: { id: viewerId }, userId: viewerId, query: { limit: '2', cursor: res1.data.pagination.nextCursor } }, res2);
                assert.deepEqual(res2.data.posts.map((p) => p.desc), ['P1']);
            } finally {
                postModel.find = origPostFind;
                UserModel.aggregate = origUserAgg;
                UserModel.find = origUserFind;
            }
        });

        test('6 & 7. Excludes private/deactivated/banned authors and handles empty feed cleanly', async () => {
            const viewerId = makeObjectId('a5');
            const privateId = makeObjectId('b5');
            const bannedId = makeObjectId('c5');
            const publicId = makeObjectId('d5');

            const origPostFind = postModel.find;
            const origUserAgg = UserModel.aggregate;
            const origUserFind = UserModel.find;

            postModel.find = async () => [];
            UserModel.aggregate = async () => [{
                followingUserPosts: [
                    { _id: makeObjectId('401'), userId: privateId, desc: 'Private hidden', likes: [], createdAt: new Date('2026-12-01T10:00:00Z') },
                    { _id: makeObjectId('402'), userId: bannedId, desc: 'Banned hidden', likes: [], createdAt: new Date('2026-12-01T11:00:00Z') },
                    { _id: makeObjectId('403'), userId: publicId, desc: 'Public visible', likes: [], createdAt: new Date('2026-12-01T09:00:00Z') }
                ]
            }];
            UserModel.find = async () => [
                { _id: privateId, firstname: 'Priv', lastname: 'User', isPrivate: true, followers: [] },
                { _id: bannedId, firstname: 'Ban', lastname: 'User', isBanned: true, isPrivate: false },
                { _id: publicId, firstname: 'Pub', lastname: 'User', isPrivate: false }
            ];

            try {
                const res = createMockRes();
                await timeline({ params: { id: viewerId }, userId: viewerId, query: { limit: '10' } }, res);
                assert.equal(res.statusCode, 200);
                assert.equal(res.data.posts.length, 1);
                assert.equal(res.data.posts[0].desc, 'Public visible');
                assert.equal(res.data.pagination.hasMore, false);

                // Empty feed case
                UserModel.aggregate = async () => [{ followingUserPosts: [] }];
                const emptyRes = createMockRes();
                await timeline({ params: { id: viewerId }, userId: viewerId, query: { limit: '10' } }, emptyRes);
                assert.equal(emptyRes.statusCode, 200);
                assert.deepEqual(emptyRes.data, {
                    posts: [],
                    pagination: { limit: 10, count: 0, hasMore: false, nextCursor: null }
                });
            } finally {
                postModel.find = origPostFind;
                UserModel.aggregate = origUserAgg;
                UserModel.find = origUserFind;
            }
        });
    });

    describe('Part 2: Atomic Likes Hardening (like_dislike_Post)', () => {
        function createAtomicPostMock(postId, authorId, initialLikes = []) {
            const dbPost = { _id: postId, userId: authorId, likes: [...initialLikes] };
            const origFindById = postModel.findById;
            const origFindOneAndUpdate = postModel.findOneAndUpdate;
            const origFindUser = UserModel.findById;

            postModel.findById = async (id) => (id === postId ? { ...dbPost, likes: [...dbPost.likes] } : null);
            UserModel.findById = async (id) =>
                id === authorId ? { _id: authorId, isPrivate: false, isDeactivated: false, isBanned: false } : null;

            postModel.findOneAndUpdate = async (filter, update) => {
                if (filter._id !== postId) return null;
                if (filter.likes?.$ne && dbPost.likes.includes(filter.likes.$ne)) {
                    return null;
                }
                if (typeof filter.likes === 'string' && !dbPost.likes.includes(filter.likes)) {
                    return null;
                }
                if (update.$addToSet?.likes) {
                    const uid = update.$addToSet.likes;
                    if (!dbPost.likes.includes(uid)) {
                        dbPost.likes.push(uid);
                    }
                }
                if (update.$pull?.likes) {
                    const uid = update.$pull.likes;
                    dbPost.likes = dbPost.likes.filter((id) => id !== uid);
                }
                return { ...dbPost, likes: [...dbPost.likes] };
            };

            return {
                dbPost,
                restore() {
                    postModel.findById = origFindById;
                    postModel.findOneAndUpdate = origFindOneAndUpdate;
                    UserModel.findById = origFindUser;
                }
            };
        }

        test('1-5. Like, unlike, repeated explicit like/unlike no duplicates, and multiple users', async () => {
            const postId = makeObjectId('e1');
            const authorId = makeObjectId('f1');
            const userA = makeObjectId('aa1');
            const userB = makeObjectId('bb1');
            const mock = createAtomicPostMock(postId, authorId);

            try {
                // Toggle like by userA
                const r1 = createMockRes();
                await like_dislike_Post({ params: { id: postId }, userId: userA, body: {} }, r1);
                assert.equal(r1.statusCode, 200);
                assert.equal(r1.data.liked, true);
                assert.equal(r1.data.likesCount, 1);
                assert.deepEqual(r1.data.likes, [userA]);

                // Explicit repeated like should NOT create duplicates
                const r2 = createMockRes();
                await like_dislike_Post({ params: { id: postId }, userId: userA, body: { action: 'like' } }, r2);
                assert.equal(r2.statusCode, 200);
                assert.equal(r2.data.liked, true);
                assert.equal(r2.data.likesCount, 1);
                assert.deepEqual(r2.data.likes, [userA]);

                // Different user likes same post
                const r3 = createMockRes();
                await like_dislike_Post({ params: { id: postId }, userId: userB, body: {} }, r3);
                assert.equal(r3.statusCode, 200);
                assert.equal(r3.data.liked, true);
                assert.equal(r3.data.likesCount, 2);
                assert.deepEqual(r3.data.likes, [userA, userB]);

                // Toggle unlike by userA
                const r4 = createMockRes();
                await like_dislike_Post({ params: { id: postId }, userId: userA, body: {} }, r4);
                assert.equal(r4.statusCode, 200);
                assert.equal(r4.data.liked, false);
                assert.equal(r4.data.likesCount, 1);
                assert.deepEqual(r4.data.likes, [userB]);

                // Repeated explicit unlike never produces negative count or corrupt array
                const r5 = createMockRes();
                await like_dislike_Post({ params: { id: postId }, userId: userA, body: { action: 'unlike' } }, r5);
                assert.equal(r5.statusCode, 200);
                assert.equal(r5.data.liked, false);
                assert.equal(r5.data.likesCount, 1);
                assert.deepEqual(r5.data.likes, [userB]);
            } finally {
                mock.restore();
            }
        });

        test('6 & 7. Rejects unauthenticated request (401) and non-existent post (404)', async () => {
            const postId = makeObjectId('e2');
            const origFindById = postModel.findById;
            postModel.findById = async () => null;

            try {
                const unauthRes = createMockRes();
                await like_dislike_Post({ params: { id: postId }, body: {} }, unauthRes);
                assert.equal(unauthRes.statusCode, 401);

                const missingRes = createMockRes();
                await like_dislike_Post({ params: { id: postId }, userId: makeObjectId('u9'), body: {} }, missingRes);
                assert.equal(missingRes.statusCode, 404);
            } finally {
                postModel.findById = origFindById;
            }
        });

        test('8. Concurrent like requests from same user cannot create duplicate entries', async () => {
            const postId = makeObjectId('e3');
            const authorId = makeObjectId('f3');
            const userA = makeObjectId('aa3');
            const mock = createAtomicPostMock(postId, authorId);

            try {
                const responses = await Promise.all([
                    (() => {
                        const res = createMockRes();
                        return like_dislike_Post({ params: { id: postId }, userId: userA, body: { action: 'like' } }, res).then(() => res);
                    })(),
                    (() => {
                        const res = createMockRes();
                        return like_dislike_Post({ params: { id: postId }, userId: userA, body: { action: 'like' } }, res).then(() => res);
                    })(),
                    (() => {
                        const res = createMockRes();
                        return like_dislike_Post({ params: { id: postId }, userId: userA, body: { action: 'like' } }, res).then(() => res);
                    })()
                ]);

                for (const res of responses) {
                    assert.equal(res.statusCode, 200);
                    assert.equal(res.data.likesCount, 1);
                }
                assert.deepEqual(mock.dbPost.likes, [userA]);
            } finally {
                mock.restore();
            }
        });
    });

    describe('Part 3: Persistent Bookmarks / Saved Posts', () => {
        test('1-4 & 9-10. Bookmark, duplicate prevention, unbookmark, persistence & per-user isolation', async () => {
            const post1Id = makeObjectId('701');
            const post2Id = makeObjectId('702');
            const authorId = makeObjectId('800');
            const userA = makeObjectId('901');
            const userB = makeObjectId('902');

            const usersDb = new Map([
                [userA, { _id: userA, firstname: 'A', lastname: 'User', savedPosts: [], isDeactivated: false, isBanned: false }],
                [userB, { _id: userB, firstname: 'B', lastname: 'User', savedPosts: [], isDeactivated: false, isBanned: false }],
                [authorId, { _id: authorId, firstname: 'Author', lastname: 'One', username: 'author1', isPrivate: false }]
            ]);
            const postsDb = [
                { _id: post1Id, userId: authorId, desc: 'Saved One', likes: [], createdAt: new Date('2026-12-01T10:00:00Z') },
                { _id: post2Id, userId: authorId, desc: 'Saved Two', likes: [], createdAt: new Date('2026-12-01T11:00:00Z') }
            ];

            const origPostFindById = postModel.findById;
            const origPostFind = postModel.find;
            const origUserFindById = UserModel.findById;
            const origUserFindByIdAndUpdate = UserModel.findByIdAndUpdate;
            const origUserFind = UserModel.find;

            postModel.findById = async (id) => postsDb.find((p) => p._id === id) || null;
            postModel.find = async (query) => {
                const ids = query?._id?.$in || [];
                return postsDb.filter((p) => ids.includes(p._id));
            };
            UserModel.findById = async (id) => usersDb.get(id) || null;
            UserModel.find = async (query) => {
                const ids = query?._id?.$in || [];
                return ids.map((id) => usersDb.get(id)).filter(Boolean);
            };
            UserModel.findByIdAndUpdate = async (id, update) => {
                const doc = usersDb.get(id);
                if (!doc) return null;
                if (update.$addToSet?.savedPosts) {
                    const pid = update.$addToSet.savedPosts;
                    if (!doc.savedPosts.includes(pid)) doc.savedPosts.push(pid);
                }
                if (update.$pull?.savedPosts) {
                    const pid = update.$pull.savedPosts;
                    doc.savedPosts = doc.savedPosts.filter((x) => x !== pid);
                }
                return { ...doc, savedPosts: [...doc.savedPosts] };
            };

            try {
                // User A bookmarks post1 twice (duplicate prevented) and then post2
                const b1 = createMockRes();
                await bookmarkPost({ params: { id: post1Id }, userId: userA }, b1);
                assert.equal(b1.statusCode, 200);
                assert.equal(b1.data.saved, true);

                const b1Dup = createMockRes();
                await bookmarkPost({ params: { id: post1Id }, userId: userA }, b1Dup);
                assert.equal(b1Dup.statusCode, 200);
                assert.deepEqual(b1Dup.data.savedPosts, [post1Id]);

                const b2 = createMockRes();
                await bookmarkPost({ params: { id: post2Id }, userId: userA }, b2);
                assert.deepEqual(b2.data.savedPosts, [post1Id, post2Id]);

                // User A fetches saved posts -> most recently bookmarked first (post2 then post1), enriched with author
                const savedARes = createMockRes();
                await getSavedPosts({ userId: userA }, savedARes);
                assert.equal(savedARes.statusCode, 200);
                assert.deepEqual(savedARes.data.map((p) => p._id), [post2Id, post1Id]);
                assert.equal(savedARes.data[0].author.username, 'author1');

                // User B has empty saved list (strict user isolation)
                const savedBRes = createMockRes();
                await getSavedPosts({ userId: userB }, savedBRes);
                assert.equal(savedBRes.statusCode, 200);
                assert.deepEqual(savedBRes.data, []);

                // User A unbookmarks post1
                const unb1 = createMockRes();
                await unbookmarkPost({ params: { id: post1Id }, userId: userA }, unb1);
                assert.equal(unb1.statusCode, 200);
                assert.equal(unb1.data.saved, false);
                assert.deepEqual(unb1.data.savedPosts, [post2Id]);
            } finally {
                postModel.findById = origPostFindById;
                postModel.find = origPostFind;
                UserModel.findById = origUserFindById;
                UserModel.findByIdAndUpdate = origUserFindByIdAndUpdate;
                UserModel.find = origUserFind;
            }
        });

        test('5-8. Unauthenticated (401), missing post (404), deletePost cleans savedPosts, and private-post restriction enforced', async () => {
            const postId = makeObjectId('705');
            const privatePostId = makeObjectId('706');
            const privateAuthorId = makeObjectId('805');
            const ownerId = makeObjectId('806');
            const viewerId = makeObjectId('905');

            const usersDb = new Map([
                [viewerId, { _id: viewerId, savedPosts: [postId, privatePostId], isDeactivated: false, isBanned: false }],
                [privateAuthorId, { _id: privateAuthorId, firstname: 'Priv', lastname: 'Author', isPrivate: true, followers: [] }]
            ]);

            const origPostFindById = postModel.findById;
            const origPostFind = postModel.find;
            const origUserFindById = UserModel.findById;
            const origUserFind = UserModel.find;
            const origUserUpdateMany = UserModel.updateMany;

            postModel.findById = async (id) => {
                if (id === privatePostId) return { _id: privatePostId, userId: privateAuthorId, desc: 'Secret' };
                if (id === postId) {
                    return {
                        _id: postId,
                        userId: ownerId,
                        desc: 'Owner post',
                        deleteOne: async () => ({ deletedCount: 1 })
                    };
                }
                return null;
            };
            postModel.find = async (query) => {
                const ids = query?._id?.$in || [];
                const rows = [];
                if (ids.includes(privatePostId)) {
                    rows.push({ _id: privatePostId, userId: privateAuthorId, desc: 'Secret' });
                }
                return rows;
            };
            UserModel.findById = async (id) => usersDb.get(id) || null;
            UserModel.find = async (query) => {
                const ids = query?._id?.$in || [];
                return ids.map((id) => usersDb.get(id)).filter(Boolean);
            };
            let pulledId = null;
            UserModel.updateMany = async (_filter, update) => {
                pulledId = update?.$pull?.savedPosts || null;
                if (pulledId) {
                    for (const u of usersDb.values()) {
                        u.savedPosts = (u.savedPosts || []).filter((pid) => pid !== pulledId);
                    }
                }
                return { modifiedCount: 1 };
            };

            try {
                // 401 checks
                const unauthSave = createMockRes();
                await bookmarkPost({ params: { id: postId } }, unauthSave);
                assert.equal(unauthSave.statusCode, 401);

                const unauthSavedGet = createMockRes();
                await getSavedPosts({}, unauthSavedGet);
                assert.equal(unauthSavedGet.statusCode, 401);

                // 404 non-existent post
                const missingSave = createMockRes();
                await bookmarkPost({ params: { id: makeObjectId('799') }, userId: viewerId }, missingSave);
                assert.equal(missingSave.statusCode, 404);

                // Private post cannot be bookmarked by non-follower
                const privateSave = createMockRes();
                await bookmarkPost({ params: { id: privatePostId }, userId: viewerId }, privateSave);
                assert.equal(privateSave.statusCode, 403);

                // getSavedPosts filters out private posts even if previously saved before account became private
                const savedRes = createMockRes();
                await getSavedPosts({ userId: viewerId }, savedRes);
                assert.equal(savedRes.statusCode, 200);
                assert.deepEqual(savedRes.data, []);

                // deletePost pulls postId from all users' savedPosts
                const delRes = createMockRes();
                await deletePost({ params: { id: postId }, userId: ownerId }, delRes);
                assert.equal(delRes.statusCode, 200);
                assert.equal(pulledId, postId);
                assert.ok(!usersDb.get(viewerId).savedPosts.includes(postId));
            } finally {
                postModel.findById = origPostFindById;
                postModel.find = origPostFind;
                UserModel.findById = origUserFindById;
                UserModel.find = origUserFind;
                UserModel.updateMany = origUserUpdateMany;
            }
        });
    });

    describe('Frontend Redux & API Contract Integration (Module 2.3)', () => {
        test('PostReducer handles paginated append deduplication, atomic like optimistic/rollback/success, and savedPosts sync', () => {
            const p1 = { _id: 'p1', desc: 'First', likes: [] };
            const p2 = { _id: 'p2', desc: 'Second', likes: ['u1'] };

            let state = postReducer(undefined, {
                type: 'RETRIEVING_SUCCESS',
                data: {
                    posts: [p1],
                    pagination: { limit: 10, count: 1, hasMore: true, nextCursor: '2026-12-01T10:00:00.000Z__p1' }
                }
            });
            assert.equal(state.posts.length, 1);
            assert.equal(state.hasMore, true);

            // Append page 2 containing duplicate p1 plus new p2 -> deduplicated
            state = postReducer(state, {
                type: 'RETRIEVING_MORE_SUCCESS',
                data: {
                    posts: [p1, p2],
                    pagination: { limit: 10, count: 2, hasMore: false, nextCursor: null }
                }
            });
            assert.deepEqual(state.posts.map((p) => p._id), ['p1', 'p2']);
            assert.equal(state.hasMore, false);
            assert.equal(state.nextCursor, null);

            // Optimistic like + rollback
            state = postReducer(state, { type: 'LIKE_POST_OPTIMISTIC', data: { postId: 'p1', userId: 'u2', liked: true } });
            assert.deepEqual(state.posts[0].likes, ['u2']);

            state = postReducer(state, { type: 'LIKE_POST_ROLLBACK', data: { postId: 'p1', userId: 'u2', liked: false } });
            assert.deepEqual(state.posts[0].likes, []);

            // Authoritative like success + savedPosts removal on unbookmark
            state = postReducer(state, { type: 'SAVED_POSTS_SUCCESS', data: [p1, p2] });
            assert.equal(state.savedPosts.length, 2);

            state = postReducer(state, { type: 'BOOKMARK_SUCCESS', data: { postId: 'p1', saved: false } });
            assert.deepEqual(state.savedPosts.map((p) => p._id), ['p2']);
        });

        test('AuthReducer updates authData.user.savedPosts on bookmark optimistic/rollback/success', () => {
            const baseState = {
                authData: { user: { _id: 'u1', savedPosts: ['p1'] }, token: 'tok' },
                loading: false,
                error: false
            };

            let state = authReducer(baseState, {
                type: 'BOOKMARK_OPTIMISTIC',
                data: { postId: 'p2', saved: true }
            });
            assert.deepEqual(state.authData.user.savedPosts, ['p1', 'p2']);

            state = authReducer(state, {
                type: 'BOOKMARK_ROLLBACK',
                data: { postId: 'p2', saved: false }
            });
            assert.deepEqual(state.authData.user.savedPosts, ['p1']);

            state = authReducer(state, {
                type: 'BOOKMARK_SUCCESS',
                data: { postId: 'p3', saved: true, savedPosts: ['p1', 'p3'] }
            });
            assert.deepEqual(state.authData.user.savedPosts, ['p1', 'p3']);
        });

        test('PostRequest exports Module 2.3 bookmark and cursor helpers cleanly', () => {
            assert.equal(typeof PostRequest.getTimelinePosts, 'function');
            assert.equal(typeof PostRequest.likePost, 'function');
            assert.equal(typeof PostRequest.bookmarkPost, 'function');
            assert.equal(typeof PostRequest.unbookmarkPost, 'function');
            assert.equal(typeof PostRequest.getSavedPosts, 'function');
            assert.equal(encodeTimelineCursor({ _id: 'abc', createdAt: '2026-12-01T00:00:00.000Z' }), '2026-12-01T00:00:00.000Z__abc');
        });
    });
});
