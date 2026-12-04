import mongoose from 'mongoose';
import path from 'path';
import fs from 'fs';
import StoryModel, {
    STORY_MEDIA_TYPES,
    STORY_AUDIENCES,
    STORY_TTL_MS,
    MAX_STORY_CAPTION_LENGTH
} from '../Models/storyModel.js';
import postModel from '../Models/postModel.js';
import UserModel from '../Models/userModel.js';
import { shouldVerifyUserSession } from '../Middleware/authMiddleWare.js';
import {
    validatePostMediaFilename,
    buildPublicAuthorSummary,
    canAccessAuthorContent
} from './PostController.js';
import {
    upsertEventNotification,
    removeEventNotification,
    cleanupNotificationsForStory
} from './NotificationController.js';
import {
    PROTECTED_FILENAMES,
    resolveMediaBaseDir,
    safeCleanupUploadedFile,
    verifyUploadToken,
    validateImageMagicBytes,
    signMediaAccessToken
} from '../Routes/UploadRoute.js';

export const isStoryExpired = (storyDoc, now = new Date()) => {
    if (!storyDoc) return true;
    const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();

    if (storyDoc.expiresAt) {
        const expMs = new Date(storyDoc.expiresAt).getTime();
        if (!Number.isNaN(expMs)) {
            return expMs <= nowMs;
        }
    }

    if (storyDoc.createdAt) {
        const createdMs = new Date(storyDoc.createdAt).getTime();
        if (!Number.isNaN(createdMs)) {
            return createdMs + STORY_TTL_MS <= nowMs;
        }
    }

    return true;
};

/**
 * Safely deletes a story media file only if:
 * - Not a protected default asset
 * - Safely inside IMAGES_DIR or VIDEOS_DIR
 * - Not referenced by any normal Post
 * - Not referenced by any other active Story
 */
export const safeDeleteStoryMediaFile = async ({
    filename,
    mediaType = null,
    excludeStoryId = null,
    baseDir = null
}) => {
    if (!filename || typeof filename !== 'string') {
        return { deleted: false, reason: 'No filename provided' };
    }

    const trimmed = filename.trim();
    if (
        !trimmed ||
        trimmed.includes('..') ||
        trimmed.includes('/') ||
        trimmed.includes('\\') ||
        path.basename(trimmed) !== trimmed ||
        PROTECTED_FILENAMES.has(trimmed.toLowerCase())
    ) {
        return { deleted: false, reason: 'Unsafe or protected filename' };
    }

    const targetDir = baseDir || resolveMediaBaseDir(trimmed, mediaType);
    const resolvedDir = path.resolve(targetDir);
    const resolvedFile = path.resolve(resolvedDir, trimmed);
    if (!resolvedFile.startsWith(resolvedDir + path.sep)) {
        return { deleted: false, reason: 'Resolved path escapes media directory' };
    }

    // Never delete media that belongs to a normal post
    if (
        mongoose.connection?.readyState === 1 ||
        postModel.exists !== mongoose.Model.exists
    ) {
        const referencedByPost = await postModel.exists({
            $or: [{ image: trimmed }, { 'media.filename': trimmed }]
        });
        if (referencedByPost) {
            return { deleted: false, reason: 'Media file is referenced by a post' };
        }
    }

    // Never delete media still referenced by another story
    if (
        mongoose.connection?.readyState === 1 ||
        StoryModel.exists !== mongoose.Model.exists
    ) {
        const storyFilter = { filename: trimmed };
        if (excludeStoryId) {
            storyFilter._id = { $ne: excludeStoryId.toString() };
        }
        const referencedByStory = await StoryModel.exists(storyFilter);
        if (referencedByStory) {
            return { deleted: false, reason: 'Media file is referenced by another story' };
        }
    }

    try {
        await fs.promises.unlink(resolvedFile);
        return { deleted: true, filename: trimmed };
    } catch (err) {
        if (err.code === 'ENOENT') {
            return { deleted: false, missing: true, filename: trimmed };
        }
        return { deleted: false, reason: err.message };
    }
};

/**
 * Deletes expired stories (>= 24h old) and safely cleans up their orphaned media & notifications.
 */
export const cleanupExpiredStories = async (now = new Date(), { baseDir = null } = {}) => {
    const isActiveStore =
        mongoose.connection?.readyState === 1 ||
        StoryModel.find !== mongoose.Model.find;
    if (!isActiveStore) {
        return { cleanedCount: 0 };
    }

    try {
        const expiredStories = await StoryModel.find({
            expiresAt: { $lte: now }
        });

        const trulyExpired = (expiredStories || []).filter((s) => isStoryExpired(s, now));
        if (trulyExpired.length === 0) {
            return { cleanedCount: 0 };
        }

        const expiredIds = [];
        for (const s of trulyExpired) {
            const idStr = s?._id ? s._id.toString() : '';
            if (idStr) expiredIds.push(idStr);

            if (idStr) {
                await cleanupNotificationsForStory(idStr);
            }
            if (s?.filename) {
                await safeDeleteStoryMediaFile({
                    filename: s.filename,
                    mediaType: s.mediaType || null,
                    excludeStoryId: idStr || null,
                    baseDir
                });
            }
        }

        if (
            expiredIds.length > 0 &&
            (mongoose.connection?.readyState === 1 || StoryModel.deleteMany !== mongoose.Model.deleteMany)
        ) {
            await StoryModel.deleteMany({ _id: { $in: expiredIds } });
        }

        return { cleanedCount: expiredIds.length };
    } catch (_err) {
        return { cleanedCount: 0 };
    }
};

const batchFetchUsersMap = async (userIds = []) => {
    const userMap = new Map();
    const cleanIds = [...new Set(userIds.filter(Boolean).map(String))];
    if (cleanIds.length === 0) return userMap;

    const shouldQuery =
        mongoose.connection?.readyState === 1 ||
        UserModel.find !== mongoose.Model.find;
    if (!shouldQuery) return userMap;

    const queryIds =
        mongoose.connection?.readyState === 1
            ? cleanIds.filter((id) => mongoose.Types.ObjectId.isValid(id))
            : cleanIds;
    if (queryIds.length === 0) return userMap;

    const users = await UserModel.find({ _id: { $in: queryIds } });
    for (const u of (users || [])) {
        if (u && u._id) {
            userMap.set(u._id.toString(), u);
        }
    }
    return userMap;
};

export const canAccessStoryContent = (storyDoc, authorDoc, requesterId) => {
    if (!storyDoc || isStoryExpired(storyDoc, new Date())) {
        return { allowed: false, status: 404, message: 'Story has expired' };
    }

    if (authorDoc || shouldVerifyUserSession()) {
        const authorAccess = canAccessAuthorContent(authorDoc, requesterId);
        if (!authorAccess.allowed) {
            return {
                allowed: false,
                status: authorAccess.status,
                message:
                    authorAccess.status === 403
                        ? 'This account is private. Follow this user to view their stories.'
                        : authorAccess.message
            };
        }
    }

    const audience = storyDoc.audience === 'followers' ? 'followers' : 'public';
    if (audience === 'followers') {
        const viewerId = requesterId ? requesterId.toString() : null;
        const ownerId = authorDoc?._id
            ? authorDoc._id.toString()
            : storyDoc.userId
            ? storyDoc.userId.toString()
            : '';
        const isOwner = Boolean(viewerId && ownerId && viewerId === ownerId);
        const followersList = Array.isArray(authorDoc?.followers) ? authorDoc.followers.map(String) : [];
        const isFollower = Boolean(viewerId && followersList.includes(viewerId));

        if (!isOwner && !isFollower) {
            return {
                allowed: false,
                status: 403,
                message: 'This story is visible to approved followers only.'
            };
        }
    }

    return { allowed: true };
};

export const serializeStory = (storyDoc, { viewerId = null, userMap = new Map() } = {}) => {
    const raw = storyDoc?._doc ? { ...storyDoc._doc } : { ...storyDoc };
    const ownerId = raw.userId ? raw.userId.toString() : '';
    const viewerStr = viewerId ? viewerId.toString() : '';
    const isOwner = Boolean(viewerStr && ownerId && viewerStr === ownerId);

    const likesArr = Array.isArray(raw.likes) ? raw.likes.map(String) : [];
    const viewersArr = Array.isArray(raw.viewers) ? raw.viewers : [];
    const hasViewed = isOwner
        ? true
        : Boolean(viewerStr && viewersArr.some((v) => String(v?.userId || v) === viewerStr));

    const authorDoc = userMap.get(ownerId) || null;
    const filename = raw.filename || '';
    const mediaToken = viewerStr && filename ? signMediaAccessToken({ filename, viewerId: viewerStr }) : null;
    const audience = authorDoc?.isPrivate || raw.audience === 'followers' ? 'followers' : 'public';

    const base = {
        _id: raw._id,
        userId: ownerId,
        mediaType: raw.mediaType || 'image',
        filename,
        ...(mediaToken ? { mediaToken } : {}),
        audience,
        mimeType: raw.mimeType || '',
        size: typeof raw.size === 'number' ? raw.size : 0,
        caption: raw.caption || '',
        likesCount: likesArr.length,
        isLikedByCurrentUser: Boolean(viewerStr && likesArr.includes(viewerStr)),
        hasViewed,
        createdAt: raw.createdAt || null,
        expiresAt: raw.expiresAt || null,
        author: buildPublicAuthorSummary(authorDoc, ownerId)
    };

    // Viewer identities & counts are restricted strictly to the story owner
    if (isOwner) {
        const viewers = viewersArr
            .filter((v) => v && v.userId)
            .map((v) => {
                const vId = v.userId.toString();
                return {
                    userId: vId,
                    viewedAt: v.viewedAt || null,
                    user: buildPublicAuthorSummary(userMap.get(vId) || null, vId)
                };
            });
        base.viewersCount = viewers.length;
        base.viewers = viewers;
    }

    return base;
};

// POST /story - Create a new ephemeral 24-hour story (never creates a Post)
export const createStory = async (req, res) => {
    const authorId = req.userId;
    if (!authorId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const mediaType = req.body?.mediaType === 'video'
        ? 'video'
        : req.body?.mediaType === 'image'
        ? 'image'
        : null;
    const rawFilename = req.body?.filename;
    const uploadToken = typeof req.body?.uploadToken === 'string' ? req.body.uploadToken : null;
    const rawCaption = typeof req.body?.caption === 'string' ? req.body.caption.trim() : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.slice(0, 80) : '';
    const size = typeof req.body?.size === 'number' && req.body.size >= 0 ? req.body.size : 0;

    const rollbackUpload = async () => {
        if (rawFilename && uploadToken) {
            try {
                await safeCleanupUploadedFile({
                    filename: rawFilename,
                    uploadToken,
                    requesterId: authorId,
                    mediaType
                });
            } catch (_err) {
                // Best-effort cleanup
            }
        }
    };

    if (!mediaType || !STORY_MEDIA_TYPES.includes(mediaType)) {
        await rollbackUpload();
        return res.status(400).json({ message: 'Story mediaType must be image or video.' });
    }

    if (rawCaption.length > MAX_STORY_CAPTION_LENGTH) {
        await rollbackUpload();
        return res.status(400).json({
            message: `Story caption cannot exceed ${MAX_STORY_CAPTION_LENGTH} characters.`
        });
    }

    const fnCheck = validatePostMediaFilename(rawFilename, mediaType);
    if (!fnCheck.valid) {
        await rollbackUpload();
        return res.status(400).json({ message: fnCheck.message });
    }
    const cleanFilename = fnCheck.filename;

    const tokenResult = verifyUploadToken({
        filename: cleanFilename,
        uploadToken,
        requesterId: authorId,
        expectedType: mediaType,
        expectedPurpose: 'story_media'
    });
    if (!tokenResult.valid) {
        return res.status(403).json({
            message: tokenResult.reason || 'Unauthorized story media upload token.'
        });
    }

    // Verify image file magic bytes if file is present on disk
    if (mediaType === 'image') {
        const resolvedDir = path.resolve(resolveMediaBaseDir(cleanFilename, 'image'));
        const resolvedFile = path.resolve(resolvedDir, cleanFilename);
        if (resolvedFile.startsWith(resolvedDir + path.sep) && fs.existsSync(resolvedFile)) {
            const magicCheck = await validateImageMagicBytes(resolvedFile, mimeType || null);
            if (!magicCheck.valid) {
                await rollbackUpload();
                return res.status(400).json({ message: magicCheck.message });
            }
        }
    }

    try {
        const requestedAudience =
            typeof req.body?.audience === 'string' && STORY_AUDIENCES.includes(req.body.audience.trim())
                ? req.body.audience.trim()
                : 'public';

        const userMap = await batchFetchUsersMap([authorId.toString()]);
        const creatorDoc = userMap.get(authorId.toString()) || null;
        if (shouldVerifyUserSession() && (!creatorDoc || creatorDoc.isDeactivated || creatorDoc.isBanned)) {
            await rollbackUpload();
            return res.status(403).json({ message: 'Access Denied: Account is inactive or banned' });
        }

        // Private accounts always restrict stories to approved followers
        const effectiveAudience = creatorDoc?.isPrivate ? 'followers' : requestedAudience;

        const nowMs = Date.now();
        const expiresAt = new Date(nowMs + STORY_TTL_MS);

        const newStory = new StoryModel({
            userId: authorId.toString(),
            mediaType,
            filename: cleanFilename,
            mimeType,
            size,
            caption: rawCaption,
            audience: effectiveAudience,
            expiresAt,
            likes: [],
            viewers: []
        });

        await newStory.save();

        const serialized = serializeStory(newStory, { viewerId: authorId, userMap });
        return res.status(201).json({ story: serialized });
    } catch (error) {
        await rollbackUpload();
        return res.status(500).json({ message: error.message });
    }
};

// GET /story - List active non-expired stories visible to the authenticated user, grouped by user
export const getActiveStories = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const now = new Date();
        await cleanupExpiredStories(now);

        const q = StoryModel.find({ expiresAt: { $gt: now } });
        const rawStories = await (q && typeof q.sort === 'function' ? q.sort({ createdAt: 1 }) : q);

        const activeRaw = (rawStories || []).filter((s) => !isStoryExpired(s, now));
        if (activeRaw.length === 0) {
            return res.status(200).json({ stories: [], groups: [] });
        }

        const requesterStr = requesterId.toString();
        const scope = typeof req.query?.scope === 'string' ? req.query.scope.trim().toLowerCase() : '';
        const isFollowingScope = scope === 'following';

        let requesterDoc = null;
        if (
            isFollowingScope &&
            (mongoose.connection?.readyState === 1 || UserModel.findById !== mongoose.Model.findById)
        ) {
            requesterDoc = await UserModel.findById(requesterStr);
            if (shouldVerifyUserSession() && (!requesterDoc || requesterDoc.isDeactivated || requesterDoc.isBanned)) {
                return res.status(403).json({ message: 'Access Denied: Account is inactive or banned' });
            }
        }
        const followingSet = new Set(
            Array.isArray(requesterDoc?.following) ? requesterDoc.following.map(String) : []
        );

        const userIdsToFetch = [];
        for (const s of activeRaw) {
            if (s?.userId) userIdsToFetch.push(s.userId.toString());
            if (String(s?.userId) === requesterStr && Array.isArray(s.viewers)) {
                for (const v of s.viewers) {
                    if (v?.userId) userIdsToFetch.push(v.userId.toString());
                }
            }
        }

        const userMap = await batchFetchUsersMap(userIdsToFetch);

        const visibleStories = [];
        const groupsMap = new Map();

        for (const storyDoc of activeRaw) {
            const ownerId = storyDoc?.userId ? storyDoc.userId.toString() : '';
            if (!ownerId) continue;

            const authorDoc = userMap.get(ownerId) || null;

            if (isFollowingScope) {
                const isSelf = ownerId === requesterStr;
                const isFollowedViaRequester = followingSet.has(ownerId);
                const isFollowedViaAuthorFallback =
                    !requesterDoc &&
                    Array.isArray(authorDoc?.followers) &&
                    authorDoc.followers.map(String).includes(requesterStr);
                if (!isSelf && !isFollowedViaRequester && !isFollowedViaAuthorFallback) {
                    continue;
                }
            }

            const access = canAccessStoryContent(storyDoc, authorDoc, requesterId);
            if (!access.allowed) continue;

            const serialized = serializeStory(storyDoc, { viewerId: requesterId, userMap });
            visibleStories.push(serialized);

            if (!groupsMap.has(ownerId)) {
                groupsMap.set(ownerId, {
                    userId: ownerId,
                    owner: serialized.author,
                    stories: [],
                    hasUnviewed: false,
                    latestCreatedAt: serialized.createdAt
                });
            }

            const group = groupsMap.get(ownerId);
            group.stories.push(serialized);
            if (!serialized.hasViewed) {
                group.hasUnviewed = true;
            }
            if (
                serialized.createdAt &&
                (!group.latestCreatedAt || new Date(serialized.createdAt) > new Date(group.latestCreatedAt))
            ) {
                group.latestCreatedAt = serialized.createdAt;
            }
        }

        const groups = Array.from(groupsMap.values()).sort((a, b) => {
            if (a.userId === requesterStr) return -1;
            if (b.userId === requesterStr) return 1;
            return new Date(b.latestCreatedAt || 0).getTime() - new Date(a.latestCreatedAt || 0).getTime();
        });

        return res.status(200).json({ stories: visibleStories, groups });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

const loadAuthorizedActiveStory = async (storyId, requesterId) => {
    if (!mongoose.Types.ObjectId.isValid(storyId)) {
        return { ok: false, status: 400, message: 'Invalid story ID' };
    }

    const story = await StoryModel.findById(storyId);
    if (!story) {
        return { ok: false, status: 404, message: 'Story not found' };
    }

    if (isStoryExpired(story, new Date())) {
        await cleanupExpiredStories(new Date());
        return { ok: false, status: 404, message: 'Story has expired' };
    }

    const ownerId = story.userId ? story.userId.toString() : '';
    const userIds = [ownerId];
    if (String(requesterId) === ownerId && Array.isArray(story.viewers)) {
        for (const v of story.viewers) {
            if (v?.userId) userIds.push(v.userId.toString());
        }
    }

    const userMap = await batchFetchUsersMap(userIds);
    const authorDoc = userMap.get(ownerId) || null;
    const access = canAccessStoryContent(story, authorDoc, requesterId);
    if (!access.allowed) {
        return {
            ok: false,
            status: access.status,
            message: access.message
        };
    }

    return { ok: true, story, ownerId, authorDoc, userMap };
};

// GET /story/:id
export const getStoryById = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const loaded = await loadAuthorizedActiveStory(req.params.id, requesterId);
        if (!loaded.ok) {
            return res.status(loaded.status).json({ message: loaded.message });
        }

        const serialized = serializeStory(loaded.story, {
            viewerId: requesterId,
            userMap: loaded.userMap
        });
        return res.status(200).json({ story: serialized });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// POST /story/:id/view - Record authenticated user view (idempotent, never records owner self-view)
export const recordStoryView = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const loaded = await loadAuthorizedActiveStory(req.params.id, requesterId);
        if (!loaded.ok) {
            return res.status(loaded.status).json({ message: loaded.message });
        }

        const { story, ownerId } = loaded;
        const requesterStr = requesterId.toString();

        if (requesterStr !== ownerId) {
            const existingViewers = Array.isArray(story.viewers) ? story.viewers : [];
            const alreadyViewed = existingViewers.some((v) => String(v?.userId) === requesterStr);

            if (!alreadyViewed) {
                const viewedAt = new Date();
                if (
                    mongoose.connection?.readyState === 1 ||
                    StoryModel.updateOne !== mongoose.Model.updateOne
                ) {
                    await StoryModel.updateOne(
                        { _id: story._id, 'viewers.userId': { $ne: requesterStr } },
                        { $push: { viewers: { userId: requesterStr, viewedAt } } }
                    );
                    if (!Array.isArray(story.viewers)) story.viewers = [];
                    if (!story.viewers.some((v) => String(v?.userId) === requesterStr)) {
                        story.viewers.push({ userId: requesterStr, viewedAt });
                    }
                } else {
                    if (!Array.isArray(story.viewers)) story.viewers = [];
                    story.viewers.push({ userId: requesterStr, viewedAt });
                    if (typeof story.save === 'function') {
                        await story.save();
                    }
                }
            }
        }

        return res.status(200).json({
            storyId: story._id.toString(),
            hasViewed: true
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// GET /story/:id/viewers - Story owner only
export const getStoryViewers = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const loaded = await loadAuthorizedActiveStory(req.params.id, requesterId);
        if (!loaded.ok) {
            return res.status(loaded.status).json({ message: loaded.message });
        }

        const { story, ownerId, userMap } = loaded;
        if (String(requesterId) !== ownerId) {
            return res.status(403).json({
                message: 'Access denied: Only the story owner can inspect viewers.'
            });
        }

        const serialized = serializeStory(story, { viewerId: requesterId, userMap });
        return res.status(200).json({
            storyId: story._id.toString(),
            viewersCount: serialized.viewersCount || 0,
            viewers: serialized.viewers || []
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// PUT /story/:id/like - Like or unlike an active story with dedicated 'story_like' notification
export const toggleStoryLike = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const loaded = await loadAuthorizedActiveStory(req.params.id, requesterId);
        if (!loaded.ok) {
            return res.status(loaded.status).json({ message: loaded.message });
        }

        const { story, ownerId, userMap } = loaded;
        const requesterStr = requesterId.toString();
        const likes = Array.isArray(story.likes) ? story.likes.map(String) : [];
        const alreadyLiked = likes.includes(requesterStr);

        let updatedDoc = story;
        if (
            mongoose.connection?.readyState === 1 ||
            StoryModel.findByIdAndUpdate !== mongoose.Model.findByIdAndUpdate
        ) {
            const updateOp = alreadyLiked
                ? { $pull: { likes: requesterStr } }
                : { $addToSet: { likes: requesterStr } };
            updatedDoc = (await StoryModel.findByIdAndUpdate(story._id, updateOp, { new: true })) || story;
        } else {
            story.likes = alreadyLiked
                ? likes.filter((id) => id !== requesterStr)
                : [...likes, requesterStr];
            if (typeof story.save === 'function') {
                await story.save();
            }
        }

        if (alreadyLiked) {
            await removeEventNotification({
                recipientId: ownerId,
                senderId: requesterStr,
                type: 'story_like',
                storyId: story._id.toString()
            });
        } else {
            await upsertEventNotification({
                recipientId: ownerId,
                senderId: requesterStr,
                type: 'story_like',
                storyId: story._id.toString(),
                message: 'liked your story'
            });
        }

        const serialized = serializeStory(updatedDoc, { viewerId: requesterId, userMap });
        return res.status(200).json({
            liked: !alreadyLiked,
            story: serialized
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// DELETE /story/:id - Delete a story (strictly verified story owner only)
export const deleteStory = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const storyId = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(storyId)) {
        return res.status(400).json({ message: 'Invalid story ID' });
    }

    try {
        const story = await StoryModel.findById(storyId);
        if (!story) {
            return res.status(404).json({ message: 'Story not found' });
        }

        if (String(story.userId) !== String(requesterId)) {
            return res.status(403).json({
                message: 'Access denied: You can only delete your own stories.'
            });
        }

        await cleanupNotificationsForStory(storyId);

        if (
            mongoose.connection?.readyState === 1 ||
            StoryModel.deleteOne !== mongoose.Model.deleteOne
        ) {
            await StoryModel.deleteOne({ _id: story._id });
        } else if (typeof story.deleteOne === 'function') {
            await story.deleteOne();
        }

        if (story.filename) {
            await safeDeleteStoryMediaFile({
                filename: story.filename,
                mediaType: story.mediaType || null,
                excludeStoryId: storyId
            });
        }

        return res.status(200).json({
            message: 'Story deleted successfully',
            storyId: storyId.toString()
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};
