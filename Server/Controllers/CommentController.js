import mongoose from 'mongoose';
import CommentModel, { MAX_COMMENT_LENGTH } from '../Models/commentModel.js';
import postModel from '../Models/postModel.js';
import UserModel from '../Models/userModel.js';
import { shouldVerifyUserSession } from '../Middleware/authMiddleWare.js';
import { buildPublicAuthorSummary, canAccessAuthorContent } from './PostController.js';
import { upsertEventNotification, cleanupNotificationsForComments } from './NotificationController.js';

export const parseCommentCursor = (rawCursor) => {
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

export const encodeCommentCursor = (comment) => {
    const timestamp = comment?.createdAt ? new Date(comment.createdAt).toISOString() : new Date(0).toISOString();
    return `${timestamp}__${(comment?._id || '').toString()}`;
};

const validateCommentContent = (rawContent) => {
    if (typeof rawContent !== 'string') {
        return { valid: false, message: 'Comment content must be text' };
    }
    const trimmed = rawContent.trim();
    if (!trimmed) {
        return { valid: false, message: 'Comment cannot be empty' };
    }
    if (trimmed.length > MAX_COMMENT_LENGTH) {
        return { valid: false, message: `Comment cannot exceed ${MAX_COMMENT_LENGTH} characters` };
    }
    return { valid: true, content: trimmed };
};

const serializeComment = (commentDoc, authorDoc, extra = {}) => {
    const raw = commentDoc?._doc ? { ...commentDoc._doc } : { ...commentDoc };
    return {
        _id: raw._id,
        postId: raw.postId,
        userId: raw.userId,
        content: raw.content,
        parentCommentId: raw.parentCommentId || null,
        isEdited: Boolean(raw.isEdited),
        editedAt: raw.editedAt || null,
        createdAt: raw.createdAt || null,
        updatedAt: raw.updatedAt || null,
        author: buildPublicAuthorSummary(authorDoc, raw.userId),
        ...extra
    };
};

const executeCommentFind = async (filter, sortSpec = { createdAt: -1, _id: -1 }) => {
    const queryOrResult = CommentModel.find(filter);
    if (queryOrResult && typeof queryOrResult.sort === 'function') {
        return await queryOrResult.sort(sortSpec);
    }
    return (await queryOrResult) || [];
};

const batchFetchAuthorsMap = async (userIds = []) => {
    const authorMap = new Map();
    const cleanIds = [...new Set(userIds.filter(Boolean).map(String))];
    if (cleanIds.length === 0) return authorMap;

    const queryIds =
        mongoose.connection?.readyState === 1
            ? cleanIds.filter((id) => mongoose.Types.ObjectId.isValid(id))
            : cleanIds;
    if (queryIds.length === 0) return authorMap;

    const shouldQuery =
        mongoose.connection?.readyState === 1 ||
        UserModel.find !== mongoose.Model.find;

    if (shouldQuery) {
        const authors = await UserModel.find({ _id: { $in: queryIds } });
        for (const a of (authors || [])) {
            if (a && a._id) {
                authorMap.set(a._id.toString(), a);
            }
        }
    }
    return authorMap;
};

const verifyPostAccessible = async (postId, requesterId) => {
    const post = await postModel.findById(postId);
    if (!post) {
        return { ok: false, status: 404, message: 'Post not found' };
    }

    if (post.userId && shouldVerifyUserSession()) {
        const postAuthor = await UserModel.findById(post.userId);
        const access = canAccessAuthorContent(postAuthor, requesterId);
        if (!access.allowed) {
            return { ok: false, status: access.status, message: access.message };
        }
    }

    return { ok: true, post };
};

const syncPostCommentsCount = async (postId) => {
    const postIdStr = postId.toString();
    let count = null;

    if (
        mongoose.connection?.readyState === 1 ||
        CommentModel.countDocuments !== mongoose.Model.countDocuments
    ) {
        count = await CommentModel.countDocuments({ postId: postIdStr });
    }

    if (
        count !== null &&
        (mongoose.connection?.readyState === 1 ||
            postModel.findByIdAndUpdate !== mongoose.Model.findByIdAndUpdate)
    ) {
        await postModel.findByIdAndUpdate(postIdStr, { $set: { commentsCount: count } });
    }

    return count;
};

// GET /comment/:postId - Fetch paginated top-level comments (newest first) + chronological replies (oldest first)
export const getPostComments = async (req, res) => {
    const postId = req.params.postId;
    const requesterId = req.userId || null;

    if (!mongoose.Types.ObjectId.isValid(postId)) {
        return res.status(400).json({ message: 'Invalid post ID' });
    }

    const query = req.query || {};
    let parsedCursor = null;
    if (query.cursor !== undefined && query.cursor !== '') {
        const cursorCheck = parseCommentCursor(query.cursor);
        if (!cursorCheck.valid) {
            return res.status(400).json({ message: 'Invalid pagination cursor' });
        }
        parsedCursor = cursorCheck;
    }

    const rawLimit = parseInt(query.limit, 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(30, rawLimit) : 10;

    try {
        const accessCheck = await verifyPostAccessible(postId, requesterId);
        if (!accessCheck.ok) {
            return res.status(accessCheck.status).json({ message: accessCheck.message });
        }

        const postIdStr = postId.toString();
        let topLevelDocs = await executeCommentFind(
            { postId: postIdStr, parentCommentId: null },
            { createdAt: -1, _id: -1 }
        );

        // Deterministic descending sort (newest first: createdAt desc, _id desc)
        topLevelDocs = (topLevelDocs || []).slice().sort((a, b) => {
            const diff = new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
            if (diff !== 0) return diff;
            return (b._id || '').toString().localeCompare((a._id || '').toString());
        });

        const topLevelCount = topLevelDocs.length;

        if (parsedCursor) {
            const cursorMs = parsedCursor.createdAt.getTime();
            topLevelDocs = topLevelDocs.filter((c) => {
                const cMs = new Date(c.createdAt || 0).getTime();
                if (cMs < cursorMs) return true;
                if (cMs === cursorMs) {
                    return (c._id || '').toString().localeCompare(parsedCursor.id) < 0;
                }
                return false;
            });
        }

        const pageComments = topLevelDocs.slice(0, limit);
        const hasMore = topLevelDocs.length > limit;
        const nextCursor =
            hasMore && pageComments.length > 0
                ? encodeCommentCursor(pageComments[pageComments.length - 1])
                : null;

        const pageCommentIds = pageComments.map((c) => c._id?.toString()).filter(Boolean);
        let replyDocs = [];
        if (pageCommentIds.length > 0) {
            replyDocs = await executeCommentFind(
                { postId: postIdStr, parentCommentId: { $in: pageCommentIds } },
                { createdAt: 1, _id: 1 }
            );
            replyDocs = (replyDocs || []).slice().sort((a, b) => {
                const diff = new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
                if (diff !== 0) return diff;
                return (a._id || '').toString().localeCompare((b._id || '').toString());
            });
        }

        // Single batch author query covering both top-level comments and replies (zero N+1)
        const allUserIds = [
            ...pageComments.map((c) => c.userId),
            ...replyDocs.map((r) => r.userId)
        ];
        const authorMap = await batchFetchAuthorsMap(allUserIds);

        const repliesByParent = new Map();
        for (const r of replyDocs) {
            const parentKey = r.parentCommentId ? r.parentCommentId.toString() : '';
            if (!parentKey) continue;
            if (!repliesByParent.has(parentKey)) {
                repliesByParent.set(parentKey, []);
            }
            const rAuthor = authorMap.get(r.userId ? r.userId.toString() : '') || null;
            repliesByParent.get(parentKey).push(serializeComment(r, rAuthor));
        }

        const enrichedComments = pageComments.map((c) => {
            const cid = c._id ? c._id.toString() : '';
            const cAuthor = authorMap.get(c.userId ? c.userId.toString() : '') || null;
            const replies = repliesByParent.get(cid) || [];
            return serializeComment(c, cAuthor, {
                replies,
                repliesCount: replies.length
            });
        });

        let totalCommentsCount = topLevelCount + replyDocs.length;
        if (
            mongoose.connection?.readyState === 1 ||
            CommentModel.countDocuments !== mongoose.Model.countDocuments
        ) {
            totalCommentsCount = await CommentModel.countDocuments({ postId: postIdStr });
        }

        return res.status(200).json({
            comments: enrichedComments,
            totalCommentsCount,
            topLevelCount,
            pagination: {
                limit,
                count: enrichedComments.length,
                hasMore,
                nextCursor
            }
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// POST /comment/:postId - Create a top-level comment (Authenticated + privacy enforced)
export const createComment = async (req, res) => {
    const postId = req.params.postId;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    if (!mongoose.Types.ObjectId.isValid(postId)) {
        return res.status(400).json({ message: 'Invalid post ID' });
    }

    const contentCheck = validateCommentContent(req.body?.content);
    if (!contentCheck.valid) {
        return res.status(400).json({ message: contentCheck.message });
    }

    try {
        if (shouldVerifyUserSession()) {
            const commenter = await UserModel.findById(requesterId);
            if (!commenter || commenter.isDeactivated || commenter.isBanned) {
                return res.status(403).json({ message: 'Access Denied: Account is inactive or banned' });
            }
        }

        const accessCheck = await verifyPostAccessible(postId, requesterId);
        if (!accessCheck.ok) {
            return res.status(accessCheck.status).json({ message: accessCheck.message });
        }

        const newComment = new CommentModel({
            postId: postId.toString(),
            userId: requesterId.toString(),
            content: contentCheck.content,
            parentCommentId: null,
            isEdited: false,
            editedAt: null
        });

        await newComment.save();

        await upsertEventNotification({
            recipientId: accessCheck.post?.userId,
            senderId: requesterId,
            type: 'comment',
            postId: postId.toString(),
            commentId: newComment._id ? newComment._id.toString() : null
        });

        const syncedCount = await syncPostCommentsCount(postId);
        const authorMap = await batchFetchAuthorsMap([requesterId]);
        const enriched = serializeComment(
            newComment,
            authorMap.get(requesterId.toString()) || null,
            { replies: [], repliesCount: 0 }
        );

        return res.status(201).json({
            message: 'Comment added successfully',
            comment: enriched,
            commentsCount: syncedCount
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// POST /comment/:postId/:commentId/reply - Create a 1-level reply to an existing comment
export const createReply = async (req, res) => {
    const { postId, commentId } = req.params;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    if (!mongoose.Types.ObjectId.isValid(postId) || !mongoose.Types.ObjectId.isValid(commentId)) {
        return res.status(400).json({ message: 'Invalid post or parent comment ID' });
    }

    const contentCheck = validateCommentContent(req.body?.content);
    if (!contentCheck.valid) {
        return res.status(400).json({ message: contentCheck.message });
    }

    try {
        if (shouldVerifyUserSession()) {
            const commenter = await UserModel.findById(requesterId);
            if (!commenter || commenter.isDeactivated || commenter.isBanned) {
                return res.status(403).json({ message: 'Access Denied: Account is inactive or banned' });
            }
        }

        const accessCheck = await verifyPostAccessible(postId, requesterId);
        if (!accessCheck.ok) {
            return res.status(accessCheck.status).json({ message: accessCheck.message });
        }

        const parentComment = await CommentModel.findById(commentId);
        if (!parentComment) {
            return res.status(404).json({ message: 'Parent comment not found' });
        }

        if (parentComment.postId.toString() !== postId.toString()) {
            return res.status(400).json({ message: 'Parent comment does not belong to this post' });
        }

        // Enforce 1-level reply architecture to prevent unbounded recursive nesting
        if (parentComment.parentCommentId) {
            return res.status(400).json({ message: 'Replies cannot be nested more than one level deep' });
        }

        const newReply = new CommentModel({
            postId: postId.toString(),
            userId: requesterId.toString(),
            content: contentCheck.content,
            parentCommentId: commentId.toString(),
            isEdited: false,
            editedAt: null
        });

        await newReply.save();

        const replyIdStr = newReply._id ? newReply._id.toString() : null;
        const parentOwnerId = parentComment.userId ? parentComment.userId.toString() : null;
        const postOwnerId = accessCheck.post?.userId ? accessCheck.post.userId.toString() : null;

        if (parentOwnerId) {
            await upsertEventNotification({
                recipientId: parentOwnerId,
                senderId: requesterId,
                type: 'reply',
                postId: postId.toString(),
                commentId: replyIdStr
            });
        }

        // Notify post owner only if distinct from parent comment owner (and never self-notify)
        if (postOwnerId && postOwnerId !== parentOwnerId) {
            await upsertEventNotification({
                recipientId: postOwnerId,
                senderId: requesterId,
                type: 'reply',
                postId: postId.toString(),
                commentId: replyIdStr
            });
        }

        const syncedCount = await syncPostCommentsCount(postId);
        const authorMap = await batchFetchAuthorsMap([requesterId]);
        const enriched = serializeComment(newReply, authorMap.get(requesterId.toString()) || null);

        return res.status(201).json({
            message: 'Reply added successfully',
            reply: enriched,
            parentCommentId: commentId.toString(),
            commentsCount: syncedCount
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// PUT /comment/:commentId - Edit own comment (strictly author-only; admins cannot impersonate edits)
export const updateComment = async (req, res) => {
    const commentId = req.params.commentId;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    if (!mongoose.Types.ObjectId.isValid(commentId)) {
        return res.status(400).json({ message: 'Invalid comment ID' });
    }

    const contentCheck = validateCommentContent(req.body?.content);
    if (!contentCheck.valid) {
        return res.status(400).json({ message: contentCheck.message });
    }

    try {
        const comment = await CommentModel.findById(commentId);
        if (!comment) {
            return res.status(404).json({ message: 'Comment not found' });
        }

        if (comment.userId.toString() !== requesterId.toString()) {
            return res.status(403).json({ message: 'Action forbidden: You can only edit your own comments' });
        }

        const accessCheck = await verifyPostAccessible(comment.postId, requesterId);
        if (!accessCheck.ok) {
            return res.status(accessCheck.status).json({ message: accessCheck.message });
        }

        const editedAt = new Date();
        let updatedDoc = null;

        if (typeof comment.updateOne === 'function') {
            await comment.updateOne({
                $set: {
                    content: contentCheck.content,
                    isEdited: true,
                    editedAt
                }
            });
            const raw = comment._doc ? { ...comment._doc } : { ...comment };
            updatedDoc = {
                ...raw,
                content: contentCheck.content,
                isEdited: true,
                editedAt,
                updatedAt: editedAt
            };
        } else {
            updatedDoc = await CommentModel.findByIdAndUpdate(
                commentId,
                {
                    $set: {
                        content: contentCheck.content,
                        isEdited: true,
                        editedAt
                    }
                },
                { new: true }
            );
        }

        const authorMap = await batchFetchAuthorsMap([comment.userId]);
        return res.status(200).json({
            message: 'Comment updated successfully',
            comment: serializeComment(updatedDoc, authorMap.get(comment.userId.toString()) || null)
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// DELETE /comment/:commentId - Delete own comment OR admin moderation (cascades child replies on parent deletion)
export const deleteComment = async (req, res) => {
    const commentId = req.params.commentId;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    if (!mongoose.Types.ObjectId.isValid(commentId)) {
        return res.status(400).json({ message: 'Invalid comment ID' });
    }

    try {
        const comment = await CommentModel.findById(commentId);
        if (!comment) {
            return res.status(404).json({ message: 'Comment not found' });
        }

        let isAuthorized = comment.userId.toString() === requesterId.toString();
        if (!isAuthorized && shouldVerifyUserSession()) {
            const requester = await UserModel.findById(requesterId);
            if (requester && requester.isAdmin === true && !requester.isDeactivated && !requester.isBanned) {
                isAuthorized = true;
            }
        }

        if (!isAuthorized) {
            return res.status(403).json({ message: 'Action forbidden: You can only delete your own comments' });
        }

        const postIdStr = comment.postId.toString();
        const isParentComment = !comment.parentCommentId;
        let deletedReplyIds = [];

        if (isParentComment) {
            const childReplies = await executeCommentFind(
                { parentCommentId: commentId.toString() },
                { createdAt: 1, _id: 1 }
            );
            deletedReplyIds = (childReplies || []).map((r) => r._id?.toString()).filter(Boolean);
        }

        if (typeof comment.deleteOne === 'function') {
            await comment.deleteOne();
        } else {
            await CommentModel.findByIdAndDelete(commentId);
        }

        if (
            isParentComment &&
            (mongoose.connection?.readyState === 1 || CommentModel.deleteMany !== mongoose.Model.deleteMany)
        ) {
            await CommentModel.deleteMany({ parentCommentId: commentId.toString() });
        }

        const deletedCount = 1 + deletedReplyIds.length;
        await cleanupNotificationsForComments([commentId.toString(), ...deletedReplyIds]);
        const syncedCount = await syncPostCommentsCount(postIdStr);

        return res.status(200).json({
            message: 'Comment deleted successfully',
            deletedCommentId: commentId.toString(),
            parentCommentId: comment.parentCommentId || null,
            deletedReplyIds,
            deletedCount,
            postId: postIdStr,
            commentsCount: syncedCount
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};
