import postModel, {
    MAX_POST_DESC_LENGTH,
    MAX_POST_IMAGES,
    MAX_POST_VIDEOS,
    normalizePostMedia
} from '../Models/postModel.js';
import mongoose from 'mongoose';
import path from 'path';
import fs from 'fs';
import UserModel from "../Models/userModel.js";
import CommentModel from "../Models/commentModel.js";
import StoryModel from "../Models/storyModel.js";
import { shouldVerifyUserSession } from "../Middleware/authMiddleWare.js";
import {
    upsertEventNotification,
    removeEventNotification,
    cleanupNotificationsForPost
} from "./NotificationController.js";
import {
    IMAGES_DIR,
    VIDEOS_DIR,
    PROTECTED_FILENAMES,
    resolveMediaBaseDir,
    safeCleanupUploadedFile,
    safeCleanupUploadedFiles,
    verifyUploadToken,
    signMediaAccessToken
} from "../Routes/UploadRoute.js";

/**
 * Validates post image filenames before storing.
 * Rejects path traversal, slashes, protocols/external URLs, query params, and unsupported extensions.
 */
export const validatePostImageFilename = (rawImage) => {
    return validatePostMediaFilename(rawImage, 'image', { emptyAllowed: true });
};

/**
 * Validates a post media filename (image or video) before storing.
 * Rejects path traversal, slashes, protocols/external URLs, query params, and unsupported extensions.
 */
export const validatePostMediaFilename = (rawFilename, mediaType = 'image', { emptyAllowed = false } = {}) => {
    if (rawFilename === undefined || rawFilename === null || rawFilename === '') {
        return emptyAllowed
            ? { valid: true, filename: '' }
            : { valid: false, message: `Missing ${mediaType} filename.` };
    }
    if (typeof rawFilename !== 'string') {
        return { valid: false, message: `Invalid ${mediaType} filename format.` };
    }

    const trimmed = rawFilename.trim();
    if (!trimmed) {
        return emptyAllowed
            ? { valid: true, filename: '' }
            : { valid: false, message: `Missing ${mediaType} filename.` };
    }

    if (
        /^https?:\/\//i.test(trimmed) ||
        /^data:/i.test(trimmed) ||
        trimmed.includes('://') ||
        trimmed.startsWith('//')
    ) {
        return { valid: false, message: "External image URLs are not allowed. Please upload an image file." };
    }

    if (
        trimmed.includes('..') ||
        trimmed.includes('/') ||
        trimmed.includes('\\') ||
        trimmed.includes('?') ||
        trimmed.includes('#') ||
        path.basename(trimmed) !== trimmed
    ) {
        return { valid: false, message: `Unsafe ${mediaType} path detected.` };
    }

    const pattern =
        mediaType === 'video'
            ? /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,200}\.(mp4|webm)$/i
            : /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,200}\.(jpg|jpeg|png|webp)$/i;

    if (!pattern.test(trimmed)) {
        return {
            valid: false,
            message:
                mediaType === 'video'
                    ? "Invalid video filename or unsupported format (only MP4, WebM allowed)."
                    : "Invalid image filename or unsupported format (only JPG, JPEG, PNG, WebP allowed)."
        };
    }

    return { valid: true, filename: trimmed };
};

/**
 * Validates and normalizes an array of Module 2.4 post media items.
 * Enforces:
 * - No mixing of image and video in the same post
 * - Max 10 images or max 1 video
 * - Safe server filenames (no traversal/URLs)
 * - Valid upload authorization token bound to requesterId for newly uploaded files
 */
export const validateAndNormalizeMediaPayload = async ({
    rawMedia,
    requesterId,
    allowedExistingFilenames = new Set()
}) => {
    if (!Array.isArray(rawMedia)) {
        return { valid: false, status: 400, message: "Media payload must be an array." };
    }

    if (rawMedia.length === 0) {
        return { valid: true, media: [] };
    }

    const typesSeen = new Set();
    const filenamesSeen = new Set();
    const normalized = [];

    for (let idx = 0; idx < rawMedia.length; idx += 1) {
        const item = rawMedia[idx];
        if (!item || typeof item !== 'object') {
            return { valid: false, status: 400, message: "Invalid media item format." };
        }

        const type = item.type === 'video' ? 'video' : item.type === 'image' ? 'image' : null;
        if (!type) {
            return { valid: false, status: 400, message: "Unsupported media type. Must be image or video." };
        }

        const fnCheck = validatePostMediaFilename(item.filename, type);
        if (!fnCheck.valid) {
            return { valid: false, status: 400, message: fnCheck.message };
        }
        const filename = fnCheck.filename;

        if (filenamesSeen.has(filename)) {
            return { valid: false, status: 400, message: "Duplicate media files in the same post are not allowed." };
        }
        filenamesSeen.add(filename);
        typesSeen.add(type);

        if (typesSeen.size > 1) {
            return { valid: false, status: 400, message: "Cannot mix images and video in the same post." };
        }

        if (!allowedExistingFilenames.has(filename)) {
            const tokenResult = verifyUploadToken({
                filename,
                uploadToken: item.uploadToken,
                requesterId,
                expectedType: type,
                expectedPurpose: 'post_media'
            });
            if (!tokenResult.valid) {
                return {
                    valid: false,
                    status: 403,
                    message: "You are not authorized to attach another user's uploaded media or expired upload token."
                };
            }
        }

        normalized.push({
            type,
            filename,
            mimeType: typeof item.mimeType === 'string' ? item.mimeType.slice(0, 80) : '',
            size: typeof item.size === 'number' && item.size >= 0 ? item.size : 0,
            order: idx
        });
    }

    if (typesSeen.has('image') && normalized.length > MAX_POST_IMAGES) {
        return { valid: false, status: 400, message: `Maximum ${MAX_POST_IMAGES} images allowed per post.` };
    }
    if (typesSeen.has('video') && normalized.length > MAX_POST_VIDEOS) {
        return { valid: false, status: 400, message: `Only ${MAX_POST_VIDEOS} video is allowed per post.` };
    }

    return { valid: true, media: normalized };
};

/**
 * Builds a safe public author object containing only display fields.
 * Never exposes password hashes, email, reset tokens, tokenVersion, or admin flags.
 */
export const buildPublicAuthorSummary = (authorDoc, fallbackUserId = '') => {
    if (!authorDoc || authorDoc.isDeactivated || authorDoc.isBanned) {
        return {
            _id: fallbackUserId || authorDoc?._id || '',
            firstname: 'Unavailable',
            lastname: 'User',
            username: null,
            profilePicture: null,
            isUnavailable: true
        };
    }

    const raw = authorDoc._doc ? authorDoc._doc : authorDoc;
    return {
        _id: raw._id,
        firstname: raw.firstname || '',
        lastname: raw.lastname || '',
        username: raw.username || null,
        profilePicture: raw.profilePicture || null,
        isUnavailable: false
    };
};

export const attachAuthorToPost = (postDoc, authorDoc, overrideCommentsCount = undefined, viewerId = null) => {
    const raw = postDoc?._doc ? { ...postDoc._doc } : { ...postDoc };
    const commentsCount =
        typeof overrideCommentsCount === 'number'
            ? overrideCommentsCount
            : (typeof raw.commentsCount === 'number' ? raw.commentsCount : 0);

    let mediaTokens;
    if (viewerId) {
        const tokenMap = {};
        if (typeof raw.image === 'string' && raw.image.trim()) {
            const fn = raw.image.trim();
            const tk = signMediaAccessToken({ filename: fn, viewerId });
            if (tk) tokenMap[fn] = tk;
        }
        if (Array.isArray(raw.media)) {
            for (const m of raw.media) {
                if (m && typeof m.filename === 'string' && m.filename.trim()) {
                    const fn = m.filename.trim();
                    const tk = signMediaAccessToken({ filename: fn, viewerId });
                    if (tk) tokenMap[fn] = tk;
                }
            }
        }
        if (Object.keys(tokenMap).length > 0) {
            mediaTokens = tokenMap;
        }
    }

    return {
        ...raw,
        commentsCount,
        ...(mediaTokens ? { mediaTokens } : {}),
        author: buildPublicAuthorSummary(authorDoc, raw.userId)
    };
};

/**
 * Batch-enriches an array of posts with public author info and live comment counts (no N+1 queries).
 */
export const enrichPostsWithAuthors = async (posts = [], preloadedAuthorMap = null, viewerId = null) => {
    if (!Array.isArray(posts) || posts.length === 0) return [];

    let authorMap = preloadedAuthorMap;

    if (!authorMap) {
        authorMap = new Map();
        const shouldQuery =
            mongoose.connection?.readyState === 1 ||
            UserModel.find !== mongoose.Model.find;

        if (shouldQuery) {
            const authorIds = [...new Set(posts.map((p) => p?.userId).filter(Boolean).map(String))];
            if (authorIds.length > 0) {
                const authors = await UserModel.find({ _id: { $in: authorIds } });
                for (const a of (authors || [])) {
                    if (a && a._id) {
                        authorMap.set(a._id.toString(), a);
                    }
                }
            }
        }
    }

    let commentCountMap = null;
    const shouldQueryCommentCounts =
        mongoose.connection?.readyState === 1 ||
        CommentModel.aggregate !== mongoose.Model.aggregate;

    if (shouldQueryCommentCounts) {
        const postIds = [...new Set(posts.map((p) => p?._id).filter(Boolean).map(String))];
        if (postIds.length > 0) {
            commentCountMap = new Map();
            const aggregated = await CommentModel.aggregate([
                { $match: { postId: { $in: postIds } } },
                { $group: { _id: '$postId', count: { $sum: 1 } } }
            ]);
            for (const row of (aggregated || [])) {
                if (row && row._id) {
                    commentCountMap.set(row._id.toString(), Number(row.count) || 0);
                }
            }
        }
    }

    return posts.map((post) => {
        const key = post?.userId ? post.userId.toString() : '';
        const postIdKey = post?._id ? post._id.toString() : '';
        const author = authorMap.get(key) || null;
        const countOverride = commentCountMap ? (commentCountMap.get(postIdKey) || 0) : undefined;
        return attachAuthorToPost(post, author, countOverride, viewerId);
    });
};

/**
 * Checks whether a viewer (requesterId) can view content authored by `author`.
 * - Deactivated/banned/deleted authors' content is inaccessible (404).
 * - Private authors' content is restricted to the owner and approved followers (403).
 */
export const canAccessAuthorContent = (author, requesterId) => {
    if (!author || author.isDeactivated || author.isBanned) {
        return { allowed: false, status: 404, message: "Content not found or account unavailable" };
    }

    if (author.isPrivate) {
        const viewerId = requesterId ? requesterId.toString() : null;
        const ownerId = author._id ? author._id.toString() : '';
        const isOwner = Boolean(viewerId && ownerId && viewerId === ownerId);
        const followersList = Array.isArray(author.followers) ? author.followers.map(String) : [];
        const isFollower = Boolean(viewerId && followersList.includes(viewerId));

        if (!isOwner && !isFollower) {
            return {
                allowed: false,
                status: 403,
                message: "This account is private. Follow this user to view their posts."
            };
        }
    }

    return { allowed: true };
};

// Safely remove post media file (image or video) from its configured directory after DB deletion/replacement
export const safeDeletePostMediaFile = async (filename, baseDir = null) => {
    if (!filename || typeof filename !== 'string') {
        return { deleted: false, reason: 'No filename provided' };
    }

    const trimmed = filename.trim();
    if (!trimmed) {
        return { deleted: false, reason: 'Empty filename' };
    }

    // Disallow path traversal, directory separators, and protected default assets
    if (
        trimmed.includes('..') ||
        trimmed.includes('/') ||
        trimmed.includes('\\') ||
        path.basename(trimmed) !== trimmed ||
        PROTECTED_FILENAMES.has(trimmed.toLowerCase())
    ) {
        return { deleted: false, reason: 'Unsafe or protected filename' };
    }

    const targetDir = baseDir || resolveMediaBaseDir(trimmed);
    const resolvedDir = path.resolve(targetDir);
    const resolvedFile = path.resolve(resolvedDir, trimmed);
    if (!resolvedFile.startsWith(resolvedDir + path.sep)) {
        return { deleted: false, reason: 'Resolved path escapes media directory' };
    }

    // Do not unlink if another persisted post still references this exact image or media filename
    if (
        mongoose.connection?.readyState === 1 ||
        postModel.exists !== mongoose.Model.exists
    ) {
        const stillReferenced = await postModel.exists({
            $or: [{ image: trimmed }, { 'media.filename': trimmed }]
        });
        if (stillReferenced) {
            return { deleted: false, reason: 'Media file still referenced by another post' };
        }
    }

    if (
        mongoose.connection?.readyState === 1 ||
        StoryModel.exists !== mongoose.Model.exists
    ) {
        const stillReferencedByStory = await StoryModel.exists({ filename: trimmed });
        if (stillReferencedByStory) {
            return { deleted: false, reason: 'Media file still referenced by an active story' };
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

// Helper to safely roll back newly uploaded image(s)/video if post creation/editing fails
const cleanupFailedUploadIfPresent = async ({
    image,
    uploadToken,
    mediaItems,
    requesterId,
    skipFilenames = new Set()
}) => {
    if (!requesterId) return;

    if (image && uploadToken && !skipFilenames.has(image)) {
        try {
            await safeCleanupUploadedFile({
                filename: image,
                uploadToken,
                requesterId
            });
        } catch (_err) {
            // Best-effort orphan cleanup; never mask the primary validation/DB error
        }
    }

    if (Array.isArray(mediaItems) && mediaItems.length > 0) {
        const rollbackItems = mediaItems.filter(
            (m) => m?.filename && m?.uploadToken && !skipFilenames.has(m.filename)
        );
        if (rollbackItems.length > 0) {
            try {
                await safeCleanupUploadedFiles(rollbackItems, requesterId);
            } catch (_err) {
                // Best-effort orphan cleanup
            }
        }
    }
};

// Create new post (SEC-01 + Module 2.1 + Module 2.4: text, single legacy image, multi-image <=10, or single video)
export const createPost = async (req, res) => {
    const authorId = (req.userId || req.body._id || req.body.userId);
    if (!authorId) {
        return res.status(401).json({ message: "Authentication required" });
    }

    const rawDesc = typeof req.body.desc === 'string' ? req.body.desc.trim() : '';
    const uploadToken = typeof req.body.uploadToken === 'string' ? req.body.uploadToken : null;
    const rawImage = req.body.image;
    const rawMedia = req.body.media;

    // Validate description max length
    if (rawDesc.length > MAX_POST_DESC_LENGTH) {
        await cleanupFailedUploadIfPresent({ image: rawImage, uploadToken, mediaItems: rawMedia, requesterId: authorId });
        return res.status(400).json({
            message: `Post content cannot exceed ${MAX_POST_DESC_LENGTH} characters`
        });
    }

    if (rawMedia !== undefined && typeof rawImage === 'string' && rawImage.trim()) {
        await cleanupFailedUploadIfPresent({ image: rawImage, uploadToken, mediaItems: rawMedia, requesterId: authorId });
        return res.status(400).json({ message: "Provide either legacy image or media array, not both." });
    }

    // Validate legacy image filename if present
    const imageCheck = validatePostImageFilename(rawImage);
    if (!imageCheck.valid) {
        await cleanupFailedUploadIfPresent({ image: rawImage, uploadToken, mediaItems: rawMedia, requesterId: authorId });
        return res.status(400).json({ message: imageCheck.message });
    }
    const cleanImage = imageCheck.filename;

    // Verify legacy upload token or cross-user file theft if applicable
    if (cleanImage) {
        if (uploadToken) {
            const legacyTokenCheck = verifyUploadToken({
                filename: cleanImage,
                uploadToken,
                requesterId: authorId,
                expectedType: 'image'
            });
            if (!legacyTokenCheck.valid) {
                return res.status(403).json({
                    message: "You are not authorized to attach another user's uploaded media or expired upload token."
                });
            }
        } else if (mongoose.connection?.readyState === 1 || postModel.exists !== mongoose.Model.exists) {
            const ownedByOther = await postModel.exists({
                userId: { $ne: authorId.toString() },
                $or: [{ image: cleanImage }, { 'media.filename': cleanImage }]
            });
            if (ownedByOther) {
                return res.status(403).json({
                    message: "You are not authorized to attach another user's uploaded media."
                });
            }
        }
    }

    // Validate Module 2.4 media array if present
    let cleanMedia = [];
    if (rawMedia !== undefined) {
        const mediaCheck = await validateAndNormalizeMediaPayload({
            rawMedia,
            requesterId: authorId
        });
        if (!mediaCheck.valid) {
            await cleanupFailedUploadIfPresent({ mediaItems: rawMedia, requesterId: authorId });
            return res.status(mediaCheck.status || 400).json({ message: mediaCheck.message });
        }
        cleanMedia = mediaCheck.media;
    }

    // Must contain text, legacy image, or media
    if (!rawDesc && !cleanImage && cleanMedia.length === 0) {
        return res.status(400).json({ message: "Post content or image is required" });
    }

    try {
        const newPost = new postModel({
            userId: authorId.toString(),
            desc: rawDesc,
            image: cleanImage,
            media: cleanMedia,
            likes: []
        });

        await newPost.save();

        let authorDoc = null;
        if (shouldVerifyUserSession()) {
            authorDoc = await UserModel.findById(authorId);
        }

        const enrichedPost = authorDoc
            ? attachAuthorToPost(newPost, authorDoc, undefined, authorId)
            : (newPost._doc ? { ...newPost._doc } : newPost);

        return res.status(200).json(enrichedPost);
    } catch (error) {
        await cleanupFailedUploadIfPresent({ image: cleanImage, uploadToken, mediaItems: rawMedia, requesterId: authorId });
        return res.status(500).json({ message: error.message });
    }
};


// Get a post (Module 1.3 & 2.1: Enforces author privacy/deactivation/ban + enriches author)
export const getPost = async (req, res) => {
    const id = req.params.id;
    const requesterId = req.userId || null;

    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(404).json("Post not found");
    }

    try {
        const post = await postModel.findById(id);
        if (!post) {
            return res.status(404).json("Post not found");
        }

        let authorDoc = null;
        if (post.userId && shouldVerifyUserSession()) {
            authorDoc = await UserModel.findById(post.userId);
            const access = canAccessAuthorContent(authorDoc, requesterId);
            if (!access.allowed) {
                return res.status(access.status).json({ message: access.message });
            }
        }

        let liveCommentsCount;
        if (
            mongoose.connection?.readyState === 1 ||
            CommentModel.countDocuments !== mongoose.Model.countDocuments
        ) {
            liveCommentsCount = await CommentModel.countDocuments({ postId: id.toString() });
        }

        return res.status(200).json(attachAuthorToPost(post, authorDoc, liveCommentsCount, requesterId));
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


// Get posts by a specific user (Module 1.3 & 2.1: Enforces privacy/deactivation/ban + enriches author & comment count)
export const getUserPosts = async (req, res) => {
    const targetUserId = req.params.userId;
    const requesterId = req.userId || null;

    try {
        const author = await UserModel.findById(targetUserId);
        const access = canAccessAuthorContent(author, requesterId);
        if (!access.allowed) {
            return res.status(access.status).json({ message: access.message });
        }

        const posts = await postModel.find({ userId: targetUserId });
        const sorted = (posts || []).slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        const preloadedAuthorMap = new Map([[targetUserId.toString(), author]]);
        const enriched = await enrichPostsWithAuthors(sorted, preloadedAuthorMap, requesterId);
        return res.status(200).json(enriched);
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


// Update a Post (SEC-01, Module 2.2 & Module 2.4: Strict owner-only edit, multi-image/video/legacy editing, safe cleanup)
export const updatePost = async (req, res) => {
    const postId = req.params.id;

    if (!mongoose.Types.ObjectId.isValid(postId)) {
        return res.status(404).json("Post not found");
    }

    const requesterId = (req.userId || req.body._id);
    if (!requesterId) {
        return res.status(401).json({ message: "Authentication required" });
    }

    const uploadToken = typeof req.body.uploadToken === 'string' ? req.body.uploadToken : null;
    const rawNewImage = typeof req.body.image === 'string' ? req.body.image : undefined;
    const rawNewMedia = req.body.media;

    try {
        const post = await postModel.findById(postId);
        if (!post) {
            await cleanupFailedUploadIfPresent({ image: rawNewImage, uploadToken, mediaItems: rawNewMedia, requesterId });
            return res.status(404).json("Post not found");
        }

        // Only the post owner can edit their post (admins cannot edit other users' posts)
        const isOwner = post.userId.toString() === requesterId.toString();
        if (!isOwner) {
            await cleanupFailedUploadIfPresent({ image: rawNewImage, uploadToken, mediaItems: rawNewMedia, requesterId });
            return res.status(403).json("Action forbidden: You can only update your own posts");
        }

        const existingDesc = typeof post.desc === 'string' ? post.desc.trim() : '';
        const existingImage = typeof post.image === 'string' ? post.image.trim() : '';
        const existingMediaEntries = normalizePostMedia(post);
        const existingFilenames = new Set(existingMediaEntries.map((m) => m.filename));
        if (existingImage) existingFilenames.add(existingImage);

        let nextDesc = existingDesc;
        const updateData = {};

        if (req.body.desc !== undefined) {
            if (typeof req.body.desc !== 'string') {
                await cleanupFailedUploadIfPresent({
                    image: rawNewImage,
                    uploadToken,
                    mediaItems: rawNewMedia,
                    requesterId,
                    skipFilenames: existingFilenames
                });
                return res.status(400).json({ message: "Post description must be text." });
            }
            const trimmedDesc = req.body.desc.trim();
            if (trimmedDesc.length > MAX_POST_DESC_LENGTH) {
                await cleanupFailedUploadIfPresent({
                    image: rawNewImage,
                    uploadToken,
                    mediaItems: rawNewMedia,
                    requesterId,
                    skipFilenames: existingFilenames
                });
                return res.status(400).json({
                    message: `Post content cannot exceed ${MAX_POST_DESC_LENGTH} characters`
                });
            }
            nextDesc = trimmedDesc;
            updateData.desc = trimmedDesc;
        }

        let nextImage = existingImage;
        let nextMedia = Array.isArray(post.media) ? post.media : [];

        if (rawNewMedia !== undefined) {
            const mediaCheck = await validateAndNormalizeMediaPayload({
                rawMedia: rawNewMedia,
                requesterId,
                allowedExistingFilenames: existingFilenames
            });
            if (!mediaCheck.valid) {
                await cleanupFailedUploadIfPresent({
                    mediaItems: rawNewMedia,
                    requesterId,
                    skipFilenames: existingFilenames
                });
                return res.status(mediaCheck.status || 400).json({ message: mediaCheck.message });
            }
            nextMedia = mediaCheck.media;
            nextImage = '';
            updateData.media = nextMedia;
            updateData.image = '';
        } else if (req.body.removeImage === true || req.body.image === '') {
            nextImage = '';
            nextMedia = [];
            updateData.image = '';
            updateData.media = [];
        } else if (req.body.image !== undefined) {
            const imageCheck = validatePostImageFilename(req.body.image);
            if (!imageCheck.valid) {
                await cleanupFailedUploadIfPresent({
                    image: rawNewImage,
                    uploadToken,
                    requesterId,
                    skipFilenames: existingFilenames
                });
                return res.status(400).json({ message: imageCheck.message });
            }
            if (uploadToken) {
                const tokenResult = verifyUploadToken({
                    filename: imageCheck.filename,
                    uploadToken,
                    requesterId,
                    expectedType: 'image'
                });
                if (!tokenResult.valid) {
                    return res.status(403).json({
                        message: "You are not authorized to attach another user's uploaded media."
                    });
                }
            }
            nextImage = imageCheck.filename;
            nextMedia = [];
            updateData.image = nextImage;
            updateData.media = [];
        }

        // Prevent updates that leave the post completely empty
        if (!nextDesc && !nextImage && nextMedia.length === 0) {
            await cleanupFailedUploadIfPresent({
                image: rawNewImage,
                uploadToken,
                mediaItems: rawNewMedia,
                requesterId,
                skipFilenames: existingFilenames
            });
            return res.status(400).json({
                message: "Post cannot be empty. Provide a caption or keep media attached."
            });
        }

        const editedAt = new Date();
        updateData.isEdited = true;
        updateData.editedAt = editedAt;

        await post.updateOne({ $set: updateData });

        // Compute filenames kept after update, and remove only unreferenced old files AFTER DB succeeds
        const keptFilenames = new Set(nextMedia.map((m) => m.filename));
        if (nextImage) keptFilenames.add(nextImage);

        for (const oldFile of existingFilenames) {
            if (!keptFilenames.has(oldFile)) {
                await safeDeletePostMediaFile(oldFile);
            }
        }

        const rawPost = post._doc ? { ...post._doc } : { ...post };
        const updatedRaw = {
            ...rawPost,
            desc: nextDesc,
            image: nextImage,
            media: nextMedia,
            isEdited: true,
            editedAt
        };

        let authorDoc = null;
        if (shouldVerifyUserSession()) {
            authorDoc = await UserModel.findById(post.userId);
        }

        return res.status(200).json(attachAuthorToPost(updatedRaw, authorDoc, undefined, requesterId));
    } catch (error) {
        await cleanupFailedUploadIfPresent({
            image: rawNewImage,
            uploadToken,
            mediaItems: rawNewMedia,
            requesterId
        });
        return res.status(500).json({ message: error.message });
    }
};


// Delete a post (SEC-01, Module 2.2 & Module 2.4: Owner or verified admin check + post-DB safe media cleanup for all images/video)
export const deletePost = async (req, res) => {
    const id = req.params.id;

    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(404).json("Post not found");
    }

    const requesterId = (req.userId || req.body._id);
    if (!requesterId) {
        return res.status(401).json({ message: "Authentication required" });
    }

    try {
        const post = await postModel.findById(id);
        if (!post) {
            return res.status(404).json("Post not found");
        }

        let isAuthorized = post.userId.toString() === requesterId.toString();
        if (!isAuthorized) {
            const requester = await UserModel.findById(requesterId);
            if (requester && requester.isAdmin === true) {
                isAuthorized = true;
            }
        }

        if (!isAuthorized) {
            return res.status(403).json("Action forbidden: You can only delete your own posts");
        }

        const filesToRemove = new Set(normalizePostMedia(post).map((m) => m.filename));
        if (typeof post.image === 'string' && post.image.trim()) {
            filesToRemove.add(post.image.trim());
        }

        // Delete database record first; only remove media files if DB delete succeeds
        await post.deleteOne();

        for (const filename of filesToRemove) {
            await safeDeletePostMediaFile(filename);
        }

        // Remove deleted post from all users' savedPosts bookmarks
        if (
            mongoose.connection?.readyState === 1 ||
            UserModel.updateMany !== mongoose.Model.updateMany
        ) {
            await UserModel.updateMany(
                { savedPosts: id.toString() },
                { $pull: { savedPosts: id.toString() } }
            );
        }

        // Remove all comments and replies belonging to the deleted post
        if (
            mongoose.connection?.readyState === 1 ||
            CommentModel.deleteMany !== mongoose.Model.deleteMany
        ) {
            await CommentModel.deleteMany({ postId: id.toString() });
        }

        // Clean up notifications referencing the deleted post
        await cleanupNotificationsForPost(id);

        return res.status(200).json({
            message: "Post deleted Successfully!",
            _id: id
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


// Like/Dislike a Post (SEC-01, Module 1.3 & Module 2.3: Atomic MongoDB $addToSet / $pull, zero race duplicates)
export const like_dislike_Post = async (req, res) => {
    const id = req.params.id;

    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(404).json("Post not found");
    }

    const likerId = (req.userId || req.body._id);
    if (!likerId) {
        return res.status(401).json({ message: "Authentication required" });
    }

    try {
        const existingPost = await postModel.findById(id);
        if (!existingPost) {
            return res.status(404).json("Post not found");
        }

        if (existingPost.userId && shouldVerifyUserSession()) {
            const author = await UserModel.findById(existingPost.userId);
            const access = canAccessAuthorContent(author, likerId);
            if (!access.allowed) {
                return res.status(access.status).json({ message: access.message });
            }
        }

        const likerStr = likerId.toString();
        const action = typeof req.body?.action === 'string' ? req.body.action.toLowerCase() : null;

        let updatedPost = null;
        let liked = false;
        let likeNewlyAdded = false;
        let unlikedNow = false;

        if (action === 'like') {
            updatedPost = await postModel.findOneAndUpdate(
                { _id: id, likes: { $ne: likerStr } },
                { $addToSet: { likes: likerStr } },
                { new: true }
            );
            liked = true;
            likeNewlyAdded = Boolean(updatedPost);
        } else if (action === 'unlike') {
            updatedPost = await postModel.findOneAndUpdate(
                { _id: id },
                { $pull: { likes: likerStr } },
                { new: true }
            );
            liked = false;
            unlikedNow = Boolean(updatedPost);
        } else {
            // Atomic CAS toggle: attempt $addToSet only when likerStr is absent
            updatedPost = await postModel.findOneAndUpdate(
                { _id: id, likes: { $ne: likerStr } },
                { $addToSet: { likes: likerStr } },
                { new: true }
            );
            if (updatedPost) {
                liked = true;
                likeNewlyAdded = true;
            } else {
                updatedPost = await postModel.findOneAndUpdate(
                    { _id: id, likes: likerStr },
                    { $pull: { likes: likerStr } },
                    { new: true }
                );
                liked = false;
                unlikedNow = Boolean(updatedPost);
            }
        }

        if (!updatedPost) {
            const refreshed = await postModel.findById(id);
            if (!refreshed) {
                return res.status(404).json("Post not found");
            }
            const refreshedLikes = Array.isArray(refreshed.likes)
                ? [...new Set(refreshed.likes.map(String))]
                : [];
            const currentlyLiked = refreshedLikes.includes(likerStr);
            return res.status(200).json({
                message: currentlyLiked ? "Post liked." : "Post unliked.",
                postId: id,
                liked: currentlyLiked,
                likesCount: refreshedLikes.length,
                likes: refreshedLikes
            });
        }

        if (likeNewlyAdded && existingPost.userId) {
            await upsertEventNotification({
                recipientId: existingPost.userId,
                senderId: likerStr,
                type: 'like',
                postId: id.toString()
            });
        } else if (unlikedNow && existingPost.userId) {
            await removeEventNotification({
                recipientId: existingPost.userId,
                senderId: likerStr,
                type: 'like',
                postId: id.toString()
            });
        }

        const normalizedLikes = Array.isArray(updatedPost.likes)
            ? [...new Set(updatedPost.likes.map(String))]
            : [];

        return res.status(200).json({
            message: liked ? "Post liked." : "Post unliked.",
            postId: id,
            liked,
            likesCount: normalizedLikes.length,
            likes: normalizedLikes
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


// Bookmark / Save a Post (Module 2.3 Part 3)
export const bookmarkPost = async (req, res) => {
    const id = req.params.id;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: "Authentication required" });
    }
    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(404).json({ message: "Post not found" });
    }

    try {
        const post = await postModel.findById(id);
        if (!post) {
            return res.status(404).json({ message: "Post not found" });
        }

        if (post.userId && shouldVerifyUserSession()) {
            const author = await UserModel.findById(post.userId);
            const access = canAccessAuthorContent(author, requesterId);
            if (!access.allowed) {
                return res.status(access.status).json({ message: access.message });
            }
        }

        const updatedUser = await UserModel.findByIdAndUpdate(
            requesterId,
            { $addToSet: { savedPosts: id.toString() } },
            { new: true }
        );

        if (!updatedUser) {
            return res.status(404).json({ message: "User not found" });
        }

        return res.status(200).json({
            message: "Post saved to bookmarks.",
            postId: id.toString(),
            saved: true,
            savedPosts: Array.isArray(updatedUser.savedPosts) ? updatedUser.savedPosts : []
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


// Remove Bookmark (Module 2.3 Part 3)
export const unbookmarkPost = async (req, res) => {
    const id = req.params.id;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: "Authentication required" });
    }
    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(404).json({ message: "Post not found" });
    }

    try {
        const updatedUser = await UserModel.findByIdAndUpdate(
            requesterId,
            { $pull: { savedPosts: id.toString() } },
            { new: true }
        );

        if (!updatedUser) {
            return res.status(404).json({ message: "User not found" });
        }

        return res.status(200).json({
            message: "Post removed from bookmarks.",
            postId: id.toString(),
            saved: false,
            savedPosts: Array.isArray(updatedUser.savedPosts) ? updatedUser.savedPosts : []
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


// Get Authenticated User's Saved Posts (Enforces privacy, deletion & ban/deactivation rules)
export const getSavedPosts = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: "Authentication required" });
    }

    try {
        const user = await UserModel.findById(requesterId);
        if (!user || user.isDeactivated || user.isBanned) {
            return res.status(404).json({ message: "Account not found or unavailable" });
        }

        const savedIds = Array.isArray(user.savedPosts) ? user.savedPosts.map(String) : [];
        const validIds = savedIds.filter((pid) => mongoose.Types.ObjectId.isValid(pid));
        if (validIds.length === 0) {
            return res.status(200).json([]);
        }

        const posts = await postModel.find({ _id: { $in: validIds } });
        if (!posts || posts.length === 0) {
            return res.status(200).json([]);
        }

        const authorMap = new Map();
        const shouldQueryAuthors =
            mongoose.connection?.readyState === 1 ||
            UserModel.find !== mongoose.Model.find;

        if (shouldQueryAuthors) {
            const authorIds = [...new Set(posts.map((p) => p.userId).filter(Boolean).map(String))];
            if (authorIds.length > 0) {
                const authors = await UserModel.find({ _id: { $in: authorIds } });
                for (const a of (authors || [])) {
                    if (a && a._id) {
                        authorMap.set(a._id.toString(), a);
                    }
                }
            }
        }

        const accessiblePosts = posts.filter((post) => {
            if (!shouldQueryAuthors) return true;
            const author = authorMap.get((post.userId || '').toString());
            return canAccessAuthorContent(author, requesterId).allowed;
        });

        // Order most recently bookmarked first (reverse savedIds order)
        const orderIndex = new Map();
        [...savedIds].reverse().forEach((idVal, idx) => orderIndex.set(idVal, idx));
        accessiblePosts.sort(
            (a, b) => (orderIndex.get(a._id.toString()) ?? 999999) - (orderIndex.get(b._id.toString()) ?? 999999)
        );

        const enriched = await enrichPostsWithAuthors(accessiblePosts, authorMap, requesterId);
        return res.status(200).json(enriched);
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


export const parseTimelineCursor = (rawCursor) => {
    if (!rawCursor || typeof rawCursor !== 'string') {
        return { valid: false };
    }
    const parts = rawCursor.trim().split('__');
    if (parts.length !== 2) {
        return { valid: false };
    }
    const date = new Date(parts[0]);
    const id = parts[1];
    if (Number.isNaN(date.getTime()) || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
        return { valid: false };
    }
    return { valid: true, createdAt: date, id };
};

export const encodeTimelineCursor = (post) => {
    const timestamp = post?.createdAt ? new Date(post.createdAt).toISOString() : new Date(0).toISOString();
    return `${timestamp}__${(post?._id || '').toString()}`;
};


// Get timeline Posts (SEC-01, Module 1.3, 2.1 & 2.3: Stable cursor pagination + privacy/ban filtering + batch author enrichment)
export const timeline = async (req, res) => {
    const userId = req.params.id;
    const requesterId = (req.userId || req.body?._id || '').toString();

    if (!mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({ message: "Invalid user ID" });
    }

    if (requesterId && requesterId !== userId.toString()) {
        return res.status(403).json({ message: "Access denied: You can only fetch your own timeline" });
    }

    const query = req.query || {};
    const isPaginatedRequest =
        query.limit !== undefined ||
        query.cursor !== undefined ||
        query.page !== undefined ||
        query.paginated === 'true';

    let parsedCursor = null;
    if (query.cursor !== undefined && query.cursor !== '') {
        const cursorResult = parseTimelineCursor(query.cursor);
        if (!cursorResult.valid) {
            return res.status(400).json({ message: "Invalid pagination cursor" });
        }
        parsedCursor = cursorResult;
    }

    const rawLimit = parseInt(query.limit, 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(25, rawLimit) : 10;

    try {
        const currenUserPosts = await postModel.find({ userId: userId });
        const followingUserPosts = await UserModel.aggregate(
            [
                {
                    $match: {
                        _id: new mongoose.Types.ObjectId(userId)
                    }
                },
                {
                    $lookup: {
                        from: "posts",
                        localField: "following",
                        foreignField: "userId",
                        as: "followingUserPosts"
                    }
                },
                {
                    $project: {
                        followingUserPosts: 1,
                        _id: 0
                    }
                }
            ]
        );

        const followingPostsList = (followingUserPosts && followingUserPosts[0] && followingUserPosts[0].followingUserPosts)
            ? followingUserPosts[0].followingUserPosts
            : [];

        // Combine & deduplicate by _id
        const combinedMap = new Map();
        for (const p of (currenUserPosts || []).concat(followingPostsList)) {
            if (p && p._id) {
                combinedMap.set(p._id.toString(), p);
            }
        }
        let allPosts = Array.from(combinedMap.values());

        const shouldQueryAuthors =
            mongoose.connection?.readyState === 1 ||
            UserModel.find !== mongoose.Model.find;

        const authorMap = new Map();
        if (shouldQueryAuthors && allPosts.length > 0) {
            const authorIds = [...new Set(allPosts.map((p) => p.userId).filter(Boolean).map(String))];
            const authors = await UserModel.find({ _id: { $in: authorIds } });
            for (const a of (authors || [])) {
                if (a && a._id) {
                    authorMap.set(a._id.toString(), a);
                }
            }

            allPosts = allPosts.filter((post) => {
                const authorId = (post.userId || '').toString();
                const author = authorMap.get(authorId);
                if (!author) return false;
                if (!canAccessAuthorContent(author, userId).allowed) return false;

                // Ensure unfollowed accounts never linger in the following feed even if stale data exists
                const isSelf = authorId === userId.toString();
                const requesterAuthorDoc = authorMap.get(userId.toString());
                const isFollowedByRequester = requesterAuthorDoc && Array.isArray(requesterAuthorDoc.following)
                    ? requesterAuthorDoc.following.map(String).includes(authorId)
                    : true;
                const isApprovedFollower =
                    Array.isArray(author.followers) ? author.followers.map(String).includes(userId.toString()) : false;

                return isSelf || isFollowedByRequester || isApprovedFollower;
            });
        }

        // Deterministic descending sort: createdAt desc, then _id desc
        allPosts.sort((a, b) => {
            const diff = new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
            if (diff !== 0) return diff;
            return (b._id || '').toString().localeCompare((a._id || '').toString());
        });

        // Apply strict (createdAt, _id) cursor boundary if requested
        if (parsedCursor) {
            const cursorMs = parsedCursor.createdAt.getTime();
            allPosts = allPosts.filter((post) => {
                const postMs = new Date(post.createdAt || 0).getTime();
                if (postMs < cursorMs) return true;
                if (postMs === cursorMs) {
                    return (post._id || '').toString().localeCompare(parsedCursor.id) < 0;
                }
                return false;
            });
        }

        if (!isPaginatedRequest) {
            const enrichedPosts = await enrichPostsWithAuthors(allPosts, authorMap, userId);
            return res.status(200).json(enrichedPosts);
        }

        const pageItems = allPosts.slice(0, limit);
        const hasMore = allPosts.length > limit;
        const nextCursor =
            hasMore && pageItems.length > 0 ? encodeTimelineCursor(pageItems[pageItems.length - 1]) : null;

        const enrichedPage = await enrichPostsWithAuthors(pageItems, authorMap, userId);
        return res.status(200).json({
            posts: enrichedPage,
            pagination: {
                limit,
                count: enrichedPage.length,
                hasMore,
                nextCursor
            }
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};
