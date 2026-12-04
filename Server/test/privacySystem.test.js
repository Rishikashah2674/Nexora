import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io as createSocketClient } from '../../client/node_modules/socket.io-client/build/esm/index.js';

import UserModel from '../Models/userModel.js';
import postModel from '../Models/postModel.js';
import StoryModel from '../Models/storyModel.js';
import CommentModel from '../Models/commentModel.js';
import NotificationModel from '../Models/notificationModel.js';
import ConversationModel from '../Models/conversationModel.js';
import { loginUser } from '../Controllers/AuthController.js';
import {
    getUser,
    updateUser,
    followUser,
    UnFollowUser,
    getFollowRequests,
    acceptFollowRequest,
    rejectFollowRequest
} from '../Controllers/UserController.js';
import {
    getPost,
    getUserPosts,
    like_dislike_Post,
    attachAuthorToPost
} from '../Controllers/PostController.js';
import {
    getPostComments,
    createComment
} from '../Controllers/CommentController.js';
import {
    getActiveStories,
    getStoryById,
    recordStoryView,
    toggleStoryLike,
    getStoryViewers,
    serializeStory
} from '../Controllers/StoryController.js';
import { protectMediaAccess } from '../Middleware/mediaAccessMiddleware.js';
import { initSocketServer, resetSocketStateForTests } from '../Services/socketService.js';

const JWT_SECRET = process.env.JWT_KEY || 'MERN_SECRET_KEY_2026';
process.env.JWT_KEY = JWT_SECRET;

function makeObjectId(suffix) {
    return String(suffix).replace(/[^a-f0-9]/gi, 'a').slice(-24).padStart(24, '0');
}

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

function installInMemoryState({ users = [], posts = [], stories = [] } = {}) {
    const notifications = [];

    const origUserFindById = UserModel.findById;
    const origUserFindOne = UserModel.findOne;
    const origUserFind = UserModel.find;
    const origUserFindByIdAndUpdate = UserModel.findByIdAndUpdate;
    const origPostFindById = postModel.findById;
    const origPostFind = postModel.find;
    const origStoryFindById = StoryModel.findById;
    const origStoryFind = StoryModel.find;
    const origStoryUpdateOne = StoryModel.updateOne;
    const origStoryFindByIdAndUpdate = StoryModel.findByIdAndUpdate;
    const origCommentFind = CommentModel.find;
    const origCommentAgg = CommentModel.aggregate;
    const origCommentCount = CommentModel.countDocuments;
    const origNotifFindOne = NotificationModel.findOne;
    const origNotifFindOneAndUpdate = NotificationModel.findOneAndUpdate;
    const origNotifDeleteMany = NotificationModel.deleteMany;
    const origNotifCount = NotificationModel.countDocuments;
    const origConvFind = ConversationModel.find;

    const wrapUser = (u) => {
        if (!u) return null;
        if (!u._doc) u._doc = u;
        u.updateOne = async function (op = {}) {
            if (op.$set) Object.assign(u, op.$set);
            if (op.$push?.followers) u.followers = [...(u.followers || []), op.$push.followers];
            if (op.$push?.following) u.following = [...(u.following || []), op.$push.following];
            if (op.$addToSet?.followers && !(u.followers || []).includes(op.$addToSet.followers)) {
                u.followers = [...(u.followers || []), op.$addToSet.followers];
            }
            if (op.$addToSet?.following && !(u.following || []).includes(op.$addToSet.following)) {
                u.following = [...(u.following || []), op.$addToSet.following];
            }
            if (op.$addToSet?.followRequests && !(u.followRequests || []).includes(op.$addToSet.followRequests)) {
                u.followRequests = [...(u.followRequests || []), op.$addToSet.followRequests];
            }
            if (op.$pull?.followers) {
                u.followers = (u.followers || []).filter((x) => String(x) !== String(op.$pull.followers));
            }
            if (op.$pull?.following) {
                u.following = (u.following || []).filter((x) => String(x) !== String(op.$pull.following));
            }
            if (op.$pull?.followRequests) {
                u.followRequests = (u.followRequests || []).filter((x) => String(x) !== String(op.$pull.followRequests));
            }
        };
        return u;
    };

    users.forEach(wrapUser);

    UserModel.findById = async (id) => users.find((u) => String(u._id) === String(id)) || null;
    UserModel.findOne = async (filter = {}) => {
        if (filter?.$or) {
            return (
                users.find((u) =>
                    filter.$or.some(
                        (cond) =>
                            (cond.email && u.email === cond.email) ||
                            (cond.username && u.username === cond.username)
                    )
                ) || null
            );
        }
        return null;
    };
    UserModel.find = async (filter = {}) => {
        if (filter?._id?.$in) {
            const set = new Set(filter._id.$in.map(String));
            return users.filter((u) => set.has(String(u._id)));
        }
        return users;
    };
    UserModel.findByIdAndUpdate = async (id, op = {}) => {
        const u = users.find((x) => String(x._id) === String(id));
        if (!u) return null;
        if (op.$set) Object.assign(u, op.$set);
        u._doc = { ...u };
        return u;
    };

    postModel.findById = async (id) => posts.find((p) => String(p._id) === String(id)) || null;
    postModel.find = async (filter = {}) => {
        if (filter?.userId) return posts.filter((p) => String(p.userId) === String(filter.userId));
        if (filter?.$or) {
            const fn = filter.$or[0]?.image || filter.$or[1]?.['media.filename'];
            return posts.filter(
                (p) => p.image === fn || (Array.isArray(p.media) && p.media.some((m) => m.filename === fn))
            );
        }
        return posts;
    };

    StoryModel.findById = async (id) => stories.find((s) => String(s._id) === String(id)) || null;
    StoryModel.find = (filter = {}) => {
        let matched = stories;
        if (filter?.filename) {
            matched = stories.filter((s) => s.filename === filter.filename);
        } else if (filter?.expiresAt?.$gt) {
            matched = stories.filter((s) => new Date(s.expiresAt) > filter.expiresAt.$gt);
        } else if (filter?.expiresAt?.$lte) {
            matched = stories.filter((s) => new Date(s.expiresAt) <= filter.expiresAt.$lte);
        }
        const arr = matched.slice();
        arr.sort = async () => matched.slice();
        return arr;
    };
    StoryModel.updateOne = async (filter = {}, op = {}) => {
        const s = stories.find((x) => String(x._id) === String(filter._id));
        if (s && op.$push?.viewers) {
            if (!Array.isArray(s.viewers)) s.viewers = [];
            if (!s.viewers.some((v) => String(v.userId) === String(op.$push.viewers.userId))) {
                s.viewers.push(op.$push.viewers);
            }
        }
        return { modifiedCount: 1 };
    };
    StoryModel.findByIdAndUpdate = async (id, op = {}) => {
        const s = stories.find((x) => String(x._id) === String(id));
        if (!s) return null;
        if (op.$addToSet?.likes && !(s.likes || []).includes(op.$addToSet.likes)) {
            s.likes = [...(s.likes || []), op.$addToSet.likes];
        }
        if (op.$pull?.likes) {
            s.likes = (s.likes || []).filter((x) => String(x) !== String(op.$pull.likes));
        }
        return s;
    };

    CommentModel.find = () => ({ sort: async () => [] });
    CommentModel.aggregate = async () => [];
    CommentModel.countDocuments = async () => 0;

    const matchNotif = (n, filter = {}) =>
        Object.entries(filter).every(([k, v]) => String(n[k] ?? '') === String(v ?? ''));

    NotificationModel.findOne = async (filter = {}) => notifications.find((n) => matchNotif(n, filter)) || null;
    NotificationModel.findOneAndUpdate = async (filter = {}, op = {}) => {
        let existing = notifications.find((n) => matchNotif(n, filter));
        if (!existing && op.$setOnInsert) {
            existing = {
                _id: makeObjectId(`n90${notifications.length + 1}`),
                ...op.$setOnInsert,
                createdAt: new Date(),
                updatedAt: new Date()
            };
            notifications.push(existing);
        }
        return existing;
    };
    NotificationModel.deleteMany = async (filter = {}) => {
        const before = notifications.length;
        for (let i = notifications.length - 1; i >= 0; i -= 1) {
            if (matchNotif(notifications[i], filter)) {
                notifications.splice(i, 1);
            }
        }
        return { deletedCount: before - notifications.length };
    };
    NotificationModel.countDocuments = async (filter = {}) =>
        notifications.filter((n) => matchNotif(n, filter)).length;

    ConversationModel.find = () => ({ sort: async () => [] });

    return {
        notifications,
        restore() {
            UserModel.findById = origUserFindById;
            UserModel.findOne = origUserFindOne;
            UserModel.find = origUserFind;
            UserModel.findByIdAndUpdate = origUserFindByIdAndUpdate;
            postModel.findById = origPostFindById;
            postModel.find = origPostFind;
            StoryModel.findById = origStoryFindById;
            StoryModel.find = origStoryFind;
            StoryModel.updateOne = origStoryUpdateOne;
            StoryModel.findByIdAndUpdate = origStoryFindByIdAndUpdate;
            CommentModel.find = origCommentFind;
            CommentModel.aggregate = origCommentAgg;
            CommentModel.countDocuments = origCommentCount;
            NotificationModel.findOne = origNotifFindOne;
            NotificationModel.findOneAndUpdate = origNotifFindOneAndUpdate;
            NotificationModel.deleteMany = origNotifDeleteMany;
            NotificationModel.countDocuments = origNotifCount;
            ConversationModel.find = origConvFind;
        }
    };
}

describe('Nexora Public & Private Account System (Full Privacy, Follow Requests, Stories & Media Guard)', () => {
    const zeelId = makeObjectId('aa11');
    const mahiId = makeObjectId('bb22');
    const approvedId = makeObjectId('cc33');

    test('Public->Private->Public privacy switching persists across login/logout and cleans stale pending requests', async () => {
        const hash = await bcrypt.hash('ValidPass1!', 4);
        const zeel = {
            _id: zeelId,
            firstname: 'Zeel',
            lastname: 'Patel',
            username: 'zeel_p',
            email: 'zeel@nexora.com',
            password: hash,
            about: 'Photography & code',
            isPrivate: false,
            isDeactivated: false,
            isBanned: false,
            tokenVersion: 0,
            followers: [],
            following: [],
            followRequests: []
        };
        const mahi = {
            _id: mahiId,
            firstname: 'Mahi',
            lastname: 'Shah',
            username: 'mahi_s',
            email: 'mahi@nexora.com',
            isDeactivated: false,
            isBanned: false,
            followers: [],
            following: [],
            followRequests: []
        };

        const db = installInMemoryState({ users: [zeel, mahi] });
        try {
            // Switch to Private
            const privRes = createMockRes();
            await updateUser({ params: { id: zeelId }, userId: zeelId, body: { isPrivate: true } }, privRes);
            assert.equal(privRes.statusCode, 200);
            assert.equal(zeel.isPrivate, true);
            assert.equal(privRes.data.user.isPrivate, true);

            // Persists on loginUser
            const loginRes = createMockRes();
            await loginUser({ body: { email: 'zeel@nexora.com', password: 'ValidPass1!' } }, loginRes);
            assert.equal(loginRes.statusCode, 200);
            assert.equal(loginRes.data.user.isPrivate, true);

            // Send follow request while private
            const reqFollow = createMockRes();
            await followUser({ params: { id: zeelId }, userId: mahiId, body: {} }, reqFollow);
            assert.equal(reqFollow.data.status, 'requested');
            assert.equal(db.notifications.filter((n) => n.type === 'follow_request').length, 1);

            // Switch back to Public -> clears stale followRequests and pending follow_request notification
            const pubRes = createMockRes();
            await updateUser({ params: { id: zeelId }, userId: zeelId, body: { isPrivate: false } }, pubRes);
            assert.equal(pubRes.statusCode, 200);
            assert.equal(zeel.isPrivate, false);
            assert.deepEqual(zeel.followRequests, []);
            assert.equal(db.notifications.filter((n) => n.type === 'follow_request').length, 0);
        } finally {
            db.restore();
        }
    });

    test('Follow Requests lifecycle: send, duplicate prevention, self-follow block, cancel, reject, and accept notifications', async () => {
        const zeel = {
            _id: zeelId,
            firstname: 'Zeel',
            lastname: 'Patel',
            username: 'zeel_p',
            isPrivate: true,
            isDeactivated: false,
            isBanned: false,
            followers: [],
            following: [],
            followRequests: []
        };
        const mahi = {
            _id: mahiId,
            firstname: 'Mahi',
            lastname: 'Shah',
            username: 'mahi_s',
            isPrivate: false,
            isDeactivated: false,
            isBanned: false,
            followers: [],
            following: [],
            followRequests: []
        };

        const db = installInMemoryState({ users: [zeel, mahi] });
        try {
            // Self-follow forbidden
            const selfRes = createMockRes();
            await followUser({ params: { id: mahiId }, userId: mahiId, body: {} }, selfRes);
            assert.equal(selfRes.statusCode, 403);

            // Send request
            const r1 = createMockRes();
            await followUser({ params: { id: zeelId }, userId: mahiId, body: {} }, r1);
            assert.equal(r1.statusCode, 200);
            assert.equal(r1.data.status, 'requested');
            assert.deepEqual(zeel.followRequests, [mahiId]);
            assert.deepEqual(zeel.followers, []);

            // Duplicate follow request does NOT duplicate list or notification
            const rDup = createMockRes();
            await followUser({ params: { id: zeelId }, userId: mahiId, body: {} }, rDup);
            assert.equal(rDup.statusCode, 200);
            assert.equal(rDup.data.alreadyRequested, true);
            assert.deepEqual(zeel.followRequests, [mahiId]);
            assert.equal(db.notifications.filter((n) => n.type === 'follow_request').length, 1);

            // Non-owner cannot inspect follow requests
            const unauthorizedGetReq = createMockRes();
            await getFollowRequests({ params: { id: zeelId }, userId: mahiId }, unauthorizedGetReq);
            assert.equal(unauthorizedGetReq.statusCode, 403);

            // Cancel request via UnFollowUser -> clears request and follow_request notification
            const cancelRes = createMockRes();
            await UnFollowUser({ params: { id: zeelId }, userId: mahiId, body: {} }, cancelRes);
            assert.equal(cancelRes.statusCode, 200);
            assert.equal(cancelRes.data.status, 'cancelled');
            assert.deepEqual(zeel.followRequests, []);
            assert.equal(db.notifications.filter((n) => n.type === 'follow_request').length, 0);

            // Re-request then Reject (non-owner rejected with 403; owner declines cleanly without adding follower)
            await followUser({ params: { id: zeelId }, userId: mahiId, body: {} }, createMockRes());
            const unauthReject = createMockRes();
            await rejectFollowRequest({ params: { id: zeelId }, userId: mahiId, body: { requesterId: mahiId } }, unauthReject);
            assert.equal(unauthReject.statusCode, 403);

            const rejectRes = createMockRes();
            await rejectFollowRequest({ params: { id: zeelId }, userId: zeelId, body: { requesterId: mahiId } }, rejectRes);
            assert.equal(rejectRes.statusCode, 200);
            assert.deepEqual(zeel.followRequests, []);
            assert.deepEqual(zeel.followers, []);
            assert.equal(db.notifications.filter((n) => n.type === 'follow_request').length, 0);

            // Re-request then Accept -> adds follower, sends 'follow' to owner & 'follow_request_accepted' to requester
            await followUser({ params: { id: zeelId }, userId: mahiId, body: {} }, createMockRes());
            const acceptRes = createMockRes();
            await acceptFollowRequest({ params: { id: zeelId }, userId: zeelId, body: { requesterId: mahiId } }, acceptRes);
            assert.equal(acceptRes.statusCode, 200);
            assert.deepEqual(zeel.followRequests, []);
            assert.deepEqual(zeel.followers, [mahiId]);
            assert.deepEqual(mahi.following, [zeelId]);
            assert.equal(db.notifications.filter((n) => n.type === 'follow_request').length, 0);
            assert.equal(db.notifications.filter((n) => n.recipientId === zeelId && n.type === 'follow').length, 1);
            assert.equal(db.notifications.filter((n) => n.recipientId === mahiId && n.type === 'follow_request_accepted').length, 1);
        } finally {
            db.restore();
        }
    });

    test('Private posts, stories, audience settings, comments & direct /images URLs block strangers and allow approved followers', async () => {
        const postId = makeObjectId('p701');
        const privStoryId = makeObjectId('s801');
        const pubFollowersStoryId = makeObjectId('s802');
        const expiredStoryId = makeObjectId('s803');

        const zeel = {
            _id: zeelId,
            firstname: 'Zeel',
            lastname: 'Patel',
            username: 'zeel_p',
            email: 'zeel@nexora.com',
            profilePicture: 'zeel-avatar.png',
            coverPicture: 'zeel-cover.jpg',
            about: 'Private Creator Bio',
            worksAt: 'Hidden Studio',
            livesin: 'Secret City',
            isPrivate: true,
            isDeactivated: false,
            isBanned: false,
            followers: [approvedId],
            following: [],
            followRequests: []
        };
        const mahi = {
            _id: mahiId,
            firstname: 'Mahi',
            lastname: 'Shah',
            username: 'mahi_s',
            isPrivate: false,
            isDeactivated: false,
            isBanned: false,
            followers: [],
            following: [],
            followRequests: [],
            profilePicture: null
        };
        const approved = {
            _id: approvedId,
            firstname: 'Approved',
            lastname: 'Follower',
            username: 'follower_1',
            isPrivate: false,
            isDeactivated: false,
            isBanned: false,
            followers: [],
            following: [zeelId]
        };

        const postDoc = {
            _id: postId,
            userId: zeelId,
            desc: 'Secret gallery photo',
            image: 'nexora-1700000001-aabbccdd11223344.png',
            likes: [],
            createdAt: new Date()
        };
        const privStoryDoc = {
            _id: privStoryId,
            userId: zeelId,
            mediaType: 'image',
            filename: 'nexora-1700000002-11223344aabbccdd.png',
            audience: 'followers',
            caption: 'Private only story',
            likes: [],
            viewers: [],
            createdAt: new Date(),
            expiresAt: new Date(Date.now() + 12 * 3600 * 1000)
        };
        // Public user story with 'followers' audience
        const pubFollowersStory = {
            _id: pubFollowersStoryId,
            userId: mahiId,
            mediaType: 'image',
            filename: 'nexora-1700000003-22334455aabbccdd.png',
            audience: 'followers',
            caption: 'Mahi followers story',
            likes: [],
            viewers: [],
            createdAt: new Date(),
            expiresAt: new Date(Date.now() + 12 * 3600 * 1000)
        };
        const expiredStoryDoc = {
            _id: expiredStoryId,
            userId: zeelId,
            mediaType: 'image',
            filename: 'nexora-1700000004-9988776655443322.png',
            audience: 'followers',
            likes: [],
            viewers: [],
            createdAt: new Date(Date.now() - 30 * 3600 * 1000),
            expiresAt: new Date(Date.now() - 2 * 3600 * 1000)
        };

        const db = installInMemoryState({
            users: [zeel, mahi, approved],
            posts: [postDoc],
            stories: [privStoryDoc, pubFollowersStory, expiredStoryDoc]
        });

        try {
            // 1. Profile checks: stranger gets bio + basic info, NOT sensitive metadata
            const profileStranger = createMockRes();
            await getUser({ params: { id: zeelId }, userId: mahiId }, profileStranger);
            assert.equal(profileStranger.data.isPrivateRestricted, true);
            assert.equal(profileStranger.data.about, 'Private Creator Bio');
            assert.equal(profileStranger.data.profilePicture, 'zeel-avatar.png');
            assert.equal(profileStranger.data.worksAt, undefined);
            assert.equal(profileStranger.data.email, undefined);

            // 2. Non-follower blocked from posts & comments
            const postStranger = createMockRes();
            await getPost({ params: { id: postId }, userId: mahiId }, postStranger);
            assert.equal(postStranger.statusCode, 403);

            const postsListStranger = createMockRes();
            await getUserPosts({ params: { userId: zeelId }, userId: mahiId }, postsListStranger);
            assert.equal(postsListStranger.statusCode, 403);

            const commentsStranger = createMockRes();
            await getPostComments({ params: { postId }, userId: mahiId, query: {} }, commentsStranger);
            assert.equal(commentsStranger.statusCode, 403);

            const writeCommentStranger = createMockRes();
            await createComment({ params: { postId }, userId: mahiId, body: { content: 'Unauthorized comment' } }, writeCommentStranger);
            assert.equal(writeCommentStranger.statusCode, 403);

            const likeStranger = createMockRes();
            await like_dislike_Post({ params: { id: postId }, userId: mahiId }, likeStranger);
            assert.equal(likeStranger.statusCode, 403);

            // 3. Stories: stranger blocked from private story AND public account 'followers' story
            const storyStranger = createMockRes();
            await getStoryById({ params: { id: privStoryId }, userId: mahiId }, storyStranger);
            assert.equal(storyStranger.statusCode, 403);

            const audStoryStranger = createMockRes();
            await getStoryById({ params: { id: pubFollowersStoryId }, userId: approvedId }, audStoryStranger);
            assert.equal(audStoryStranger.statusCode, 403);

            const viewStranger = createMockRes();
            await recordStoryView({ params: { id: privStoryId }, userId: mahiId }, viewStranger);
            assert.equal(viewStranger.statusCode, 403);

            const feedStranger = createMockRes();
            await getActiveStories({ userId: mahiId }, feedStranger);
            assert.equal(feedStranger.statusCode, 200);
            assert.equal(feedStranger.data.stories.some((s) => String(s._id) === privStoryId), false);

            // 4. Approved follower can access post + private story + mediaToken, but still cannot inspect viewers list
            const postFollower = createMockRes();
            await getPost({ params: { id: postId }, userId: approvedId }, postFollower);
            assert.equal(postFollower.statusCode, 200);

            const storyFollower = createMockRes();
            await getStoryById({ params: { id: privStoryId }, userId: approvedId }, storyFollower);
            assert.equal(storyFollower.statusCode, 200);
            assert.ok(storyFollower.data.story.mediaToken);

            const viewersNonOwner = createMockRes();
            await getStoryViewers({ params: { id: privStoryId }, userId: approvedId }, viewersNonOwner);
            assert.equal(viewersNonOwner.statusCode, 403);

            // 5. Direct /images media access guard
            const unauthMediaRes = createMockRes();
            let unauthNext = false;
            await protectMediaAccess({ path: `/${privStoryDoc.filename}`, headers: {}, query: {} }, unauthMediaRes, () => { unauthNext = true; });
            assert.equal(unauthNext, false);
            assert.equal(unauthMediaRes.statusCode, 401);

            const strangerJwt = jwt.sign({ id: mahiId, tokenVersion: 0 }, JWT_SECRET);
            const strangerMediaRes = createMockRes();
            let strangerMediaNext = false;
            await protectMediaAccess(
                { path: `/${postDoc.image}`, headers: { authorization: `Bearer ${strangerJwt}` }, query: {} },
                strangerMediaRes,
                () => { strangerMediaNext = true; }
            );
            assert.equal(strangerMediaNext, false);
            assert.equal(strangerMediaRes.statusCode, 403);

            const approvedToken = storyFollower.data.story.mediaToken;
            const followerMediaRes = createMockRes();
            let followerMediaNext = false;
            await protectMediaAccess(
                { path: `/${privStoryDoc.filename}`, headers: {}, query: { mediaToken: approvedToken } },
                followerMediaRes,
                () => { followerMediaNext = true; }
            );
            assert.equal(followerMediaNext, true);

            // Avatar / cover banner remains accessible even without follower access
            const avatarRes = createMockRes();
            let avatarNext = false;
            await protectMediaAccess({ path: '/zeel-avatar.png', headers: {}, query: {} }, avatarRes, () => { avatarNext = true; });
            assert.equal(avatarNext, true);

            // Expired story remains inaccessible even with signed token
            const expiredMediaRes = createMockRes();
            let expiredNext = false;
            const serializedExpired = serializeStory(expiredStoryDoc, { viewerId: zeelId });
            await protectMediaAccess(
                { path: `/${expiredStoryDoc.filename}`, headers: {}, query: { mediaToken: serializedExpired.mediaToken } },
                expiredMediaRes,
                () => { expiredNext = true; }
            );
            assert.equal(expiredNext, false);
            assert.equal(expiredMediaRes.statusCode, 404);

            // Verified post media token helper
            const enrichedPost = attachAuthorToPost(postDoc, zeel, 0, approvedId);
            assert.ok(enrichedPost.mediaTokens[postDoc.image]);
        } finally {
            db.restore();
        }
    });

    test('Socket.IO presence hides private user online status from non-followers while revealing it to approved followers', async () => {
        resetSocketStateForTests();
        const zeel = {
            _id: zeelId,
            firstname: 'Zeel',
            lastname: 'Patel',
            isPrivate: true,
            followers: [approvedId],
            following: [],
            tokenVersion: 0
        };
        const mahi = {
            _id: mahiId,
            firstname: 'Mahi',
            lastname: 'Shah',
            isPrivate: false,
            followers: [],
            following: [],
            tokenVersion: 0
        };
        const approved = {
            _id: approvedId,
            firstname: 'Approved',
            lastname: 'User',
            isPrivate: false,
            followers: [],
            following: [zeelId],
            tokenVersion: 0
        };

        const db = installInMemoryState({ users: [zeel, mahi, approved] });
        const server = http.createServer();
        initSocketServer(server);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const { port } = server.address();
        const url = `http://127.0.0.1:${port}`;

        const connectClient = (uid) =>
            new Promise((resolve, reject) => {
                const tk = jwt.sign({ id: uid, tokenVersion: 0 }, JWT_SECRET);
                const c = createSocketClient(url, { auth: { token: tk }, transports: ['websocket'], forceNew: true, reconnection: false });
                c.once('connect', () => resolve(c));
                c.once('connect_error', reject);
            });

        let cZeel;
        let cMahi;
        let cApproved;
        try {
            cZeel = await connectClient(zeelId);
            cMahi = await connectClient(mahiId);
            cApproved = await connectClient(approvedId);

            const mahiCheck = await new Promise((resolve) => cMahi.emit('presence:check', { userIds: [zeelId] }, resolve));
            assert.equal(mahiCheck.onlineUserIds.includes(zeelId), false);

            const approvedCheck = await new Promise((resolve) => cApproved.emit('presence:check', { userIds: [zeelId] }, resolve));
            assert.equal(approvedCheck.onlineUserIds.includes(zeelId), true);
        } finally {
            cZeel?.close();
            cMahi?.close();
            cApproved?.close();
            await new Promise((resolve) => server.close(resolve));
            resetSocketStateForTests();
            db.restore();
        }
    });
});
