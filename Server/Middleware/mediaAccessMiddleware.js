import path from 'path';
import mongoose from 'mongoose';
import postModel from '../Models/postModel.js';
import StoryModel from '../Models/storyModel.js';
import UserModel from '../Models/userModel.js';
import { verifyTokenAndSession, shouldVerifyUserSession } from '../Middleware/authMiddleWare.js';
import { PROTECTED_FILENAMES, verifyMediaAccessToken } from '../Routes/UploadRoute.js';
import { canAccessAuthorContent } from '../Controllers/PostController.js';
import { canAccessStoryContent, isStoryExpired } from '../Controllers/StoryController.js';

const resolveMediaRequesterId = async (req) => {
    const authHeader = req.headers?.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        if (token) {
            try {
                const result = await verifyTokenAndSession(token);
                if (result.valid && result.decoded?.id) {
                    return result.decoded.id.toString();
                }
            } catch (_err) {
                return null;
            }
        }
    }

    const queryMediaToken = req.query?.mediaToken;
    const rawPath = (req.path || '').replace(/^\/+/, '');
    let filename = rawPath;
    try {
        filename = decodeURIComponent(rawPath);
    } catch (_err) {
        filename = rawPath;
    }

    if (queryMediaToken && filename) {
        const tokenCheck = verifyMediaAccessToken({
            filename,
            mediaToken: queryMediaToken
        });
        if (tokenCheck.valid && tokenCheck.viewerId) {
            if (shouldVerifyUserSession()) {
                const viewerUser = await UserModel.findById(tokenCheck.viewerId);
                if (!viewerUser || viewerUser.isBanned || viewerUser.isDeactivated) {
                    return null;
                }
            }
            return tokenCheck.viewerId.toString();
        }
    }

    return null;
};

/**
 * Guards `/images` and `/videos` endpoints so private-account posts/stories,
 * followers-only stories, and expired stories cannot be fetched via direct URLs
 * without valid authorization.
 */
export const protectMediaAccess = async (req, res, next) => {
    try {
        const rawPath = (req.path || '').replace(/^\/+/, '');
        if (!rawPath) return next();

        let filename;
        try {
            filename = decodeURIComponent(rawPath).trim();
        } catch (_err) {
            return res.status(400).json({ message: 'Invalid media filename' });
        }

        if (!filename || filename.includes('..') || filename.includes('/') || filename.includes('\\') || path.basename(filename) !== filename) {
            return next();
        }

        if (PROTECTED_FILENAMES.has(filename.toLowerCase())) {
            return next();
        }

        const isStoreActive =
            mongoose.connection?.readyState === 1 ||
            postModel.find !== mongoose.Model.find ||
            StoryModel.find !== mongoose.Model.find;

        if (!isStoreActive) {
            return next();
        }

        const [posts, stories] = await Promise.all([
            mongoose.connection?.readyState === 1 || postModel.find !== mongoose.Model.find
                ? postModel.find({ $or: [{ image: filename }, { 'media.filename': filename }] })
                : Promise.resolve([]),
            mongoose.connection?.readyState === 1 || StoryModel.find !== mongoose.Model.find
                ? StoryModel.find({ filename })
                : Promise.resolve([])
        ]);

        const matchedPosts = Array.isArray(posts) ? posts : [];
        const matchedStories = Array.isArray(stories) ? stories : [];

        // Non-post / non-story files (e.g., profile avatars and cover banners) remain viewable
        if (matchedPosts.length === 0 && matchedStories.length === 0) {
            return next();
        }

        const requesterId = await resolveMediaRequesterId(req);

        let sawExpiredStoryOnly = matchedStories.length > 0 && matchedPosts.length === 0;
        let hasActiveStory = false;

        for (const story of matchedStories) {
            if (!story || isStoryExpired(story, new Date())) {
                continue;
            }
            hasActiveStory = true;
            sawExpiredStoryOnly = false;
            const author = story.userId ? await UserModel.findById(story.userId) : null;
            const storyAccess = canAccessStoryContent(story, author, requesterId);
            if (storyAccess.allowed) {
                return next();
            }
        }

        for (const post of matchedPosts) {
            const author = post?.userId ? await UserModel.findById(post.userId) : null;
            const postAccess = canAccessAuthorContent(author, requesterId);
            if (postAccess.allowed) {
                return next();
            }
        }

        if (sawExpiredStoryOnly && !hasActiveStory) {
            return res.status(404).json({ message: 'Story has expired and media is no longer accessible' });
        }

        if (!requesterId) {
            return res.status(401).json({ message: 'Authentication required to access protected media' });
        }

        return res.status(403).json({
            message: 'This account is private. Follow this user to view their protected media.'
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export default protectMediaAccess;
