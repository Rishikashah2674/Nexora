import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import CommentModel from '../Models/commentModel.js';
import postModel from '../Models/postModel.js';
import UserModel from '../Models/userModel.js';
import {
    createComment,
    createReply,
    getPostComments,
    updateComment
} from '../Controllers/CommentController.js';
import { getPost, like_dislike_Post } from '../Controllers/PostController.js';
import commentReducer from '../../client/src/reducers/CommentReducer.js';
import postReducer from '../../client/src/reducers/postReducer.js';
import { toggleLikePost } from '../../client/src/actions/PostAction.js';
import API from '../../client/src/api/ApiClient.js';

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

describe('Bug Fixes: Comment Author Attribution & Like Heart Immediate Feedback', () => {

    describe('Bug 1: Comment Author Identity (Zeel post + Mahi comment/reply)', () => {
        test('1-5. Mahi commenting/replying on Zeel post persists & displays Mahi as author across create, reply, refetch, and blocks Zeel from editing Mahi comment', async () => {
            const zeelId = makeObjectId('111a');
            const mahiId = makeObjectId('222b');
            const postId = makeObjectId('333c');
            const parentCommentId = makeObjectId('444d');
            const replyCommentId = makeObjectId('555e');

            const zeelDoc = {
                _id: zeelId,
                firstname: 'Zeel',
                lastname: 'Patel',
                username: 'zeel_p',
                profilePicture: 'zeel.png',
                isPrivate: false,
                isDeactivated: false,
                isBanned: false
            };
            const mahiDoc = {
                _id: mahiId,
                firstname: 'Mahi',
                lastname: 'Shah',
                username: 'mahi_s',
                profilePicture: 'mahi.png',
                isPrivate: false,
                isDeactivated: false,
                isBanned: false
            };

            const zeelPostDoc = {
                _id: postId,
                userId: zeelId,
                desc: 'Post authored by Zeel',
                likes: [],
                commentsCount: 0
            };

            const commentsDb = [];

            const origPostFindById = postModel.findById;
            const origPostFindByIdAndUpdate = postModel.findByIdAndUpdate;
            const origUserFindById = UserModel.findById;
            const origUserFind = UserModel.find;
            const origCommentSave = CommentModel.prototype.save;
            const origCommentFind = CommentModel.find;
            const origCommentFindById = CommentModel.findById;
            const origCommentCount = CommentModel.countDocuments;
            const origCommentAgg = CommentModel.aggregate;

            postModel.findById = async (id) => (id === postId ? zeelPostDoc : null);
            postModel.findByIdAndUpdate = async (_id, update) => {
                zeelPostDoc.commentsCount = update.$set.commentsCount;
                return zeelPostDoc;
            };
            UserModel.findById = async (id) => {
                if (id?.toString() === zeelId) return zeelDoc;
                if (id?.toString() === mahiId) return mahiDoc;
                return null;
            };
            UserModel.find = async (query) => {
                const ids = (query?._id?.$in || []).map(String);
                return [zeelDoc, mahiDoc].filter((u) => ids.includes(u._id));
            };
            CommentModel.prototype.save = async function () {
                if (!this.parentCommentId) {
                    this._id = parentCommentId;
                } else {
                    this._id = replyCommentId;
                }
                this.createdAt = new Date();
                commentsDb.push({
                    _id: this._id.toString(),
                    postId: this.postId,
                    userId: this.userId,
                    content: this.content,
                    parentCommentId: this.parentCommentId,
                    isEdited: false,
                    createdAt: this.createdAt
                });
                return this;
            };
            CommentModel.countDocuments = async () => commentsDb.length;
            CommentModel.aggregate = async () => [{ _id: postId, count: commentsDb.length }];
            CommentModel.find = async (filter) => {
                if (filter.parentCommentId === null) {
                    return commentsDb.filter((c) => c.postId === filter.postId && c.parentCommentId === null);
                }
                if (filter.parentCommentId?.$in) {
                    return commentsDb.filter((c) => filter.parentCommentId.$in.includes(c.parentCommentId));
                }
                return [];
            };
            CommentModel.findById = async (id) => commentsDb.find((c) => c._id === id) || null;

            try {
                // 1. Mahi creates comment on Zeel's post
                const createRes = createMockRes();
                await createComment(
                    {
                        params: { postId },
                        userId: mahiId,
                        // Even if a buggy or spoofed body passes Zeel's userId, backend enforces req.userId (Mahi)
                        body: { content: 'Amazing click, Zeel!', userId: zeelId }
                    },
                    createRes
                );
                assert.equal(createRes.statusCode, 201);
                assert.equal(createRes.data.comment.userId, mahiId);
                assert.equal(createRes.data.comment.author.firstname, 'Mahi');
                assert.equal(createRes.data.comment.author.username, 'mahi_s');

                // 2. Mahi replies on Zeel's post -> reply author must also be Mahi
                const replyRes = createMockRes();
                await createReply(
                    {
                        params: { postId, commentId: parentCommentId },
                        userId: mahiId,
                        body: { content: 'Following up as Mahi!' }
                    },
                    replyRes
                );
                assert.equal(replyRes.statusCode, 201);
                assert.equal(replyRes.data.reply.userId, mahiId);
                assert.equal(replyRes.data.reply.author.firstname, 'Mahi');
                assert.equal(replyRes.data.reply.author.username, 'mahi_s');

                // 3. Zeel's post author remains Zeel
                const postRes = createMockRes();
                await getPost({ params: { id: postId }, userId: mahiId }, postRes);
                assert.equal(postRes.statusCode, 200);
                assert.equal(postRes.data.author.firstname, 'Zeel');
                assert.equal(postRes.data.author.username, 'zeel_p');

                // 4. Zeel (another user, even post owner) cannot edit Mahi's comment
                const editAttemptRes = createMockRes();
                await updateComment(
                    { params: { commentId: parentCommentId }, userId: zeelId, body: { content: 'Tampered' } },
                    editAttemptRes
                );
                assert.equal(editAttemptRes.statusCode, 403);

                // 5. Refresh / re-fetch via GET /comment/:postId keeps Mahi as author for both comment & reply
                const fetchRes = createMockRes();
                await getPostComments({ params: { postId }, userId: mahiId, query: {} }, fetchRes);
                assert.equal(fetchRes.statusCode, 200);
                assert.equal(fetchRes.data.comments[0].author.firstname, 'Mahi');
                assert.equal(fetchRes.data.comments[0].replies[0].author.firstname, 'Mahi');

                // Redux clears cached comments/posts cleanly on account switch (LOG_OUT / AUTH_SUCCESS)
                const populatedComments = commentReducer(undefined, {
                    type: 'COMMENT_CREATE_SUCCESS',
                    postId,
                    data: { comment: createRes.data.comment, commentsCount: 1 }
                });
                assert.equal(populatedComments.byPostId[postId].comments.length, 1);
                const clearedComments = commentReducer(populatedComments, { type: 'AUTH_SUCCESS' });
                assert.deepEqual(clearedComments.byPostId, {});
            } finally {
                postModel.findById = origPostFindById;
                postModel.findByIdAndUpdate = origPostFindByIdAndUpdate;
                UserModel.findById = origUserFindById;
                UserModel.find = origUserFind;
                CommentModel.prototype.save = origCommentSave;
                CommentModel.find = origCommentFind;
                CommentModel.findById = origCommentFindById;
                CommentModel.countDocuments = origCommentCount;
                CommentModel.aggregate = origCommentAgg;
            }
        });
    });

    describe('Bug 2: Like Heart Immediate Optimistic Update, Reconciliation & Rollback', () => {
        test('1-7. Immediately toggles liked state across posts/savedPosts/currentPost, updates count, reconciles server response, and rolls back on failure', async () => {
            const mahiId = makeObjectId('222b');
            const postId = makeObjectId('777a');

            // 1. Initial unliked post -> liked is false
            let state = {
                posts: [{ _id: postId, likes: [], desc: 'Hello' }],
                savedPosts: [{ _id: postId, likes: [], desc: 'Hello' }],
                currentPost: { _id: postId, likes: [], desc: 'Hello' }
            };
            const isLikedIn = (post) =>
                Boolean(post && Array.isArray(post.likes) && post.likes.map(String).includes(mahiId));

            assert.equal(isLikedIn(state.posts[0]), false);

            // Helper store simulator
            const dispatch = (action) => {
                state = postReducer(state, action);
            };

            const origPut = API.put;

            try {
                // 2, 4, 7. Click like -> LIKE_POST_OPTIMISTIC fires synchronously BEFORE API resolves
                let resolveApiCall;
                API.put = () =>
                    new Promise((resolve) => {
                        resolveApiCall = resolve;
                    });

                const likePromise = toggleLikePost(postId, mahiId, false)(dispatch);

                // Immediately liked across Home (posts), Saved Posts (savedPosts), and Post Detail (currentPost)
                assert.equal(isLikedIn(state.posts[0]), true);
                assert.equal(isLikedIn(state.savedPosts[0]), true);
                assert.equal(isLikedIn(state.currentPost), true);
                assert.equal(state.posts[0].likes.length, 1);

                resolveApiCall({ data: { liked: true, likes: [mahiId], likesCount: 1 } });
                await likePromise;
                assert.equal(isLikedIn(state.posts[0]), true);
                assert.equal(state.posts[0].likes.length, 1);

                // 3. Click unlike -> immediately reverts to unliked before API resolves
                API.put = () => Promise.resolve({ data: { liked: false, likes: [], likesCount: 0 } });
                const unlikePromise = toggleLikePost(postId, mahiId, true)(dispatch);
                assert.equal(isLikedIn(state.posts[0]), false);
                assert.equal(isLikedIn(state.savedPosts[0]), false);
                assert.equal(isLikedIn(state.currentPost), false);
                assert.equal(state.posts[0].likes.length, 0);
                await unlikePromise;

                // 5. API failure rolls back heart state and count
                API.put = () => Promise.reject(new Error('Network offline'));
                await assert.rejects(async () => {
                    await toggleLikePost(postId, mahiId, false)(dispatch);
                });
                assert.equal(isLikedIn(state.posts[0]), false);
                assert.equal(state.posts[0].likes.length, 0);

                // 6. Backend persistence after refresh: like_dislike_Post persists $addToSet likes array
                const dbPost = { _id: postId, userId: makeObjectId('111a'), likes: [] };
                const origFindById = postModel.findById;
                const origFindOneAndUpdate = postModel.findOneAndUpdate;
                const origUserFindById = UserModel.findById;

                postModel.findById = async () => ({ ...dbPost, likes: [...dbPost.likes] });
                UserModel.findById = async () => ({
                    _id: dbPost.userId,
                    isPrivate: false,
                    isDeactivated: false,
                    isBanned: false
                });
                postModel.findOneAndUpdate = async (_f, upd) => {
                    if (upd.$addToSet?.likes && !dbPost.likes.includes(upd.$addToSet.likes)) {
                        dbPost.likes.push(upd.$addToSet.likes);
                    }
                    return { ...dbPost, likes: [...dbPost.likes] };
                };

                try {
                    const res = createMockRes();
                    await like_dislike_Post({ params: { id: postId }, userId: mahiId, body: { action: 'like' } }, res);
                    assert.equal(res.statusCode, 200);
                    assert.equal(res.data.liked, true);
                    assert.deepEqual(res.data.likes, [mahiId]);
                } finally {
                    postModel.findById = origFindById;
                    postModel.findOneAndUpdate = origFindOneAndUpdate;
                    UserModel.findById = origUserFindById;
                }
            } finally {
                API.put = origPut;
            }
        });
    });
});
