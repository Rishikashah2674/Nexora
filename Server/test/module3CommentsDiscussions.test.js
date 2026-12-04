import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import CommentModel, { MAX_COMMENT_LENGTH } from '../Models/commentModel.js';
import postModel from '../Models/postModel.js';
import UserModel from '../Models/userModel.js';
import {
    getPostComments,
    createComment,
    createReply,
    updateComment,
    deleteComment
} from '../Controllers/CommentController.js';
import { deletePost, buildPublicAuthorSummary, enrichPostsWithAuthors } from '../Controllers/PostController.js';
import commentReducer from '../../client/src/reducers/CommentReducer.js';
import postReducer from '../../client/src/reducers/PostReducer.js';
import * as CommentRequest from '../../client/src/api/CommentRequest.js';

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

describe('Module 3: Comments & Discussions', () => {

    describe('1. Database Model & Validation Tests (1-6)', () => {
        test('1-6. Validates required fields, trims content, enforces 1000-char max, preserves timestamps, and handles missing users', () => {
            assert.equal(CommentModel.schema.options.timestamps, true);

            // Valid comment
            const validDoc = new CommentModel({
                postId: makeObjectId('a301'),
                userId: makeObjectId('b301'),
                content: '   Great photo and writeup!   '
            });
            const validErr = validDoc.validateSync();
            assert.equal(validErr, undefined);
            assert.equal(validDoc.content, 'Great photo and writeup!');
            assert.equal(validDoc.parentCommentId, null);
            assert.equal(validDoc.isEdited, false);

            // Empty / whitespace-only comment rejected
            const emptyDoc = new CommentModel({
                postId: makeObjectId('a301'),
                userId: makeObjectId('b301'),
                content: '    '
            });
            const emptyErr = emptyDoc.validateSync();
            assert.ok(emptyErr?.errors?.content);

            // Exceeding 1000-character limit rejected
            const tooLongDoc = new CommentModel({
                postId: makeObjectId('a301'),
                userId: makeObjectId('b301'),
                content: 'x'.repeat(MAX_COMMENT_LENGTH + 1)
            });
            const longErr = tooLongDoc.validateSync();
            assert.ok(longErr?.errors?.content);

            // Invalid user reference handled gracefully without exposing PII
            const missingUserSummary = buildPublicAuthorSummary(null, 'deleted_user_99');
            assert.equal(missingUserSummary.firstname, 'Unavailable');
            assert.equal(missingUserSummary.isUnavailable, true);
            assert.equal(missingUserSummary.password, undefined);
        });
    });

    describe('2. Comment Creation Tests (1-7)', () => {
        test('1-3. Authenticated user can comment using req.userId (ignores body.userId); unauthenticated rejected', async () => {
            const postId = makeObjectId('c301');
            const realUserId = makeObjectId('d301');
            const spoofedUserId = makeObjectId('e301');
            const postAuthorId = makeObjectId('f301');

            const origCommentSave = CommentModel.prototype.save;
            const origCountDocs = CommentModel.countDocuments;
            const origFindPost = postModel.findById;
            const origFindPostAndUpdate = postModel.findByIdAndUpdate;
            const origFindUser = UserModel.findById;
            const origUserFind = UserModel.find;

            let savedRecord = null;
            CommentModel.prototype.save = async function () {
                savedRecord = this;
                return this;
            };
            CommentModel.countDocuments = async () => 1;
            postModel.findById = async (id) => (id === postId ? { _id: postId, userId: postAuthorId } : null);
            postModel.findByIdAndUpdate = async () => ({ _id: postId, commentsCount: 1 });
            UserModel.findById = async (id) => ({
                _id: id,
                firstname: 'Rishika',
                lastname: 'Shah',
                username: 'rishika',
                isPrivate: false,
                isDeactivated: false,
                isBanned: false
            });
            UserModel.find = async () => [{
                _id: realUserId,
                firstname: 'Rishika',
                lastname: 'Shah',
                username: 'rishika',
                profilePicture: 'avatar.png',
                email: 'secret@nexora.com',
                password: 'HASH'
            }];

            try {
                // Unauthenticated request fails with 401
                const unauthRes = createMockRes();
                await createComment({ params: { postId }, body: { content: 'Hi' } }, unauthRes);
                assert.equal(unauthRes.statusCode, 401);

                // Authenticated request uses req.userId even if body.userId is spoofed
                const res = createMockRes();
                await createComment({
                    params: { postId },
                    userId: realUserId,
                    body: { content: '  Authentic comment! ', userId: spoofedUserId }
                }, res);
                assert.equal(res.statusCode, 201);
                assert.equal(savedRecord.userId, realUserId);
                assert.equal(savedRecord.content, 'Authentic comment!');
                assert.equal(res.data.commentsCount, 1);
                assert.equal(res.data.comment.author.username, 'rishika');
                assert.equal(res.data.comment.author.password, undefined);
                assert.equal(res.data.comment.author.email, undefined);
            } finally {
                CommentModel.prototype.save = origCommentSave;
                CommentModel.countDocuments = origCountDocs;
                postModel.findById = origFindPost;
                postModel.findByIdAndUpdate = origFindPostAndUpdate;
                UserModel.findById = origFindUser;
                UserModel.find = origUserFind;
            }
        });

        test('4-7. Rejects invalid/missing post, private non-follower access, and banned/deactivated accounts', async () => {
            const validPostId = makeObjectId('c302');
            const privateAuthorId = makeObjectId('f302');
            const viewerId = makeObjectId('d302');
            const bannedViewerId = makeObjectId('d303');

            const origFindPost = postModel.findById;
            const origFindUser = UserModel.findById;

            try {
                // Invalid post ID
                const badIdRes = createMockRes();
                await createComment({ params: { postId: 'not-an-id' }, userId: viewerId, body: { content: 'Hello' } }, badIdRes);
                assert.equal(badIdRes.statusCode, 400);

                // Missing post
                postModel.findById = async () => null;
                UserModel.findById = async (id) => ({ _id: id, isDeactivated: false, isBanned: false });
                const missingPostRes = createMockRes();
                await createComment({ params: { postId: validPostId }, userId: viewerId, body: { content: 'Hello' } }, missingPostRes);
                assert.equal(missingPostRes.statusCode, 404);

                // Private post rejection for non-follower
                postModel.findById = async () => ({ _id: validPostId, userId: privateAuthorId });
                UserModel.findById = async (id) => {
                    if (id === privateAuthorId) {
                        return { _id: privateAuthorId, isPrivate: true, followers: [] };
                    }
                    return { _id: viewerId, isDeactivated: false, isBanned: false };
                };
                const privateRes = createMockRes();
                await createComment({ params: { postId: validPostId }, userId: viewerId, body: { content: 'Peek' } }, privateRes);
                assert.equal(privateRes.statusCode, 403);

                // Banned commenter blocked
                UserModel.findById = async (id) => ({ _id: id, isBanned: id === bannedViewerId });
                const bannedRes = createMockRes();
                await createComment({ params: { postId: validPostId }, userId: bannedViewerId, body: { content: 'Spam' } }, bannedRes);
                assert.equal(bannedRes.statusCode, 403);

                // Deactivated post author blocked (404)
                UserModel.findById = async (id) => {
                    if (id === privateAuthorId) return { _id: privateAuthorId, isDeactivated: true };
                    return { _id: viewerId, isDeactivated: false, isBanned: false };
                };
                const deactivatedAuthorRes = createMockRes();
                await createComment({ params: { postId: validPostId }, userId: viewerId, body: { content: 'Hello' } }, deactivatedAuthorRes);
                assert.equal(deactivatedAuthorRes.statusCode, 404);
            } finally {
                postModel.findById = origFindPost;
                UserModel.findById = origFindUser;
            }
        });
    });

    describe('3. Reply Tests (1-6)', () => {
        test('1-6. Creates 1-level replies properly; rejects cross-post parent, missing parent, unauth, and deep nesting', async () => {
            const postId = makeObjectId('c305');
            const otherPostId = makeObjectId('c306');
            const parentCommentId = makeObjectId('a305');
            const nestedReplyId = makeObjectId('a306');
            const authorId = makeObjectId('d305');

            const origFindPost = postModel.findById;
            const origFindPostUpdate = postModel.findByIdAndUpdate;
            const origFindUser = UserModel.findById;
            const origUserFind = UserModel.find;
            const origFindComment = CommentModel.findById;
            const origCommentSave = CommentModel.prototype.save;
            const origCountDocs = CommentModel.countDocuments;

            postModel.findById = async () => ({ _id: postId, userId: authorId });
            postModel.findByIdAndUpdate = async () => ({ _id: postId });
            UserModel.findById = async (id) => ({ _id: id, isPrivate: false, isDeactivated: false, isBanned: false });
            UserModel.find = async () => [{ _id: authorId, firstname: 'Reply', lastname: 'Author', username: 'replyer' }];
            CommentModel.countDocuments = async () => 2;

            let savedReply = null;
            CommentModel.prototype.save = async function () {
                savedReply = this;
                return this;
            };

            try {
                // 5. Unauthenticated reply rejected
                const unauthRes = createMockRes();
                await createReply({ params: { postId, commentId: parentCommentId }, body: { content: 'Hi' } }, unauthRes);
                assert.equal(unauthRes.statusCode, 401);

                // 4. Missing/deleted parent comment rejected (404)
                CommentModel.findById = async () => null;
                const missingRes = createMockRes();
                await createReply({ params: { postId, commentId: parentCommentId }, userId: authorId, body: { content: 'Hi' } }, missingRes);
                assert.equal(missingRes.statusCode, 404);

                // 3. Parent comment from another post rejected (400)
                CommentModel.findById = async () => ({ _id: parentCommentId, postId: otherPostId, parentCommentId: null });
                const crossPostRes = createMockRes();
                await createReply({ params: { postId, commentId: parentCommentId }, userId: authorId, body: { content: 'Cross' } }, crossPostRes);
                assert.equal(crossPostRes.statusCode, 400);

                // 6. Replying to a reply (>1 level deep) rejected (400)
                CommentModel.findById = async () => ({ _id: nestedReplyId, postId, parentCommentId });
                const deepRes = createMockRes();
                await createReply({ params: { postId, commentId: nestedReplyId }, userId: authorId, body: { content: 'Too deep' } }, deepRes);
                assert.equal(deepRes.statusCode, 400);
                assert.match(deepRes.data.message, /one level/i);

                // 1 & 2. Valid 1-level reply succeeds
                CommentModel.findById = async () => ({ _id: parentCommentId, postId, parentCommentId: null });
                const okRes = createMockRes();
                await createReply({ params: { postId, commentId: parentCommentId }, userId: authorId, body: { content: 'Totally agree!' } }, okRes);
                assert.equal(okRes.statusCode, 201);
                assert.equal(savedReply.parentCommentId, parentCommentId);
                assert.equal(savedReply.postId, postId);
                assert.equal(okRes.data.parentCommentId, parentCommentId);
                assert.equal(okRes.data.reply.author.username, 'replyer');
            } finally {
                postModel.findById = origFindPost;
                postModel.findByIdAndUpdate = origFindPostUpdate;
                UserModel.findById = origFindUser;
                UserModel.find = origUserFind;
                CommentModel.findById = origFindComment;
                CommentModel.prototype.save = origCommentSave;
                CommentModel.countDocuments = origCountDocs;
            }
        });
    });

    describe('4. Edit & Delete Tests (1-9)', () => {
        test('1-4. Owner can edit with isEdited metadata; non-owner (including admin) blocked; empty edits rejected', async () => {
            const commentId = makeObjectId('a310');
            const postId = makeObjectId('c310');
            const ownerId = makeObjectId('d310');
            const adminId = makeObjectId('e310');

            const origFindComment = CommentModel.findById;
            const origFindPost = postModel.findById;
            const origFindUser = UserModel.findById;
            const origUserFind = UserModel.find;

            postModel.findById = async () => ({ _id: postId, userId: ownerId });
            UserModel.findById = async () => ({ _id: ownerId, isPrivate: false, isDeactivated: false, isBanned: false });
            UserModel.find = async () => [{ _id: ownerId, firstname: 'Owner', lastname: 'User', username: 'owner1' }];

            try {
                // Empty edit rejected (400)
                const emptyRes = createMockRes();
                await updateComment({ params: { commentId }, userId: ownerId, body: { content: '   ' } }, emptyRes);
                assert.equal(emptyRes.statusCode, 400);

                // Non-owner / admin blocked from editing someone else's comment (403)
                CommentModel.findById = async () => ({ _id: commentId, postId, userId: ownerId, content: 'Original' });
                const otherRes = createMockRes();
                await updateComment({ params: { commentId }, userId: adminId, body: { content: 'Hijacked' } }, otherRes);
                assert.equal(otherRes.statusCode, 403);

                // Owner edit succeeds with isEdited: true & updated author summary
                let setPayload = null;
                CommentModel.findById = async () => ({
                    _id: commentId,
                    postId,
                    userId: ownerId,
                    content: 'Original',
                    createdAt: new Date('2026-12-01T10:00:00Z'),
                    updateOne: async (op) => {
                        setPayload = op.$set;
                        return { modifiedCount: 1 };
                    }
                });
                const okRes = createMockRes();
                await updateComment({ params: { commentId }, userId: ownerId, body: { content: '  Edited text  ' } }, okRes);
                assert.equal(okRes.statusCode, 200);
                assert.equal(setPayload.content, 'Edited text');
                assert.equal(setPayload.isEdited, true);
                assert.ok(setPayload.editedAt instanceof Date);
                assert.equal(okRes.data.comment.isEdited, true);
                assert.equal(okRes.data.comment.author.username, 'owner1');
            } finally {
                CommentModel.findById = origFindComment;
                postModel.findById = origFindPost;
                UserModel.findById = origFindUser;
                UserModel.find = origUserFind;
            }
        });

        test('5-9. Owner & DB-verified admin can delete; parent cascades replies; post deletion removes all comments', async () => {
            const postId = makeObjectId('c320');
            const parentId = makeObjectId('a320');
            const replyId = makeObjectId('a321');
            const ownerId = makeObjectId('d320');
            const strangerId = makeObjectId('e320');
            const adminId = makeObjectId('f320');

            const origFindComment = CommentModel.findById;
            const origFindComments = CommentModel.find;
            const origDeleteManyComments = CommentModel.deleteMany;
            const origCountDocs = CommentModel.countDocuments;
            const origFindUser = UserModel.findById;
            const origFindPost = postModel.findById;
            const origFindPostUpdate = postModel.findByIdAndUpdate;
            const origExists = postModel.exists;
            const origUserUpdateMany = UserModel.updateMany;

            postModel.findByIdAndUpdate = async () => ({ _id: postId });
            CommentModel.countDocuments = async () => 0;

            try {
                // Unauthorized stranger blocked (403)
                CommentModel.findById = async () => ({ _id: parentId, postId, userId: ownerId, parentCommentId: null });
                UserModel.findById = async () => ({ _id: strangerId, isAdmin: false, isDeactivated: false, isBanned: false });
                const unauthDel = createMockRes();
                await deleteComment({ params: { commentId: parentId }, userId: strangerId }, unauthDel);
                assert.equal(unauthDel.statusCode, 403);

                // Admin moderation succeeds + cascades parent's child replies cleanly
                let deletedFilter = null;
                let parentDeleted = false;
                CommentModel.findById = async () => ({
                    _id: parentId,
                    postId,
                    userId: ownerId,
                    parentCommentId: null,
                    deleteOne: async () => {
                        parentDeleted = true;
                        return { deletedCount: 1 };
                    }
                });
                CommentModel.find = async () => [{ _id: replyId, parentCommentId: parentId }];
                CommentModel.deleteMany = async (filter) => {
                    deletedFilter = filter;
                    return { deletedCount: 1 };
                };
                UserModel.findById = async () => ({ _id: adminId, isAdmin: true, isDeactivated: false, isBanned: false });

                const adminDel = createMockRes();
                await deleteComment({ params: { commentId: parentId }, userId: adminId }, adminDel);
                assert.equal(adminDel.statusCode, 200);
                assert.equal(parentDeleted, true);
                assert.deepEqual(deletedFilter, { parentCommentId: parentId });
                assert.deepEqual(adminDel.data.deletedReplyIds, [replyId]);
                assert.equal(adminDel.data.deletedCount, 2);

                // Deleting post also deletes all its associated comments & replies
                let postCommentsCascadeFilter = null;
                postModel.findById = async () => ({
                    _id: postId,
                    userId: ownerId,
                    image: '',
                    media: [],
                    deleteOne: async () => ({ deletedCount: 1 })
                });
                postModel.exists = async () => null;
                UserModel.updateMany = async () => ({ modifiedCount: 0 });
                CommentModel.deleteMany = async (filter) => {
                    postCommentsCascadeFilter = filter;
                    return { deletedCount: 2 };
                };

                const postDelRes = createMockRes();
                await deletePost({ params: { id: postId }, userId: ownerId }, postDelRes);
                assert.equal(postDelRes.statusCode, 200);
                assert.deepEqual(postCommentsCascadeFilter, { postId });
            } finally {
                CommentModel.findById = origFindComment;
                CommentModel.find = origFindComments;
                CommentModel.deleteMany = origDeleteManyComments;
                CommentModel.countDocuments = origCountDocs;
                UserModel.findById = origFindUser;
                postModel.findById = origFindPost;
                postModel.findByIdAndUpdate = origFindPostUpdate;
                postModel.exists = origExists;
                UserModel.updateMany = origUserUpdateMany;
            }
        });
    });

    describe('5. Retrieval, Pagination, Privacy & Redux Integration Tests (1-8)', () => {
        test('1-5. Fetches paginated newest-first comments with oldest-first replies in single batch user query and handles private/deleted users', async () => {
            const postId = makeObjectId('c330');
            const postAuthorId = makeObjectId('f330');
            const user1 = makeObjectId('d331');
            const user2 = makeObjectId('d332');
            const deletedUser = makeObjectId('d333');

            const c3Id = makeObjectId('a333');
            const c2Id = makeObjectId('a332');
            const c1Id = makeObjectId('a331');
            const r1Id = makeObjectId('b331');
            const r2Id = makeObjectId('b332');

            const topLevelData = [
                { _id: c1Id, postId, userId: user1, content: 'Oldest top comment', parentCommentId: null, createdAt: new Date('2026-12-01T10:00:00Z') },
                { _id: c3Id, postId, userId: user2, content: 'Newest top comment', parentCommentId: null, createdAt: new Date('2026-12-01T12:00:00Z') },
                { _id: c2Id, postId, userId: deletedUser, content: 'Middle comment', parentCommentId: null, createdAt: new Date('2026-12-01T11:00:00Z') }
            ];
            const replyData = [
                { _id: r2Id, postId, userId: user2, content: 'Second reply', parentCommentId: c3Id, createdAt: new Date('2026-12-01T12:05:00Z') },
                { _id: r1Id, postId, userId: user1, content: 'First reply', parentCommentId: c3Id, createdAt: new Date('2026-12-01T12:01:00Z') }
            ];

            const origFindPost = postModel.findById;
            const origFindUser = UserModel.findById;
            const origUserFind = UserModel.find;
            const origFindComment = CommentModel.find;
            const origCountDocs = CommentModel.countDocuments;

            let userBatchQueries = 0;
            postModel.findById = async () => ({ _id: postId, userId: postAuthorId });
            UserModel.findById = async () => ({ _id: postAuthorId, isPrivate: false });
            UserModel.find = async () => {
                userBatchQueries += 1;
                return [
                    { _id: user1, firstname: 'Alice', lastname: 'A', username: 'alice', profilePicture: 'a.png', email: 'secret@nex.com' },
                    { _id: user2, firstname: 'Bob', lastname: 'B', username: 'bob', profilePicture: 'b.png' }
                    // deletedUser intentionally missing -> maps to Unavailable User
                ];
            };
            CommentModel.find = async (filter) => {
                if (filter.parentCommentId === null) return topLevelData;
                if (filter.parentCommentId?.$in) {
                    return replyData.filter((r) => filter.parentCommentId.$in.includes(r.parentCommentId));
                }
                return [];
            };
            CommentModel.countDocuments = async () => 5;

            try {
                // Page 1 (limit 2): returns c3, c2 newest-first, with r1 then r2 oldest-first under c3
                const page1Res = createMockRes();
                await getPostComments({ params: { postId }, query: { limit: '2' } }, page1Res);
                assert.equal(page1Res.statusCode, 200);
                assert.equal(userBatchQueries, 1); // Zero N+1 queries for authors!
                assert.equal(page1Res.data.comments.length, 2);
                assert.deepEqual(page1Res.data.comments.map((c) => c._id), [c3Id, c2Id]);
                assert.deepEqual(page1Res.data.comments[0].replies.map((r) => r.content), ['First reply', 'Second reply']);
                assert.equal(page1Res.data.comments[0].author.email, undefined);
                // Deleted author renders safely as Unavailable User
                assert.equal(page1Res.data.comments[1].author.isUnavailable, true);
                assert.equal(page1Res.data.comments[1].author.firstname, 'Unavailable');
                assert.equal(page1Res.data.pagination.hasMore, true);
                assert.equal(page1Res.data.totalCommentsCount, 5);

                // Page 2 with cursor returns strictly c1 with no duplicates
                const page2Res = createMockRes();
                await getPostComments(
                    { params: { postId }, query: { limit: '2', cursor: page1Res.data.pagination.nextCursor } },
                    page2Res
                );
                assert.equal(page2Res.statusCode, 200);
                assert.deepEqual(page2Res.data.comments.map((c) => c._id), [c1Id]);
                assert.equal(page2Res.data.pagination.hasMore, false);

                // Private post access denied for non-follower on GET
                UserModel.findById = async () => ({ _id: postAuthorId, isPrivate: true, followers: [] });
                const privGet = createMockRes();
                await getPostComments({ params: { postId }, userId: user1, query: {} }, privGet);
                assert.equal(privGet.statusCode, 403);
            } finally {
                postModel.findById = origFindPost;
                UserModel.findById = origFindUser;
                UserModel.find = origUserFind;
                CommentModel.find = origFindComment;
                CommentModel.countDocuments = origCountDocs;
            }
        });

        test('6-8. Redux CommentReducer & PostReducer isolate comments by postId, deduplicate pagination, and keep commentsCount synced', async () => {
            const pA = 'post_a';
            const pB = 'post_b';

            let cState = commentReducer(undefined, {
                type: 'COMMENTS_FETCH_SUCCESS',
                postId: pA,
                append: false,
                data: {
                    comments: [{ _id: 'c1', postId: pA, content: 'One', replies: [] }],
                    totalCommentsCount: 2,
                    pagination: { limit: 1, count: 1, hasMore: true, nextCursor: 'cur1' }
                }
            });

            // Paginated append ignores duplicates
            cState = commentReducer(cState, {
                type: 'COMMENTS_FETCH_SUCCESS',
                postId: pA,
                append: true,
                data: {
                    comments: [
                        { _id: 'c1', postId: pA, content: 'One', replies: [] },
                        { _id: 'c2', postId: pA, content: 'Two', replies: [] }
                    ],
                    totalCommentsCount: 2,
                    pagination: { limit: 1, count: 1, hasMore: false, nextCursor: null }
                }
            });
            assert.deepEqual(cState.byPostId[pA].comments.map((c) => c._id), ['c1', 'c2']);
            assert.equal(cState.byPostId[pB], undefined); // Strictly isolated by postId

            // Add reply under c1
            cState = commentReducer(cState, {
                type: 'COMMENT_REPLY_SUCCESS',
                postId: pA,
                data: {
                    reply: { _id: 'r1', postId: pA, parentCommentId: 'c1', content: 'Reply' },
                    parentCommentId: 'c1',
                    commentsCount: 3
                }
            });
            assert.equal(cState.byPostId[pA].comments[0].replies.length, 1);
            assert.equal(cState.byPostId[pA].totalCommentsCount, 3);

            // Sync PostReducer commentsCount across feed, savedPosts, and currentPost
            let pState = {
                posts: [{ _id: pA, desc: 'Post A', commentsCount: 2 }, { _id: pB, desc: 'Post B', commentsCount: 0 }],
                savedPosts: [{ _id: pA, desc: 'Post A', commentsCount: 2 }],
                currentPost: { _id: pA, desc: 'Post A', commentsCount: 2 }
            };
            pState = postReducer(pState, {
                type: 'COMMENT_CREATE_SUCCESS',
                postId: pA,
                data: { commentsCount: 4 }
            });
            assert.equal(pState.posts[0].commentsCount, 4);
            assert.equal(pState.savedPosts[0].commentsCount, 4);
            assert.equal(pState.currentPost.commentsCount, 4);
            assert.equal(pState.posts[1].commentsCount, 0);

            // Batch post enrichment computes live commentsCount with aggregate
            const origUserFind = UserModel.find;
            const origCommentAgg = CommentModel.aggregate;
            UserModel.find = async () => [{ _id: 'u1', firstname: 'A', lastname: 'B' }];
            CommentModel.aggregate = async () => [{ _id: pA, count: 7 }];
            try {
                const enriched = await enrichPostsWithAuthors([{ _id: pA, userId: 'u1', desc: 'Hi' }]);
                assert.equal(enriched[0].commentsCount, 7);
            } finally {
                UserModel.find = origUserFind;
                CommentModel.aggregate = origCommentAgg;
            }

            // API exports check
            assert.equal(typeof CommentRequest.getPostComments, 'function');
            assert.equal(typeof CommentRequest.createComment, 'function');
            assert.equal(typeof CommentRequest.createReply, 'function');
            assert.equal(typeof CommentRequest.updateComment, 'function');
            assert.equal(typeof CommentRequest.deleteComment, 'function');
        });
    });
});
