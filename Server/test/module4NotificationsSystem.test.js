import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import NotificationModel from '../Models/notificationModel.js';
import postModel from '../Models/postModel.js';
import CommentModel from '../Models/commentModel.js';
import UserModel from '../Models/userModel.js';
import {
    getNotifications,
    getUnreadCount,
    markNotificationRead,
    markAllNotificationsRead,
    deleteNotification,
    clearAllNotifications
} from '../Controllers/NotificationController.js';
import { like_dislike_Post } from '../Controllers/PostController.js';
import { createComment, createReply } from '../Controllers/CommentController.js';
import { followUser, UnFollowUser, acceptFollowRequest } from '../Controllers/UserController.js';
import notificationReducer from '../../client/src/reducers/NotificationReducer.js';
import * as NotificationRequest from '../../client/src/api/NotificationRequest.js';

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

function installInMemoryNotifications() {
    const store = [];
    const origFindOneAndUpdate = NotificationModel.findOneAndUpdate;
    const origFindOne = NotificationModel.findOne;
    const origFind = NotificationModel.find;
    const origFindById = NotificationModel.findById;
    const origUpdateMany = NotificationModel.updateMany;
    const origDeleteMany = NotificationModel.deleteMany;
    const origCountDocuments = NotificationModel.countDocuments;
    const origSave = NotificationModel.prototype.save;

    const matches = (doc, filter = {}) => {
        for (const [k, v] of Object.entries(filter)) {
            if (v && typeof v === 'object' && v.$in) {
                if (!v.$in.map(String).includes(String(doc[k]))) return false;
            } else if (String(doc[k] ?? '') !== String(v ?? '')) {
                return false;
            }
        }
        return true;
    };

    NotificationModel.findOneAndUpdate = async (filter, update, _opts) => {
        let existing = store.find((d) => matches(d, filter));
        if (!existing && update?.$setOnInsert) {
            existing = {
                _id: makeObjectId(`90${store.length + 1}`),
                ...update.$setOnInsert,
                createdAt: new Date(Date.now() + store.length * 10),
                updatedAt: new Date(Date.now() + store.length * 10)
            };
            store.push(existing);
        }
        return existing;
    };

    NotificationModel.findOne = async (filter) => store.find((d) => matches(d, filter)) || null;
    NotificationModel.find = async (filter) => store.filter((d) => matches(d, filter));
    NotificationModel.findById = async (id) => store.find((d) => d._id === id) || null;
    NotificationModel.countDocuments = async (filter) => store.filter((d) => matches(d, filter)).length;
    NotificationModel.updateMany = async (filter, update) => {
        let modifiedCount = 0;
        for (const doc of store) {
            if (matches(doc, filter)) {
                Object.assign(doc, update.$set || {});
                modifiedCount += 1;
            }
        }
        return { modifiedCount };
    };
    NotificationModel.deleteMany = async (filter) => {
        const before = store.length;
        for (let i = store.length - 1; i >= 0; i -= 1) {
            if (matches(store[i], filter)) {
                store.splice(i, 1);
            }
        }
        return { deletedCount: before - store.length };
    };
    NotificationModel.prototype.save = async function () {
        this._id = this._id || makeObjectId(`91${store.length + 1}`);
        const obj = {
            _id: this._id.toString(),
            recipientId: this.recipientId,
            senderId: this.senderId,
            type: this.type,
            postId: this.postId,
            commentId: this.commentId,
            message: this.message,
            isRead: this.isRead,
            createdAt: new Date(),
            updatedAt: new Date()
        };
        store.push(obj);
        return this;
    };

    return {
        store,
        restore() {
            NotificationModel.findOneAndUpdate = origFindOneAndUpdate;
            NotificationModel.findOne = origFindOne;
            NotificationModel.find = origFind;
            NotificationModel.findById = origFindById;
            NotificationModel.updateMany = origUpdateMany;
            NotificationModel.deleteMany = origDeleteMany;
            NotificationModel.countDocuments = origCountDocuments;
            NotificationModel.prototype.save = origSave;
        }
    };
}

describe('Module 4: Notifications System', () => {

    describe('1. Notification Model Tests (1-4)', () => {
        test('1-4. Validates schema fields, rejects invalid type, sets isRead default false, and defines timestamps & indexes', () => {
            assert.equal(NotificationModel.schema.options.timestamps, true);
            const indexes = NotificationModel.schema.indexes();
            assert.ok(indexes.some(([fields]) => fields.recipientId === 1 && fields.isRead === 1));
            assert.ok(indexes.some(([fields]) => fields.recipientId === 1 && fields.createdAt === -1));

            const validDoc = new NotificationModel({
                recipientId: makeObjectId('a401'),
                senderId: makeObjectId('b401'),
                type: 'like',
                postId: makeObjectId('c401')
            });
            assert.equal(validDoc.validateSync(), undefined);
            assert.equal(validDoc.isRead, false);

            const invalidDoc = new NotificationModel({
                recipientId: makeObjectId('a401'),
                senderId: makeObjectId('b401'),
                type: 'invalid_event_type'
            });
            assert.ok(invalidDoc.validateSync()?.errors?.type);
        });
    });

    describe('2. Like Notifications Tests (1-5)', () => {
        test('1-5. Successful like creates 1 notification, self-like & repeated like create none, unlike removes it, failed like creates none', async () => {
            const zeelId = makeObjectId('1401');
            const mahiId = makeObjectId('2401');
            const postId = makeObjectId('3401');
            const notifDb = installInMemoryNotifications();

            const dbPost = { _id: postId, userId: zeelId, likes: [] };
            const origFindPost = postModel.findById;
            const origFindOneAndUpdate = postModel.findOneAndUpdate;
            const origFindUser = UserModel.findById;

            postModel.findById = async (id) => (id === postId ? { ...dbPost, likes: [...dbPost.likes] } : null);
            UserModel.findById = async (id) => ({
                _id: id,
                isPrivate: false,
                isDeactivated: false,
                isBanned: false
            });
            postModel.findOneAndUpdate = async (filter, update) => {
                if (filter.likes?.$ne && dbPost.likes.includes(filter.likes.$ne)) return null;
                if (typeof filter.likes === 'string' && !dbPost.likes.includes(filter.likes)) return null;
                if (update.$addToSet?.likes && !dbPost.likes.includes(update.$addToSet.likes)) {
                    dbPost.likes.push(update.$addToSet.likes);
                }
                if (update.$pull?.likes) {
                    dbPost.likes = dbPost.likes.filter((x) => x !== update.$pull.likes);
                }
                return { ...dbPost, likes: [...dbPost.likes] };
            };

            try {
                // 1. Mahi likes Zeel's post -> creates 1 notification for Zeel
                const rLike = createMockRes();
                await like_dislike_Post({ params: { id: postId }, userId: mahiId, body: { action: 'like' } }, rLike);
                assert.equal(rLike.statusCode, 200);
                assert.equal(notifDb.store.length, 1);
                assert.equal(notifDb.store[0].recipientId, zeelId);
                assert.equal(notifDb.store[0].senderId, mahiId);
                assert.equal(notifDb.store[0].type, 'like');
                assert.equal(notifDb.store[0].postId, postId);

                // 3. Repeated explicit like -> no duplicate notification
                const rRepeat = createMockRes();
                await like_dislike_Post({ params: { id: postId }, userId: mahiId, body: { action: 'like' } }, rRepeat);
                assert.equal(rRepeat.statusCode, 200);
                assert.equal(notifDb.store.length, 1);

                // 2. Zeel self-likes -> creates NO notification
                const rSelf = createMockRes();
                await like_dislike_Post({ params: { id: postId }, userId: zeelId, body: { action: 'like' } }, rSelf);
                assert.equal(rSelf.statusCode, 200);
                assert.equal(notifDb.store.length, 1);

                // 4. Mahi unlikes -> removes the like notification
                const rUnlike = createMockRes();
                await like_dislike_Post({ params: { id: postId }, userId: mahiId, body: { action: 'unlike' } }, rUnlike);
                assert.equal(rUnlike.statusCode, 200);
                assert.equal(notifDb.store.length, 0);

                // 5. Failed like (missing post) -> creates no notification
                const rFail = createMockRes();
                await like_dislike_Post({ params: { id: makeObjectId('9999') }, userId: mahiId, body: { action: 'like' } }, rFail);
                assert.equal(rFail.statusCode, 404);
                assert.equal(notifDb.store.length, 0);
            } finally {
                notifDb.restore();
                postModel.findById = origFindPost;
                postModel.findOneAndUpdate = origFindOneAndUpdate;
                UserModel.findById = origFindUser;
            }
        });
    });

    describe('3. Comment & Reply Notifications Tests (1-6)', () => {
        test('1-6. Comment & reply notify distinct targets without duplicates or self-notifications; failed requests notify nobody', async () => {
            const zeelId = makeObjectId('1402');
            const mahiId = makeObjectId('2402');
            const alexId = makeObjectId('3402');
            const postId = makeObjectId('4402');
            const zeelCommentId = makeObjectId('5402');
            const notifDb = installInMemoryNotifications();

            const origFindPost = postModel.findById;
            const origFindPostUpdate = postModel.findByIdAndUpdate;
            const origFindUser = UserModel.findById;
            const origUserFind = UserModel.find;
            const origCommentSave = CommentModel.prototype.save;
            const origFindComment = CommentModel.findById;
            const origCommentCount = CommentModel.countDocuments;

            postModel.findById = async () => ({ _id: postId, userId: zeelId });
            postModel.findByIdAndUpdate = async () => ({ _id: postId });
            UserModel.findById = async (id) => ({
                _id: id,
                isPrivate: false,
                isDeactivated: false,
                isBanned: false
            });
            UserModel.find = async () => [];
            CommentModel.countDocuments = async () => 1;
            let commentSeq = 1;
            CommentModel.prototype.save = async function () {
                this._id = this._id || makeObjectId(`770${commentSeq++}`);
                return this;
            };
            CommentModel.findById = async () => ({
                _id: zeelCommentId,
                postId,
                userId: zeelId,
                parentCommentId: null
            });

            try {
                // 1. Mahi comments on Zeel's post -> Zeel notified
                const rComment = createMockRes();
                await createComment({ params: { postId }, userId: mahiId, body: { content: 'Nice!' } }, rComment);
                assert.equal(rComment.statusCode, 201);
                assert.equal(notifDb.store.length, 1);
                assert.equal(notifDb.store[0].recipientId, zeelId);
                assert.equal(notifDb.store[0].senderId, mahiId);
                assert.equal(notifDb.store[0].type, 'comment');

                // 2. Zeel comments on own post -> NO self-notification
                const rSelfComment = createMockRes();
                await createComment({ params: { postId }, userId: zeelId, body: { content: 'Thanks!' } }, rSelfComment);
                assert.equal(rSelfComment.statusCode, 201);
                assert.equal(notifDb.store.length, 1);

                // 3, 4, 5. Mahi replies to Zeel's comment on Zeel's own post -> Zeel receives ONLY 1 reply notification (no duplicate), Mahi receives none
                notifDb.store.length = 0;
                const rReply = createMockRes();
                await createReply(
                    { params: { postId, commentId: zeelCommentId }, userId: mahiId, body: { content: 'Replying to Zeel' } },
                    rReply
                );
                assert.equal(rReply.statusCode, 201);
                assert.equal(notifDb.store.length, 1);
                assert.equal(notifDb.store[0].recipientId, zeelId);
                assert.equal(notifDb.store[0].type, 'reply');

                // Reply to Alex's comment on Zeel's post -> notifies Alex AND Zeel (1 each), never sender Mahi
                notifDb.store.length = 0;
                CommentModel.findById = async () => ({
                    _id: zeelCommentId,
                    postId,
                    userId: alexId,
                    parentCommentId: null
                });
                const rReplyThird = createMockRes();
                await createReply(
                    { params: { postId, commentId: zeelCommentId }, userId: mahiId, body: { content: 'Replying to Alex' } },
                    rReplyThird
                );
                assert.equal(rReplyThird.statusCode, 201);
                assert.equal(notifDb.store.length, 2);
                assert.deepEqual(
                    notifDb.store.map((n) => n.recipientId).sort(),
                    [zeelId, alexId].sort()
                );

                // 6. Failed empty comment -> creates no notification
                notifDb.store.length = 0;
                const rFail = createMockRes();
                await createComment({ params: { postId }, userId: mahiId, body: { content: '   ' } }, rFail);
                assert.equal(rFail.statusCode, 400);
                assert.equal(notifDb.store.length, 0);
            } finally {
                notifDb.restore();
                postModel.findById = origFindPost;
                postModel.findByIdAndUpdate = origFindPostUpdate;
                UserModel.findById = origFindUser;
                UserModel.find = origUserFind;
                CommentModel.prototype.save = origCommentSave;
                CommentModel.findById = origFindComment;
                CommentModel.countDocuments = origCommentCount;
            }
        });
    });

    describe('4. Follow Notifications Tests (1-5)', () => {
        test('1-5. Public follow & private accept create 1 follow notification, repeated/self/failed follow create none, unfollow removes it', async () => {
            const zeelId = makeObjectId('1403');
            const mahiId = makeObjectId('2403');
            const notifDb = installInMemoryNotifications();

            const zeelUser = {
                _id: zeelId,
                isPrivate: false,
                isDeactivated: false,
                isBanned: false,
                followers: [],
                followRequests: [],
                async updateOne(op) {
                    if (op.$push?.followers) this.followers.push(op.$push.followers);
                    if (op.$pull?.followers) this.followers = this.followers.filter((x) => x !== op.$pull.followers);
                    if (op.$addToSet?.followers && !this.followers.includes(op.$addToSet.followers)) {
                        this.followers.push(op.$addToSet.followers);
                    }
                    if (op.$addToSet?.followRequests && !this.followRequests.includes(op.$addToSet.followRequests)) {
                        this.followRequests.push(op.$addToSet.followRequests);
                    }
                    if (op.$pull?.followRequests) {
                        this.followRequests = this.followRequests.filter((x) => x !== op.$pull.followRequests);
                    }
                }
            };
            const mahiUser = {
                _id: mahiId,
                isDeactivated: false,
                isBanned: false,
                following: [],
                async updateOne(op) {
                    if (op.$push?.following) this.following.push(op.$push.following);
                    if (op.$pull?.following) this.following = this.following.filter((x) => x !== op.$pull.following);
                    if (op.$addToSet?.following && !this.following.includes(op.$addToSet.following)) {
                        this.following.push(op.$addToSet.following);
                    }
                }
            };

            const origFindUser = UserModel.findById;
            UserModel.findById = async (id) => {
                if (id === zeelId) return zeelUser;
                if (id === mahiId) return mahiUser;
                return null;
            };

            try {
                // 2. Self-follow rejected -> no notification
                const rSelf = createMockRes();
                await followUser({ params: { id: mahiId }, userId: mahiId }, rSelf);
                assert.equal(rSelf.statusCode, 403);
                assert.equal(notifDb.store.length, 0);

                // 1. Mahi follows Zeel -> creates follow notification
                const rFollow = createMockRes();
                await followUser({ params: { id: zeelId }, userId: mahiId }, rFollow);
                assert.equal(rFollow.statusCode, 200);
                assert.equal(notifDb.store.length, 1);
                assert.equal(notifDb.store[0].recipientId, zeelId);
                assert.equal(notifDb.store[0].senderId, mahiId);
                assert.equal(notifDb.store[0].type, 'follow');

                // 3. Repeated follow rejected -> no duplicate
                const rDup = createMockRes();
                await followUser({ params: { id: zeelId }, userId: mahiId }, rDup);
                assert.equal(rDup.statusCode, 403);
                assert.equal(notifDb.store.length, 1);

                // 4. Unfollow -> removes follow notification
                const rUnfollow = createMockRes();
                await UnFollowUser({ params: { id: zeelId }, userId: mahiId }, rUnfollow);
                assert.equal(rUnfollow.statusCode, 200);
                assert.equal(notifDb.store.length, 0);

                // 5. Failed follow (missing user) -> no notification
                const rMissing = createMockRes();
                await followUser({ params: { id: makeObjectId('9998') }, userId: mahiId }, rMissing);
                assert.equal(rMissing.statusCode, 404);
                assert.equal(notifDb.store.length, 0);

                // Private account acceptFollowRequest creates 'follow' for owner and 'follow_request_accepted' for requester
                zeelUser.isPrivate = true;
                zeelUser.followRequests = [mahiId];
                const rAccept = createMockRes();
                await acceptFollowRequest({ params: { id: zeelId }, userId: zeelId, body: { requesterId: mahiId } }, rAccept);
                assert.equal(rAccept.statusCode, 200);
                const zeelNotifs = notifDb.store.filter((n) => n.recipientId === zeelId);
                const mahiNotifs = notifDb.store.filter((n) => n.recipientId === mahiId);
                assert.equal(zeelNotifs.length, 1);
                assert.equal(zeelNotifs[0].type, 'follow');
                assert.equal(mahiNotifs.length, 1);
                assert.equal(mahiNotifs[0].type, 'follow_request_accepted');
            } finally {
                notifDb.restore();
                UserModel.findById = origFindUser;
            }
        });
    });

    describe('5. Notification API, Authorization, Pagination & Redux Tests (1-10)', () => {
        test('1-10. Enforces strict ownership, handles unavailable senders, cursor pagination, mark read/all, delete/clear all, and Redux session reset', async () => {
            const zeelId = makeObjectId('1404');
            const mahiId = makeObjectId('2404');
            const deletedSenderId = makeObjectId('8404');
            const notifDb = installInMemoryNotifications();

            const n1 = makeObjectId('9401');
            const n2 = makeObjectId('9402');
            const nOther = makeObjectId('9403');
            const postId = makeObjectId('3404');

            notifDb.store.push(
                {
                    _id: n1,
                    recipientId: zeelId,
                    senderId: mahiId,
                    type: 'like',
                    postId,
                    isRead: false,
                    createdAt: new Date('2026-12-04T09:00:00Z')
                },
                {
                    _id: n2,
                    recipientId: zeelId,
                    senderId: deletedSenderId,
                    type: 'follow',
                    postId: null,
                    isRead: false,
                    createdAt: new Date('2026-12-04T10:00:00Z')
                },
                {
                    _id: nOther,
                    recipientId: mahiId,
                    senderId: zeelId,
                    type: 'comment',
                    postId,
                    isRead: false,
                    createdAt: new Date('2026-12-04T11:00:00Z')
                }
            );

            const origUserFind = UserModel.find;
            const origPostFind = postModel.find;
            const origNotifDelete = NotificationModel.findByIdAndDelete;
            const origNotifUpdate = NotificationModel.findByIdAndUpdate;

            UserModel.find = async () => [
                { _id: mahiId, firstname: 'Mahi', lastname: 'Shah', username: 'mahi_s', email: 'mahi@nexora.com', password: 'HASH' },
                { _id: zeelId, firstname: 'Zeel', lastname: 'Patel', username: 'zeel_p', isPrivate: false }
            ];
            postModel.find = async () => [{ _id: postId, userId: zeelId, desc: 'Sunset photo', image: 'sunset.jpg' }];
            NotificationModel.findByIdAndUpdate = async (id, upd) => {
                const target = notifDb.store.find((n) => n._id === id);
                if (target) Object.assign(target, upd.$set || {});
                return target;
            };
            NotificationModel.findByIdAndDelete = async (id) => {
                const idx = notifDb.store.findIndex((n) => n._id === id);
                if (idx >= 0) notifDb.store.splice(idx, 1);
            };

            try {
                // 1. Unauthenticated requests rejected (401)
                const unauth = createMockRes();
                await getNotifications({ query: {} }, unauth);
                assert.equal(unauth.statusCode, 401);

                // 2, 7, 8, 9. Paginated fetch scoped to Zeel, unreadCount=2, missing sender maps to Unavailable User without leaking email/password
                const page1 = createMockRes();
                await getNotifications({ userId: zeelId, query: { limit: '1' } }, page1);
                assert.equal(page1.statusCode, 200);
                assert.equal(page1.data.unreadCount, 2);
                assert.equal(page1.data.notifications.length, 1);
                assert.equal(page1.data.notifications[0]._id, n2);
                assert.equal(page1.data.notifications[0].sender.isUnavailable, true);
                assert.equal(page1.data.pagination.hasMore, true);

                const page2 = createMockRes();
                await getNotifications({ userId: zeelId, query: { limit: '1', cursor: page1.data.pagination.nextCursor } }, page2);
                assert.equal(page2.statusCode, 200);
                assert.equal(page2.data.notifications.length, 1);
                assert.equal(page2.data.notifications[0]._id, n1);
                assert.equal(page2.data.notifications[0].sender.firstname, 'Mahi');
                assert.equal(page2.data.notifications[0].sender.email, undefined);
                assert.equal(page2.data.notifications[0].post.leadMedia.filename, 'sunset.jpg');
                assert.equal(page2.data.pagination.hasMore, false);

                // 3 & 4. Mahi cannot mark read or delete Zeel's notification (403)
                const crossRead = createMockRes();
                await markNotificationRead({ params: { id: n1 }, userId: mahiId }, crossRead);
                assert.equal(crossRead.statusCode, 403);

                const crossDel = createMockRes();
                await deleteNotification({ params: { id: n1 }, userId: mahiId }, crossDel);
                assert.equal(crossDel.statusCode, 403);

                // Owner marks single read -> unreadCount drops to 1
                const ownRead = createMockRes();
                await markNotificationRead({ params: { id: n2 }, userId: zeelId }, ownRead);
                assert.equal(ownRead.statusCode, 200);
                assert.equal(ownRead.data.unreadCount, 1);

                const countRes = createMockRes();
                await getUnreadCount({ userId: zeelId }, countRes);
                assert.equal(countRes.data.unreadCount, 1);

                // 5. Mark All as Read updates ONLY Zeel's notifications, leaving Mahi's nOther unread
                const markAllRes = createMockRes();
                await markAllNotificationsRead({ userId: zeelId }, markAllRes);
                assert.equal(markAllRes.statusCode, 200);
                assert.equal(markAllRes.data.unreadCount, 0);
                assert.equal(notifDb.store.find((n) => n._id === nOther).isRead, false);

                // 6. Clear All deletes ONLY Zeel's notifications, preserving Mahi's nOther
                const clearRes = createMockRes();
                await clearAllNotifications({ userId: zeelId }, clearRes);
                assert.equal(clearRes.statusCode, 200);
                assert.equal(notifDb.store.length, 1);
                assert.equal(notifDb.store[0]._id, nOther);

                // 10. Redux deduplication + account-switch state clearing
                let rState = notificationReducer(undefined, {
                    type: 'NOTIFICATIONS_FETCH_SUCCESS',
                    append: false,
                    data: {
                        notifications: [{ _id: 'a', isRead: false }],
                        unreadCount: 1,
                        pagination: { hasMore: true, nextCursor: 'cur' }
                    }
                });
                rState = notificationReducer(rState, {
                    type: 'NOTIFICATIONS_FETCH_SUCCESS',
                    append: true,
                    data: {
                        notifications: [{ _id: 'a', isRead: false }, { _id: 'b', isRead: true }],
                        unreadCount: 1,
                        pagination: { hasMore: false, nextCursor: null }
                    }
                });
                assert.deepEqual(rState.items.map((x) => x._id), ['a', 'b']);

                const loggedOut = notificationReducer(rState, { type: 'LOG_OUT' });
                assert.equal(loggedOut.items.length, 0);
                assert.equal(loggedOut.unreadCount, 0);

                const switched = notificationReducer(rState, { type: 'AUTH_SUCCESS' });
                assert.equal(switched.items.length, 0);

                // Request contracts check
                assert.equal(typeof NotificationRequest.getNotifications, 'function');
                assert.equal(typeof NotificationRequest.getUnreadNotificationCount, 'function');
                assert.equal(typeof NotificationRequest.markNotificationAsRead, 'function');
                assert.equal(typeof NotificationRequest.markAllNotificationsAsRead, 'function');
                assert.equal(typeof NotificationRequest.deleteNotification, 'function');
                assert.equal(typeof NotificationRequest.clearAllNotifications, 'function');
            } finally {
                notifDb.restore();
                UserModel.find = origUserFind;
                postModel.find = origPostFind;
                NotificationModel.findByIdAndDelete = origNotifDelete;
                NotificationModel.findByIdAndUpdate = origNotifUpdate;
            }
        });
    });
});
