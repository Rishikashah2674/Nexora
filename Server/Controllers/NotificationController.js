import mongoose from 'mongoose';
import NotificationModel, { NOTIFICATION_TYPES } from '../Models/notificationModel.js';
import UserModel from '../Models/userModel.js';
import postModel, { normalizePostMedia } from '../Models/postModel.js';
import { shouldVerifyUserSession } from '../Middleware/authMiddleWare.js';
import { buildPublicAuthorSummary, canAccessAuthorContent } from './PostController.js';
import { emitToUser, getIO } from '../Services/socketService.js';

export const parseNotificationCursor = (rawCursor) => {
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

export const encodeNotificationCursor = (notification) => {
    const timestamp = notification?.createdAt
        ? new Date(notification.createdAt).toISOString()
        : new Date(0).toISOString();
    return `${timestamp}__${(notification?._id || '').toString()}`;
};

const isNotificationModelActive = () =>
    mongoose.connection?.readyState === 1 ||
    NotificationModel.findOneAndUpdate !== mongoose.Model.findOneAndUpdate ||
    NotificationModel.prototype.save !== mongoose.Model.prototype.save;

const DEFAULT_MESSAGE_BY_TYPE = {
    like: 'liked your post',
    comment: 'commented on your post',
    reply: 'replied to your comment',
    follow: 'started following you',
    follow_request: 'requested to follow you',
    follow_request_accepted: 'accepted your follow request',
    message: 'sent you a message',
    story_like: 'liked your story'
};

/**
 * Safely creates or deduplicates a notification for an account/content event.
 * - Never notifies a user about their own action.
 * - Never notifies deleted, banned, or deactivated recipient accounts.
 * - Prevents duplicate notifications for like, follow, comment/reply, and message retries.
 */
export const upsertEventNotification = async ({
    recipientId,
    senderId,
    type,
    postId = null,
    commentId = null,
    conversationId = null,
    messageId = null,
    storyId = null,
    message = ''
}) => {
    if (!recipientId || !senderId || !NOTIFICATION_TYPES.includes(type)) {
        return null;
    }

    const recipientStr = recipientId.toString();
    const senderStr = senderId.toString();

    // Never notify users for their own actions
    if (recipientStr === senderStr) {
        return null;
    }

    if (!isNotificationModelActive()) {
        return null;
    }

    // Verify recipient account is active and not banned/deactivated/deleted
    if (shouldVerifyUserSession()) {
        const recipientUser = await UserModel.findById(recipientStr);
        if (!recipientUser || recipientUser.isDeactivated || recipientUser.isBanned) {
            return null;
        }
    }

    const cleanPostId = postId ? postId.toString() : null;
    const cleanCommentId = commentId ? commentId.toString() : null;
    const cleanConversationId = conversationId ? conversationId.toString() : null;
    const cleanMessageId = messageId ? messageId.toString() : null;
    const cleanStoryId = storyId ? storyId.toString() : null;
    const finalMessage =
        typeof message === 'string' && message.trim()
            ? message.trim().slice(0, 300)
            : DEFAULT_MESSAGE_BY_TYPE[type] || '';

    // Atomic dedupe key per notification type
    let dedupeFilter = null;
    if (type === 'like' && cleanPostId) {
        dedupeFilter = { recipientId: recipientStr, senderId: senderStr, type: 'like', postId: cleanPostId };
    } else if (type === 'follow') {
        dedupeFilter = { recipientId: recipientStr, senderId: senderStr, type: 'follow' };
    } else if (type === 'follow_request') {
        dedupeFilter = { recipientId: recipientStr, senderId: senderStr, type: 'follow_request' };
    } else if (type === 'follow_request_accepted') {
        dedupeFilter = { recipientId: recipientStr, senderId: senderStr, type: 'follow_request_accepted' };
    } else if ((type === 'comment' || type === 'reply') && cleanCommentId) {
        dedupeFilter = { recipientId: recipientStr, senderId: senderStr, type, commentId: cleanCommentId };
    } else if (type === 'message' && cleanMessageId) {
        dedupeFilter = { recipientId: recipientStr, senderId: senderStr, type: 'message', messageId: cleanMessageId };
    } else if (type === 'story_like' && cleanStoryId) {
        dedupeFilter = { recipientId: recipientStr, senderId: senderStr, type: 'story_like', storyId: cleanStoryId };
    }

    try {
        let existingBeforeInsert = null;
        if (
            dedupeFilter &&
            (mongoose.connection?.readyState === 1 ||
                NotificationModel.findOne !== mongoose.Model.findOne)
        ) {
            existingBeforeInsert = await NotificationModel.findOne(dedupeFilter);
            if (existingBeforeInsert) {
                return existingBeforeInsert;
            }
        }

        let doc = null;
        if (
            dedupeFilter &&
            (mongoose.connection?.readyState === 1 ||
                NotificationModel.findOneAndUpdate !== mongoose.Model.findOneAndUpdate)
        ) {
            doc = await NotificationModel.findOneAndUpdate(
                dedupeFilter,
                {
                    $setOnInsert: {
                        recipientId: recipientStr,
                        senderId: senderStr,
                        type,
                        postId: cleanPostId,
                        commentId: cleanCommentId,
                        conversationId: cleanConversationId,
                        messageId: cleanMessageId,
                        storyId: cleanStoryId,
                        message: finalMessage,
                        isRead: false
                    }
                },
                { upsert: true, new: true }
            );
        } else {
            doc = new NotificationModel({
                recipientId: recipientStr,
                senderId: senderStr,
                type,
                postId: cleanPostId,
                commentId: cleanCommentId,
                conversationId: cleanConversationId,
                messageId: cleanMessageId,
                storyId: cleanStoryId,
                message: finalMessage,
                isRead: false
            });
            await doc.save();
        }

        // Emit real-time notification only when newly created and Socket.IO is active
        if (doc && !existingBeforeInsert && getIO()) {
            const [enriched] = await batchEnrichNotifications([doc], recipientStr);
            const unreadCount = await getUnreadCountForUser(recipientStr);
            emitToUser(recipientStr, 'notification:new', {
                notification: enriched,
                unreadCount
            });
        }

        return doc;
    } catch (_err) {
        // Best-effort event notification should never break the primary user action
        return null;
    }
};

/**
 * Safely removes matching event notifications (e.g., on unlike or unfollow).
 */
export const removeEventNotification = async ({
    recipientId,
    senderId,
    type,
    postId = null,
    commentId = null,
    storyId = null
}) => {
    if (!recipientId || !senderId || !type) return 0;
    if (
        mongoose.connection?.readyState !== 1 &&
        NotificationModel.deleteMany === mongoose.Model.deleteMany
    ) {
        return 0;
    }

    const filter = {
        recipientId: recipientId.toString(),
        senderId: senderId.toString(),
        type
    };
    if (postId) filter.postId = postId.toString();
    if (commentId) filter.commentId = commentId.toString();
    if (storyId) filter.storyId = storyId.toString();

    try {
        const res = await NotificationModel.deleteMany(filter);
        const deletedCount = res?.deletedCount || 0;
        if (deletedCount > 0 && getIO()) {
            const unreadCount = await getUnreadCountForUser(recipientId.toString());
            emitToUser(recipientId.toString(), 'notification:removed', {
                recipientId: recipientId.toString(),
                senderId: senderId.toString(),
                type,
                postId: postId ? postId.toString() : null,
                commentId: commentId ? commentId.toString() : null,
                storyId: storyId ? storyId.toString() : null,
                unreadCount
            });
        }
        return deletedCount;
    } catch (_err) {
        return 0;
    }
};

export const cleanupNotificationsForPost = async (postId) => {
    if (!postId) return;
    if (
        mongoose.connection?.readyState === 1 ||
        NotificationModel.deleteMany !== mongoose.Model.deleteMany
    ) {
        try {
            await NotificationModel.deleteMany({ postId: postId.toString() });
        } catch (_err) {
            // Best-effort cleanup
        }
    }
};

export const cleanupNotificationsForStory = async (storyId) => {
    if (!storyId) return;
    if (
        mongoose.connection?.readyState === 1 ||
        NotificationModel.deleteMany !== mongoose.Model.deleteMany
    ) {
        try {
            await NotificationModel.deleteMany({ storyId: storyId.toString() });
        } catch (_err) {
            // Best-effort cleanup
        }
    }
};

export const cleanupNotificationsForComments = async (commentIds = []) => {
    const cleanIds = [...new Set((commentIds || []).filter(Boolean).map(String))];
    if (cleanIds.length === 0) return;
    if (
        mongoose.connection?.readyState === 1 ||
        NotificationModel.deleteMany !== mongoose.Model.deleteMany
    ) {
        try {
            await NotificationModel.deleteMany({ commentId: { $in: cleanIds } });
        } catch (_err) {
            // Best-effort cleanup
        }
    }
};

const executeNotificationFind = async (filter, sortSpec = { createdAt: -1, _id: -1 }) => {
    const queryOrResult = NotificationModel.find(filter);
    if (queryOrResult && typeof queryOrResult.sort === 'function') {
        return await queryOrResult.sort(sortSpec);
    }
    return (await queryOrResult) || [];
};

const getUnreadCountForUser = async (recipientId) => {
    if (
        mongoose.connection?.readyState === 1 ||
        NotificationModel.countDocuments !== mongoose.Model.countDocuments
    ) {
        return await NotificationModel.countDocuments({
            recipientId: recipientId.toString(),
            isRead: false
        });
    }
    return 0;
};

const batchEnrichNotifications = async (notifications = [], requesterId) => {
    if (!Array.isArray(notifications) || notifications.length === 0) return [];

    // 1. Batch fetch senders (single UserModel.find query)
    const senderMap = new Map();
    const rawSenderIds = [...new Set(notifications.map((n) => n?.senderId).filter(Boolean).map(String))];
    const querySenderIds =
        mongoose.connection?.readyState === 1
            ? rawSenderIds.filter((id) => mongoose.Types.ObjectId.isValid(id))
            : rawSenderIds;

    if (
        querySenderIds.length > 0 &&
        (mongoose.connection?.readyState === 1 || UserModel.find !== mongoose.Model.find)
    ) {
        const senders = await UserModel.find({ _id: { $in: querySenderIds } });
        for (const s of (senders || [])) {
            if (s && s._id) {
                senderMap.set(s._id.toString(), s);
            }
        }
    }

    // 2. Batch fetch referenced posts & post authors for safe thumbnail/navigation preview
    const postMap = new Map();
    const postAuthorMap = new Map();
    const rawPostIds = [...new Set(notifications.map((n) => n?.postId).filter(Boolean).map(String))];
    const queryPostIds =
        mongoose.connection?.readyState === 1
            ? rawPostIds.filter((id) => mongoose.Types.ObjectId.isValid(id))
            : rawPostIds;

    if (
        queryPostIds.length > 0 &&
        (mongoose.connection?.readyState === 1 || postModel.find !== mongoose.Model.find)
    ) {
        const posts = await postModel.find({ _id: { $in: queryPostIds } });
        for (const p of (posts || [])) {
            if (p && p._id) {
                postMap.set(p._id.toString(), p);
            }
        }

        const postAuthorIds = [...new Set((posts || []).map((p) => p?.userId).filter(Boolean).map(String))];
        const missingAuthorIds = postAuthorIds.filter((id) => !senderMap.has(id));
        if (
            missingAuthorIds.length > 0 &&
            (mongoose.connection?.readyState === 1 || UserModel.find !== mongoose.Model.find)
        ) {
            const extraAuthors = await UserModel.find({ _id: { $in: missingAuthorIds } });
            for (const a of (extraAuthors || [])) {
                if (a && a._id) {
                    postAuthorMap.set(a._id.toString(), a);
                }
            }
        }
    }

    return notifications.map((notifDoc) => {
        const raw = notifDoc?._doc ? { ...notifDoc._doc } : { ...notifDoc };
        const senderDoc = senderMap.get((raw.senderId || '').toString()) || null;
        const sender = buildPublicAuthorSummary(senderDoc, raw.senderId);

        let postPreview = null;
        if (raw.postId) {
            const pDoc = postMap.get(raw.postId.toString()) || null;
            if (pDoc) {
                const pAuthor =
                    senderMap.get((pDoc.userId || '').toString()) ||
                    postAuthorMap.get((pDoc.userId || '').toString()) ||
                    null;
                const canViewPost =
                    !pAuthor || canAccessAuthorContent(pAuthor, requesterId).allowed;

                if (canViewPost) {
                    const normalizedMedia = normalizePostMedia(pDoc);
                    postPreview = {
                        _id: pDoc._id,
                        desc: typeof pDoc.desc === 'string' ? pDoc.desc.slice(0, 80) : '',
                        leadMedia: normalizedMedia[0] || null
                    };
                }
            }
        }

        return {
            _id: raw._id,
            recipientId: raw.recipientId,
            senderId: raw.senderId,
            type: raw.type,
            postId: raw.postId || null,
            commentId: raw.commentId || null,
            conversationId: raw.conversationId || null,
            messageId: raw.messageId || null,
            storyId: raw.storyId || null,
            message: raw.message || DEFAULT_MESSAGE_BY_TYPE[raw.type] || '',
            isRead: Boolean(raw.isRead),
            createdAt: raw.createdAt || null,
            updatedAt: raw.updatedAt || null,
            sender,
            post: postPreview,
            isPostUnavailable: Boolean(raw.postId && !postPreview)
        };
    });
};

// GET /notification - Fetch paginated notifications for authenticated user
export const getNotifications = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const query = req.query || {};
    let parsedCursor = null;
    if (query.cursor !== undefined && query.cursor !== '') {
        const cursorCheck = parseNotificationCursor(query.cursor);
        if (!cursorCheck.valid) {
            return res.status(400).json({ message: 'Invalid pagination cursor' });
        }
        parsedCursor = cursorCheck;
    }

    const rawLimit = parseInt(query.limit, 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(40, rawLimit) : 15;

    try {
        const recipientStr = requesterId.toString();
        let allDocs = await executeNotificationFind(
            { recipientId: recipientStr },
            { createdAt: -1, _id: -1 }
        );

        // Enforce strict recipient isolation and deterministic newest-first sorting
        allDocs = (allDocs || [])
            .filter((n) => n && n.recipientId?.toString() === recipientStr)
            .sort((a, b) => {
                const diff = new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
                if (diff !== 0) return diff;
                return (b._id || '').toString().localeCompare((a._id || '').toString());
            });

        const fallbackUnreadCount = allDocs.filter((n) => !n.isRead).length;

        if (parsedCursor) {
            const cursorMs = parsedCursor.createdAt.getTime();
            allDocs = allDocs.filter((n) => {
                const nMs = new Date(n.createdAt || 0).getTime();
                if (nMs < cursorMs) return true;
                if (nMs === cursorMs) {
                    return (n._id || '').toString().localeCompare(parsedCursor.id) < 0;
                }
                return false;
            });
        }

        const pageItems = allDocs.slice(0, limit);
        const hasMore = allDocs.length > limit;
        const nextCursor =
            hasMore && pageItems.length > 0
                ? encodeNotificationCursor(pageItems[pageItems.length - 1])
                : null;

        const enriched = await batchEnrichNotifications(pageItems, recipientStr);
        const unreadCount =
            mongoose.connection?.readyState === 1 ||
            NotificationModel.countDocuments !== mongoose.Model.countDocuments
                ? await getUnreadCountForUser(recipientStr)
                : fallbackUnreadCount;

        return res.status(200).json({
            notifications: enriched,
            unreadCount,
            pagination: {
                limit,
                count: enriched.length,
                hasMore,
                nextCursor
            }
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// GET /notification/unread-count - Fetch unread notification count for authenticated user
export const getUnreadCount = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const unreadCount = await getUnreadCountForUser(requesterId.toString());
        return res.status(200).json({ unreadCount });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// PUT /notification/:id/read - Mark single notification as read (recipient only)
export const markNotificationRead = async (req, res) => {
    const id = req.params.id;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ message: 'Invalid notification ID' });
    }

    try {
        const existing = await NotificationModel.findById(id);
        if (!existing) {
            return res.status(404).json({ message: 'Notification not found' });
        }

        if (existing.recipientId.toString() !== requesterId.toString()) {
            return res.status(403).json({ message: 'Access denied: You can only update your own notifications' });
        }

        let updatedDoc = existing;
        if (!existing.isRead) {
            if (typeof existing.updateOne === 'function') {
                await existing.updateOne({ $set: { isRead: true } });
                const raw = existing._doc ? { ...existing._doc } : { ...existing };
                updatedDoc = { ...raw, isRead: true };
            } else {
                updatedDoc = await NotificationModel.findByIdAndUpdate(
                    id,
                    { $set: { isRead: true } },
                    { new: true }
                );
            }
        }

        const [enriched] = await batchEnrichNotifications([updatedDoc], requesterId.toString());
        const unreadCount = await getUnreadCountForUser(requesterId.toString());
        emitToUser(requesterId.toString(), 'notification:unread_count', { unreadCount });

        return res.status(200).json({
            message: 'Notification marked as read',
            notification: enriched,
            unreadCount
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// PUT /notification/read-all - Mark all notifications for logged-in user as read
export const markAllNotificationsRead = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const result = await NotificationModel.updateMany(
            { recipientId: requesterId.toString(), isRead: false },
            { $set: { isRead: true } }
        );

        emitToUser(requesterId.toString(), 'notification:unread_count', { unreadCount: 0 });

        return res.status(200).json({
            message: 'All notifications marked as read',
            modifiedCount: result?.modifiedCount || 0,
            unreadCount: 0
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// DELETE /notification/:id - Delete a single notification (recipient only)
export const deleteNotification = async (req, res) => {
    const id = req.params.id;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ message: 'Invalid notification ID' });
    }

    try {
        const existing = await NotificationModel.findById(id);
        if (!existing) {
            return res.status(404).json({ message: 'Notification not found' });
        }

        if (existing.recipientId.toString() !== requesterId.toString()) {
            return res.status(403).json({ message: 'Access denied: You can only delete your own notifications' });
        }

        if (typeof existing.deleteOne === 'function') {
            await existing.deleteOne();
        } else {
            await NotificationModel.findByIdAndDelete(id);
        }

        const unreadCount = await getUnreadCountForUser(requesterId.toString());

        return res.status(200).json({
            message: 'Notification deleted successfully',
            deletedId: id.toString(),
            unreadCount
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// DELETE /notification - Clear all notifications for logged-in user
export const clearAllNotifications = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const result = await NotificationModel.deleteMany({
            recipientId: requesterId.toString()
        });

        return res.status(200).json({
            message: 'All notifications cleared',
            deletedCount: result?.deletedCount || 0,
            unreadCount: 0
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};
