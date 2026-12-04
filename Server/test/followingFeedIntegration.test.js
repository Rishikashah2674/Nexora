import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import UserModel from '../Models/userModel.js';
import postModel from '../Models/postModel.js';
import StoryModel from '../Models/storyModel.js';
import CommentModel from '../Models/commentModel.js';
import NotificationModel from '../Models/notificationModel.js';
import { followUser, UnFollowUser, acceptFollowRequest } from '../Controllers/UserController.js';
import { timeline, getPost, getUserPosts } from '../Controllers/PostController.js';
import { getActiveStories, getStoryById } from '../Controllers/StoryController.js';

function makeObjectId(suffix) {
    return String(suffix).replace(/[^a-f0-9]/gi, 'b').slice(-24).padStart(24, '0');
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

function installFeedSandbox({ users = [], posts = [], stories = [] } = {}) {
    const origUserFindById = UserModel.findById;
    const origUserFind = UserModel.find;
    const origUserAggregate = UserModel.aggregate;
    const origPostFind = postModel.find;
    const origPostFindById = postModel.findById;
    const origStoryFind = StoryModel.find;
    const origStoryFindById = StoryModel.findById;
    const origStoryDeleteMany = StoryModel.deleteMany;
    const origStoryExists = StoryModel.exists;
    const origPostExists = postModel.exists;
    const origCommentAgg = CommentModel.aggregate;
    const origCommentCount = CommentModel.countDocuments;
    const origNotifFindOne = NotificationModel.findOne;
    const origNotifFindOneAndUpdate = NotificationModel.findOneAndUpdate;
    const origNotifDeleteMany = NotificationModel.deleteMany;
    const origNotifCount = NotificationModel.countDocuments;

    users.forEach((u) => {
        u._doc = u;
        u.updateOne = async function (op = {}) {
            if (op.$addToSet?.followers && !u.followers.includes(op.$addToSet.followers)) {
                u.followers.push(op.$addToSet.followers);
            }
            if (op.$addToSet?.following && !u.following.includes(op.$addToSet.following)) {
                u.following.push(op.$addToSet.following);
            }
            if (op.$addToSet?.followRequests && !u.followRequests.includes(op.$addToSet.followRequests)) {
                u.followRequests.push(op.$addToSet.followRequests);
            }
            if (op.$pull?.followers) {
                u.followers = u.followers.filter((x) => String(x) !== String(op.$pull.followers));
            }
            if (op.$pull?.following) {
                u.following = u.following.filter((x) => String(x) !== String(op.$pull.following));
            }
            if (op.$pull?.followRequests) {
                u.followRequests = u.followRequests.filter((x) => String(x) !== String(op.$pull.followRequests));
            }
        };
    });

    UserModel.findById = async (id) => users.find((u) => String(u._id) === String(id)) || null;
    UserModel.find = async (filter = {}) => {
        if (filter?._id?.$in) {
            const set = new Set(filter._id.$in.map(String));
            return users.filter((u) => set.has(String(u._id)));
        }
        return users;
    };
    UserModel.aggregate = async (pipeline = []) => {
        const targetId = String(pipeline?.[0]?.$match?._id || '');
        const viewer = users.find((u) => String(u._id) === targetId);
        const followingIds = new Set((viewer?.following || []).map(String));
        return [
            {
                followingUserPosts: posts.filter((p) => followingIds.has(String(p.userId)))
            }
        ];
    };

    postModel.find = async (filter = {}) => {
        if (filter?.userId) return posts.filter((p) => String(p.userId) === String(filter.userId));
        return posts;
    };
    postModel.findById = async (id) => posts.find((p) => String(p._id) === String(id)) || null;
    postModel.exists = async () => null;

    StoryModel.find = (filter = {}) => {
        let matched = stories;
        if (filter?.expiresAt?.$gt) {
            matched = stories.filter((s) => new Date(s.expiresAt) > filter.expiresAt.$gt);
        } else if (filter?.expiresAt?.$lte) {
            matched = stories.filter((s) => new Date(s.expiresAt) <= filter.expiresAt.$lte);
        }
        const out = matched.slice();
        out.sort = async () => matched.slice();
        return out;
    };
    StoryModel.findById = async (id) => stories.find((s) => String(s._id) === String(id)) || null;
    StoryModel.deleteMany = async (filter = {}) => {
        const ids = new Set((filter?._id?.$in || []).map(String));
        for (let i = stories.length - 1; i >= 0; i -= 1) {
            if (ids.has(String(stories[i]._id))) {
                stories.splice(i, 1);
            }
        }
        return { deletedCount: ids.size };
    };
    StoryModel.exists = async () => null;

    CommentModel.aggregate = async () => [];
    CommentModel.countDocuments = async () => 0;

    NotificationModel.findOne = async () => null;
    NotificationModel.findOneAndUpdate = async (_f, op) => ({ _id: makeObjectId('f900'), ...(op.$setOnInsert || {}) });
    NotificationModel.deleteMany = async () => ({ deletedCount: 0 });
    NotificationModel.countDocuments = async () => 0;

    return {
        restore() {
            UserModel.findById = origUserFindById;
            UserModel.find = origUserFind;
            UserModel.aggregate = origUserAggregate;
            postModel.find = origPostFind;
            postModel.findById = origPostFindById;
            StoryModel.find = origStoryFind;
            StoryModel.findById = origStoryFindById;
            StoryModel.deleteMany = origStoryDeleteMany;
            StoryModel.exists = origStoryExists;
            postModel.exists = origPostExists;
            CommentModel.aggregate = origCommentAgg;
            CommentModel.countDocuments = origCommentCount;
            NotificationModel.findOne = origNotifFindOne;
            NotificationModel.findOneAndUpdate = origNotifFindOneAndUpdate;
            NotificationModel.deleteMany = origNotifDeleteMany;
            NotificationModel.countDocuments = origNotifCount;
        }
    };
}

describe('Nexora Homepage Following Feed & Stories Integration', () => {
    const userAId = makeObjectId('a001');
    const userBPublicId = makeObjectId('b002');
    const userCPrivateId = makeObjectId('c003');
    const userDUnfollowedPublicId = makeObjectId('d004');

    test('Following feed & homepage stories isolate followed, pending-private, unfollowed, and expired content with cursor pagination', async () => {
        const now = Date.now();
        const future = new Date(now + 12 * 3600 * 1000);
        const past = new Date(now - 2 * 3600 * 1000);

        const userA = {
            _id: userAId,
            firstname: 'Mahi',
            lastname: 'Shah',
            username: 'mahi_s',
            isPrivate: false,
            followers: [],
            following: [userBPublicId],
            followRequests: []
        };
        const userBPublic = {
            _id: userBPublicId,
            firstname: 'Aarav',
            lastname: 'Mehta',
            username: 'aarav_m',
            isPrivate: false,
            followers: [userAId],
            following: [],
            followRequests: []
        };
        const userCPrivate = {
            _id: userCPrivateId,
            firstname: 'Zeel',
            lastname: 'Patel',
            username: 'zeel_p',
            isPrivate: true,
            followers: [],
            following: [],
            followRequests: []
        };
        const userDUnfollowed = {
            _id: userDUnfollowedPublicId,
            firstname: 'Rohan',
            lastname: 'K',
            username: 'rohan_k',
            isPrivate: false,
            followers: [],
            following: [],
            followRequests: []
        };

        const posts = [
            { _id: makeObjectId('p101'), userId: userAId, desc: 'My own post', createdAt: new Date(now - 60000), likes: [] },
            { _id: makeObjectId('p102'), userId: userBPublicId, desc: 'Followed text post', createdAt: new Date(now - 120000), likes: [] },
            {
                _id: makeObjectId('p103'),
                userId: userBPublicId,
                desc: 'Followed video post',
                media: [{ type: 'video', filename: 'nexora-1700000100-aaaa1111bbbb2222.mp4', order: 0 }],
                createdAt: new Date(now - 180000),
                likes: []
            },
            { _id: makeObjectId('p104'), userId: userCPrivateId, desc: 'Private post only for followers', createdAt: new Date(now - 30000), likes: [] },
            { _id: makeObjectId('p105'), userId: userDUnfollowedPublicId, desc: 'Unfollowed public post', createdAt: new Date(now - 10000), likes: [] }
        ];

        const stories = [
            {
                _id: makeObjectId('s201'),
                userId: userAId,
                mediaType: 'image',
                filename: 'nexora-1700000201-aaaa1111bbbb2222.png',
                audience: 'public',
                createdAt: new Date(now - 60000),
                expiresAt: future,
                likes: [],
                viewers: []
            },
            {
                _id: makeObjectId('s202'),
                userId: userBPublicId,
                mediaType: 'image',
                filename: 'nexora-1700000202-bbbb2222cccc3333.png',
                audience: 'public',
                createdAt: new Date(now - 90000),
                expiresAt: future,
                likes: [],
                viewers: []
            },
            {
                _id: makeObjectId('s203'),
                userId: userCPrivateId,
                mediaType: 'image',
                filename: 'nexora-1700000203-cccc3333dddd4444.png',
                audience: 'followers',
                createdAt: new Date(now - 30000),
                expiresAt: future,
                likes: [],
                viewers: []
            },
            {
                _id: makeObjectId('s204'),
                userId: userDUnfollowedPublicId,
                mediaType: 'image',
                filename: 'nexora-1700000204-dddd4444eeee5555.png',
                audience: 'public',
                createdAt: new Date(now - 20000),
                expiresAt: future,
                likes: [],
                viewers: []
            },
            {
                _id: makeObjectId('s205'),
                userId: userBPublicId,
                mediaType: 'image',
                filename: 'nexora-1700000205-eeee5555ffff6666.png',
                audience: 'public',
                createdAt: new Date(now - 26 * 3600 * 1000),
                expiresAt: past,
                likes: [],
                viewers: []
            }
        ];

        const db = installFeedSandbox({
            users: [userA, userBPublic, userCPrivate, userDUnfollowed],
            posts,
            stories
        });

        try {
            // 1. User A follows B only -> feed shows A & B newest-first; ignores C (private), D (unfollowed), and expired/story records
            const feedPage1 = createMockRes();
            await timeline({ params: { id: userAId }, userId: userAId, query: { limit: '2' } }, feedPage1);
            assert.equal(feedPage1.statusCode, 200);
            assert.equal(feedPage1.data.posts.length, 2);
            assert.equal(feedPage1.data.posts[0].desc, 'My own post');
            assert.equal(feedPage1.data.posts[1].desc, 'Followed text post');
            assert.equal(feedPage1.data.pagination.hasMore, true);

            const feedPage2 = createMockRes();
            await timeline(
                { params: { id: userAId }, userId: userAId, query: { limit: '2', cursor: feedPage1.data.pagination.nextCursor } },
                feedPage2
            );
            assert.equal(feedPage2.statusCode, 200);
            assert.equal(feedPage2.data.posts.length, 1);
            assert.equal(feedPage2.data.posts[0].desc, 'Followed video post');
            assert.equal(feedPage2.data.pagination.hasMore, false);

            // Homepage Stories (scope=following) shows A + B active stories only (excludes C private, D unfollowed, & expired s205)
            const storiesRes1 = createMockRes();
            await getActiveStories({ userId: userAId, query: { scope: 'following' } }, storiesRes1);
            assert.equal(storiesRes1.statusCode, 200);
            assert.deepEqual(
                storiesRes1.data.groups.map((g) => g.userId),
                [userAId, userBPublicId]
            );

            // 2 & 3. Direct access rules: Unfollowed public D is allowed via direct API; Unfollowed private C is blocked (403)
            const directPublicPost = createMockRes();
            await getPost({ params: { id: posts[4]._id }, userId: userAId }, directPublicPost);
            assert.equal(directPublicPost.statusCode, 200);

            const directPublicStory = createMockRes();
            await getStoryById({ params: { id: stories[3]._id }, userId: userAId }, directPublicStory);
            assert.equal(directPublicStory.statusCode, 200);

            const directPrivatePost = createMockRes();
            await getUserPosts({ params: { userId: userCPrivateId }, userId: userAId }, directPrivatePost);
            assert.equal(directPrivatePost.statusCode, 403);

            const directPrivateStory = createMockRes();
            await getStoryById({ params: { id: stories[2]._id }, userId: userAId }, directPrivateStory);
            assert.equal(directPrivateStory.statusCode, 403);

            // 4. Pending private follow request does NOT grant access to posts or stories
            await followUser({ params: { id: userCPrivateId }, userId: userAId, body: {} }, createMockRes());
            const pendingTimeline = createMockRes();
            await timeline({ params: { id: userAId }, userId: userAId, query: { limit: '10' } }, pendingTimeline);
            assert.equal(pendingTimeline.data.posts.some((p) => String(p.userId) === userCPrivateId), false);

            const pendingStories = createMockRes();
            await getActiveStories({ userId: userAId, query: { scope: 'following' } }, pendingStories);
            assert.equal(pendingStories.data.groups.some((g) => g.userId === userCPrivateId), false);

            const pendingDirectStory = createMockRes();
            await getStoryById({ params: { id: stories[2]._id }, userId: userAId }, pendingDirectStory);
            assert.equal(pendingDirectStory.statusCode, 403);

            // 6. Accept follow request -> C's posts & stories appear immediately in feed without logout/login
            await acceptFollowRequest(
                { params: { id: userCPrivateId }, userId: userCPrivateId, body: { requesterId: userAId } },
                createMockRes()
            );

            const acceptedTimeline = createMockRes();
            await timeline({ params: { id: userAId }, userId: userAId, query: { limit: '10' } }, acceptedTimeline);
            assert.equal(acceptedTimeline.data.posts.some((p) => p.desc === 'Private post only for followers'), true);

            const acceptedStories = createMockRes();
            await getActiveStories({ userId: userAId, query: { scope: 'following' } }, acceptedStories);
            assert.equal(acceptedStories.data.groups.some((g) => g.userId === userCPrivateId), true);

            // 5. Unfollow User C -> immediately removes C's posts & stories from homepage feed and blocks direct access again
            await UnFollowUser({ params: { id: userCPrivateId }, userId: userAId, body: {} }, createMockRes());

            const unfollowedTimeline = createMockRes();
            await timeline({ params: { id: userAId }, userId: userAId, query: { limit: '10' } }, unfollowedTimeline);
            assert.equal(unfollowedTimeline.data.posts.some((p) => String(p.userId) === userCPrivateId), false);

            const unfollowedStories = createMockRes();
            await getActiveStories({ userId: userAId, query: { scope: 'following' } }, unfollowedStories);
            assert.equal(unfollowedStories.data.groups.some((g) => g.userId === userCPrivateId), false);

            const blockedAfterUnfollow = createMockRes();
            await getStoryById({ params: { id: stories[2]._id }, userId: userAId }, blockedAfterUnfollow);
            assert.equal(blockedAfterUnfollow.statusCode, 403);
        } finally {
            db.restore();
        }
    });
});
