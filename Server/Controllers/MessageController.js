import mongoose from 'mongoose';
import fs from 'fs';
import MessageModel, { MAX_MESSAGE_LENGTH, MESSAGE_TYPES } from '../Models/messageModel.js';
import ConversationModel from '../Models/conversationModel.js';
import NotificationModel from '../Models/notificationModel.js';
import UserModel from '../Models/userModel.js';
import { shouldVerifyUserSession } from '../Middleware/authMiddleWare.js';
import { buildPublicAuthorSummary } from './PostController.js';
import { serializeConversation } from './ConversationController.js';
import { upsertEventNotification } from './NotificationController.js';
import { emitToUser, isUserOnline, applyReadReceipt } from '../Services/socketService.js';
import {
    validateUploadFileType,
    validateImageMagicBytes,
    resolveSafeChatMediaPath,
    MAX_UPLOAD_SIZE_BYTES
} from '../Routes/UploadRoute.js';

export const parseMessageCursor = (rawCursor) => {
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

export const encodeMessageCursor = (msg) => {
    const timestamp = msg?.createdAt ? new Date(msg.createdAt).toISOString() : new Date(0).toISOString();
    return `${timestamp}__${(msg?._id || '').toString()}`;
};

const batchFetchSendersMap = async (senderIds = []) => {
    const senderMap = new Map();
    const cleanIds = [...new Set(senderIds.filter(Boolean).map(String))];
    if (cleanIds.length === 0) return senderMap;

    const queryIds =
        mongoose.connection?.readyState === 1
            ? cleanIds.filter((id) => mongoose.Types.ObjectId.isValid(id))
            : cleanIds;
    if (queryIds.length === 0) return senderMap;

    const shouldQuery =
        mongoose.connection?.readyState === 1 ||
        UserModel.find !== mongoose.Model.find;

    if (shouldQuery) {
        const users = await UserModel.find({ _id: { $in: queryIds } });
        for (const u of (users || [])) {
            if (u && u._id) {
                senderMap.set(u._id.toString(), u);
            }
        }
    }
    return senderMap;
};

// Lightweight per-user message rate limiter (30 messages per 10 seconds)
const MESSAGE_RATE_WINDOW_MS = 10 * 1000;
const MESSAGE_RATE_MAX = 30;
const userMessageRateBuckets = new Map();

export const resetMessageRateLimitsForTests = () => {
    userMessageRateBuckets.clear();
};

export const messageRateLimiter = (req, res, next) => {
    const uid = req.userId ? String(req.userId) : '';
    if (!uid) return next();

    const now = Date.now();
    const bucket = userMessageRateBuckets.get(uid) || [];
    const recent = bucket.filter((ts) => now - ts < MESSAGE_RATE_WINDOW_MS);

    if (recent.length >= MESSAGE_RATE_MAX) {
        userMessageRateBuckets.set(uid, recent);
        return res.status(429).json({
            message: 'You are sending messages too quickly. Please wait a moment and try again.'
        });
    }

    recent.push(now);
    userMessageRateBuckets.set(uid, recent);
    return next();
};

const serializeMessage = (msgDoc, senderMap = new Map()) => {
    const raw = msgDoc?._doc ? { ...msgDoc._doc } : { ...msgDoc };
    const senderDoc = senderMap.get((raw.senderId || '').toString()) || null;
    const isDeleted = Boolean(raw.isDeleted);
    const convIdStr = raw.conversationId ? raw.conversationId.toString() : '';

    // Never expose deleted text or media attachment references
    const serializedMedia =
        !isDeleted && raw.media && raw.media.filename
            ? {
                  filename: raw.media.filename,
                  mimeType: raw.media.mimeType || '',
                  size: typeof raw.media.size === 'number' ? raw.media.size : 0,
                  url: raw.media.url || `/message/${convIdStr}/media/${raw.media.filename}`
              }
            : null;

    return {
        _id: raw._id,
        conversationId: raw.conversationId,
        senderId: raw.senderId,
        content: isDeleted ? '' : raw.content || '',
        messageType: raw.messageType || 'text',
        media: serializedMedia,
        isDeleted,
        deletedAt: isDeleted ? raw.deletedAt || null : null,
        deliveredAt: raw.deliveredAt || null,
        readAt: raw.readAt || null,
        createdAt: raw.createdAt || null,
        updatedAt: raw.updatedAt || null,
        sender: buildPublicAuthorSummary(senderDoc, raw.senderId)
    };
};

const unlinkUploadedChatFile = async (file) => {
    if (!file) return;
    const candidatePath =
        file.path ||
        (file.filename ? resolveSafeChatMediaPath(file.filename)?.resolvedFile : null);
    if (!candidatePath) return;
    try {
        await fs.promises.unlink(candidatePath);
    } catch (_err) {
        // Best-effort cleanup
    }
};

const cleanupChatMediaIfUnreferenced = async (filename, deletedMessageId) => {
    const safePath = resolveSafeChatMediaPath(filename);
    if (!safePath) return { cleaned: false, reason: 'Invalid chat media filename' };

    if (
        mongoose.connection?.readyState === 1 ||
        MessageModel.find !== mongoose.Model.find
    ) {
        const res = MessageModel.find({ 'media.filename': safePath.cleanName });
        const matches = await (res && typeof res.sort === 'function' ? res.sort({ createdAt: -1 }) : res);
        const stillReferenced = (matches || []).some(
            (m) =>
                m &&
                String(m._id) !== String(deletedMessageId) &&
                !m.isDeleted &&
                m.media?.filename === safePath.cleanName
        );
        if (stillReferenced) {
            return { cleaned: false, reason: 'Referenced by another active message' };
        }
    }

    try {
        await fs.promises.unlink(safePath.resolvedFile);
        return { cleaned: true, filename: safePath.cleanName };
    } catch (err) {
        if (err.code === 'ENOENT') {
            return { cleaned: true, alreadyRemoved: true, filename: safePath.cleanName };
        }
        return { cleaned: false, reason: err.message };
    }
};

// GET /message/:conversationId - Fetch cursor-paginated messages in chronological order
export const getMessages = async (req, res) => {
    const { conversationId } = req.params;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return res.status(400).json({ message: 'Invalid conversation ID' });
    }

    const query = req.query || {};
    let parsedCursor = null;
    if (query.cursor !== undefined && query.cursor !== '') {
        const cursorCheck = parseMessageCursor(query.cursor);
        if (!cursorCheck.valid) {
            return res.status(400).json({ message: 'Invalid pagination cursor' });
        }
        parsedCursor = cursorCheck;
    }

    const rawLimit = parseInt(query.limit, 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(50, rawLimit) : 25;

    try {
        const conversation = await ConversationModel.findById(conversationId);
        if (!conversation) {
            return res.status(404).json({ message: 'Conversation not found' });
        }

        const requesterStr = requesterId.toString();
        const participants = (conversation.participants || []).map(String);
        if (!participants.includes(requesterStr)) {
            return res.status(403).json({ message: 'Access denied: You are not a participant in this conversation' });
        }

        const convIdStr = conversationId.toString();
        const queryOrResult = MessageModel.find({ conversationId: convIdStr });
        let allMessages = await (
            queryOrResult && typeof queryOrResult.sort === 'function'
                ? queryOrResult.sort({ createdAt: -1, _id: -1 })
                : queryOrResult
        );

        // Sort newest-first internally to slice the page before reversing into chronological order
        allMessages = (allMessages || [])
            .filter((m) => m && m.conversationId?.toString() === convIdStr)
            .sort((a, b) => {
                const diff = new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
                if (diff !== 0) return diff;
                return (b._id || '').toString().localeCompare((a._id || '').toString());
            });

        if (parsedCursor) {
            const cursorMs = parsedCursor.createdAt.getTime();
            allMessages = allMessages.filter((m) => {
                const mMs = new Date(m.createdAt || 0).getTime();
                if (mMs < cursorMs) return true;
                if (mMs === cursorMs) {
                    return (m._id || '').toString().localeCompare(parsedCursor.id) < 0;
                }
                return false;
            });
        }

        const newestPageSlice = allMessages.slice(0, limit);
        const hasMore = allMessages.length > limit;
        // Cursor points to the oldest item in this slice so next call fetches strictly older history
        const oldestInSlice = newestPageSlice[newestPageSlice.length - 1];
        const nextCursor =
            hasMore && oldestInSlice ? encodeMessageCursor(oldestInSlice) : null;

        // Return chronological order (oldest -> newest) for natural chat rendering
        const chronological = newestPageSlice.slice().reverse();
        const senderMap = await batchFetchSendersMap(chronological.map((m) => m.senderId));

        return res.status(200).json({
            messages: chronological.map((m) => serializeMessage(m, senderMap)),
            pagination: {
                limit,
                count: chronological.length,
                hasMore,
                nextCursor
            }
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// POST /message/:conversationId - Send a text or image message using JWT-derived sender identity
export const sendMessage = async (req, res) => {
    const { conversationId } = req.params;
    const requesterId = req.userId;
    const uploadedFile = req.file || null;

    const failWithCleanup = async (status, message) => {
        await unlinkUploadedChatFile(uploadedFile);
        return res.status(status).json({ message });
    };

    if (!requesterId) {
        return failWithCleanup(401, 'Authentication required');
    }
    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return failWithCleanup(400, 'Invalid conversation ID');
    }

    const rawContent = req.body?.content;
    if (rawContent !== undefined && rawContent !== null && typeof rawContent !== 'string') {
        return failWithCleanup(400, 'Message content must be text');
    }

    const trimmed = typeof rawContent === 'string' ? rawContent.trim() : '';
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
        return failWithCleanup(400, `Message cannot exceed ${MAX_MESSAGE_LENGTH} characters`);
    }

    const messageType = uploadedFile ? 'image' : (req.body?.messageType || 'text');
    if (!MESSAGE_TYPES.includes(messageType)) {
        return failWithCleanup(400, 'Unsupported message type');
    }

    let validatedMimeType = '';
    if (uploadedFile) {
        if (typeof uploadedFile.size === 'number' && uploadedFile.size > MAX_UPLOAD_SIZE_BYTES) {
            return failWithCleanup(400, 'Image size exceeds 5MB limit');
        }

        const typeCheck = validateUploadFileType(uploadedFile, 'image');
        if (!typeCheck.valid) {
            return failWithCleanup(400, typeCheck.message);
        }

        const safeTarget = uploadedFile.filename
            ? resolveSafeChatMediaPath(uploadedFile.filename)
            : null;
        if (!safeTarget) {
            return failWithCleanup(400, 'Invalid uploaded media filename');
        }

        const magicSource = uploadedFile.buffer || uploadedFile.path || safeTarget.resolvedFile;
        const magicCheck = await validateImageMagicBytes(magicSource, typeCheck.mimeType);
        if (!magicCheck.valid) {
            return failWithCleanup(400, magicCheck.message);
        }
        validatedMimeType = magicCheck.detectedMime || typeCheck.mimeType;
    } else {
        if (messageType !== 'text') {
            return failWithCleanup(400, 'Image file is required for image messages');
        }
        if (!trimmed) {
            return failWithCleanup(400, 'Message cannot be empty');
        }
    }

    try {
        const conversation = await ConversationModel.findById(conversationId);
        if (!conversation) {
            return failWithCleanup(404, 'Conversation not found');
        }

        const requesterStr = requesterId.toString();
        const participants = (conversation.participants || []).map(String);
        if (!participants.includes(requesterStr)) {
            return failWithCleanup(403, 'Access denied: You are not a participant in this conversation');
        }

        const otherId = participants.find((id) => id !== requesterStr) || '';
        const userMap = await batchFetchSendersMap([requesterStr, otherId]);

        if (shouldVerifyUserSession()) {
            const senderDoc = userMap.get(requesterStr);
            if (!senderDoc || senderDoc.isDeactivated || senderDoc.isBanned) {
                return failWithCleanup(403, 'Access Denied: Account is inactive or banned');
            }

            const otherDoc = userMap.get(otherId);
            if (!otherDoc || otherDoc.isDeactivated || otherDoc.isBanned) {
                return failWithCleanup(403, 'Cannot send messages to an unavailable account');
            }
        }

        const convIdStr = conversationId.toString();
        const mediaPayload = uploadedFile
            ? {
                  filename: uploadedFile.filename,
                  mimeType: validatedMimeType,
                  size: uploadedFile.size || 0,
                  url: `/message/${convIdStr}/media/${uploadedFile.filename}`
              }
            : null;

        const newMessage = new MessageModel({
            conversationId: convIdStr,
            senderId: requesterStr,
            content: trimmed,
            messageType,
            media: mediaPayload
        });

        await newMessage.save();

        // Mark delivered immediately if recipient has an active authenticated socket session
        let persistedMessage = newMessage;
        if (otherId && otherId !== requesterStr && isUserOnline(otherId)) {
            const deliveredAt = new Date();
            if (
                mongoose.connection?.readyState === 1 ||
                MessageModel.findByIdAndUpdate !== mongoose.Model.findByIdAndUpdate
            ) {
                const updatedMsg = await MessageModel.findByIdAndUpdate(
                    newMessage._id,
                    { $set: { deliveredAt } },
                    { new: true }
                );
                if (updatedMsg) {
                    persistedMessage = updatedMsg;
                } else {
                    newMessage.deliveredAt = deliveredAt;
                }
            } else {
                newMessage.deliveredAt = deliveredAt;
            }
        }

        // Notify the other participant strictly after message persistence succeeds
        if (otherId && otherId !== requesterStr) {
            const normalizedSnippet = trimmed.replace(/\s+/g, ' ');
            const previewText =
                normalizedSnippet.length > 60
                    ? `${normalizedSnippet.slice(0, 57)}...`
                    : normalizedSnippet;

            const notificationMessage =
                messageType === 'image'
                    ? previewText
                        ? `sent you an image: "${previewText}"`
                        : 'sent you an image'
                    : `sent you a message: "${previewText}"`;

            await upsertEventNotification({
                recipientId: otherId,
                senderId: requesterStr,
                type: 'message',
                conversationId: convIdStr,
                messageId: newMessage._id ? newMessage._id.toString() : null,
                message: notificationMessage
            });
        }

        const activityAt = persistedMessage.createdAt || newMessage.createdAt || new Date();
        const lastMessageSummaryText =
            messageType === 'image'
                ? trimmed
                    ? `Photo: ${trimmed}`
                    : 'Sent an image'
                : trimmed;

        const lastMessageData = {
            text: lastMessageSummaryText,
            senderId: requesterStr,
            createdAt: activityAt,
            messageType,
            isDeleted: false
        };

        let updatedConv = conversation;
        if (
            mongoose.connection?.readyState === 1 ||
            ConversationModel.findByIdAndUpdate !== mongoose.Model.findByIdAndUpdate
        ) {
            updatedConv = await ConversationModel.findByIdAndUpdate(
                convIdStr,
                {
                    $set: {
                        lastMessage: lastMessageData,
                        lastMessageAt: activityAt
                    }
                },
                { new: true }
            ) || conversation;
        } else if (typeof conversation.updateOne === 'function') {
            await conversation.updateOne({
                $set: {
                    lastMessage: lastMessageData,
                    lastMessageAt: activityAt
                }
            });
            updatedConv = {
                ...(conversation._doc || conversation),
                lastMessage: lastMessageData,
                lastMessageAt: activityAt
            };
        }

        const serializedMessage = serializeMessage(persistedMessage, userMap);
        const senderConversation = serializeConversation(updatedConv, requesterStr, userMap);
        const recipientConversation = otherId
            ? serializeConversation(updatedConv, otherId, userMap)
            : null;

        // Emit real-time message delivery strictly to authorized conversation participants
        if (otherId && otherId !== requesterStr) {
            emitToUser(otherId, 'message:new', {
                conversationId: convIdStr,
                message: serializedMessage,
                conversation: recipientConversation
            });
        }
        emitToUser(requesterStr, 'message:new', {
            conversationId: convIdStr,
            message: serializedMessage,
            conversation: senderConversation
        });

        return res.status(201).json({
            message: serializedMessage,
            conversation: senderConversation
        });
    } catch (error) {
        return failWithCleanup(500, error.message);
    }
};

// GET /message/:conversationId/media/:filename - Serve private chat image strictly to participants
export const getMessageMedia = async (req, res) => {
    const { conversationId, filename } = req.params;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return res.status(400).json({ message: 'Invalid conversation ID' });
    }

    const safePath = resolveSafeChatMediaPath(filename);
    if (!safePath) {
        return res.status(400).json({ message: 'Invalid media filename' });
    }

    try {
        const conversation = await ConversationModel.findById(conversationId);
        if (!conversation) {
            return res.status(404).json({ message: 'Conversation not found' });
        }

        const requesterStr = requesterId.toString();
        const participants = (conversation.participants || []).map(String);
        if (!participants.includes(requesterStr)) {
            return res.status(403).json({ message: 'Access denied: You are not a participant in this conversation' });
        }

        if (
            mongoose.connection?.readyState === 1 ||
            MessageModel.find !== mongoose.Model.find
        ) {
            const q = MessageModel.find({
                conversationId: conversationId.toString(),
                'media.filename': safePath.cleanName
            });
            const docs = await (q && typeof q.sort === 'function' ? q.sort({ createdAt: -1 }) : q);
            const activeMediaMsg = (docs || []).find(
                (m) =>
                    m &&
                    String(m.conversationId) === conversationId.toString() &&
                    m.media?.filename === safePath.cleanName &&
                    !m.isDeleted
            );
            if (!activeMediaMsg) {
                return res.status(404).json({ message: 'Media not found' });
            }
        }

        try {
            await fs.promises.access(safePath.resolvedFile, fs.constants.R_OK);
        } catch (_err) {
            return res.status(404).json({ message: 'Media file not found' });
        }

        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.sendFile(safePath.resolvedFile);
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// DELETE /message/:messageId - Soft-delete a message for everyone (original sender only)
export const deleteMessage = async (req, res) => {
    const { messageId } = req.params;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    if (!mongoose.Types.ObjectId.isValid(messageId)) {
        return res.status(400).json({ message: 'Invalid message ID' });
    }

    try {
        const messageDoc = await MessageModel.findById(messageId);
        if (!messageDoc) {
            return res.status(404).json({ message: 'Message not found' });
        }

        const convIdStr = messageDoc.conversationId?.toString() || '';
        const conversation = await ConversationModel.findById(convIdStr);
        if (!conversation) {
            return res.status(404).json({ message: 'Conversation not found' });
        }

        const requesterStr = requesterId.toString();
        const participants = (conversation.participants || []).map(String);
        if (!participants.includes(requesterStr)) {
            return res.status(403).json({ message: 'Access denied: You are not a participant in this conversation' });
        }

        if (String(messageDoc.senderId) !== requesterStr) {
            return res.status(403).json({ message: 'Access denied: You can only delete your own messages' });
        }

        const otherId = participants.find((id) => id !== requesterStr) || '';
        const userMap = await batchFetchSendersMap([requesterStr, otherId]);

        if (messageDoc.isDeleted) {
            return res.status(200).json({
                message: serializeMessage(messageDoc, userMap),
                conversation: serializeConversation(conversation, requesterStr, userMap)
            });
        }

        const originalMediaFilename = messageDoc.media?.filename || null;
        const deletedAt = new Date();
        let updatedMessageDoc = null;
        let performedDelete = false;

        // Atomic conditional update prevents concurrent double-delete races
        if (
            mongoose.connection?.readyState === 1 ||
            MessageModel.findOneAndUpdate !== mongoose.Model.findOneAndUpdate
        ) {
            const resDoc = await MessageModel.findOneAndUpdate(
                {
                    _id: messageId,
                    senderId: requesterStr,
                    isDeleted: { $ne: true }
                },
                {
                    $set: {
                        isDeleted: true,
                        deletedAt,
                        content: '',
                        media: null
                    }
                },
                { new: true }
            );
            if (resDoc) {
                updatedMessageDoc = resDoc;
                performedDelete = true;
            }
        } else if (MessageModel.findByIdAndUpdate !== mongoose.Model.findByIdAndUpdate) {
            const resDoc = await MessageModel.findByIdAndUpdate(
                messageId,
                {
                    $set: {
                        isDeleted: true,
                        deletedAt,
                        content: '',
                        media: null
                    }
                },
                { new: true }
            );
            if (resDoc) {
                updatedMessageDoc = resDoc;
                performedDelete = true;
            }
        } else {
            Object.assign(messageDoc, { isDeleted: true, deletedAt, content: '', media: null });
            if (typeof messageDoc.save === 'function') {
                await messageDoc.save();
            }
            updatedMessageDoc = messageDoc;
            performedDelete = true;
        }

        if (!performedDelete) {
            const latestDoc = await MessageModel.findById(messageId);
            return res.status(200).json({
                message: serializeMessage(latestDoc || messageDoc, userMap),
                conversation: serializeConversation(conversation, requesterStr, userMap)
            });
        }

        if (originalMediaFilename) {
            await cleanupChatMediaIfUnreferenced(originalMediaFilename, messageId);
        }

        // Scrub deleted message preview from notifications so deleted content is not exposed there
        if (
            mongoose.connection?.readyState === 1 ||
            NotificationModel.updateMany !== mongoose.Model.updateMany
        ) {
            try {
                await NotificationModel.updateMany(
                    { messageId: String(messageId), type: 'message' },
                    { $set: { message: 'deleted a message' } }
                );
            } catch (_err) {
                // Best-effort notification scrub
            }
        }

        // Determine if deleted message is the latest message in conversation and update summary conditionally
        let isLatestMessage = false;
        if (
            mongoose.connection?.readyState === 1 ||
            MessageModel.find !== mongoose.Model.find
        ) {
            const q = MessageModel.find({ conversationId: convIdStr });
            const allMsgs = await (q && typeof q.sort === 'function' ? q.sort({ createdAt: -1, _id: -1 }) : q);
            const sortedMsgs = (allMsgs || [])
                .filter((m) => m && String(m.conversationId) === convIdStr)
                .sort((a, b) => {
                    const diff = new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
                    if (diff !== 0) return diff;
                    return (b._id || '').toString().localeCompare((a._id || '').toString());
                });
            if (sortedMsgs.length > 0 && String(sortedMsgs[0]._id) === String(messageId)) {
                isLatestMessage = true;
            }
        } else {
            const lastMsgTime = conversation.lastMessage?.createdAt
                ? new Date(conversation.lastMessage.createdAt).getTime()
                : null;
            const deletedTime = updatedMessageDoc.createdAt
                ? new Date(updatedMessageDoc.createdAt).getTime()
                : null;
            if (lastMsgTime !== null && deletedTime !== null && lastMsgTime === deletedTime) {
                isLatestMessage = true;
            }
        }

        let updatedConv = conversation;
        if (isLatestMessage) {
            const deletedCreatedAt =
                updatedMessageDoc.createdAt || conversation.lastMessage?.createdAt || deletedAt;
            const nextLastMessage = {
                text: 'This message was deleted',
                senderId: requesterStr,
                createdAt: deletedCreatedAt,
                messageType: updatedMessageDoc.messageType || 'text',
                isDeleted: true
            };

            if (mongoose.connection?.readyState === 1) {
                updatedConv =
                    (await ConversationModel.findOneAndUpdate(
                        {
                            _id: convIdStr,
                            $or: [
                                { 'lastMessage.createdAt': { $lte: deletedCreatedAt } },
                                { 'lastMessage.createdAt': null }
                            ]
                        },
                        { $set: { lastMessage: nextLastMessage } },
                        { new: true }
                    )) || conversation;
            } else if (ConversationModel.findByIdAndUpdate !== mongoose.Model.findByIdAndUpdate) {
                const currentLastTs = conversation.lastMessage?.createdAt
                    ? new Date(conversation.lastMessage.createdAt).getTime()
                    : null;
                const deletedTs = deletedCreatedAt ? new Date(deletedCreatedAt).getTime() : null;
                if (currentLastTs === null || deletedTs === null || currentLastTs <= deletedTs) {
                    updatedConv =
                        (await ConversationModel.findByIdAndUpdate(
                            convIdStr,
                            { $set: { lastMessage: nextLastMessage } },
                            { new: true }
                        )) || conversation;
                }
            } else {
                conversation.lastMessage = nextLastMessage;
            }
        }

        const serializedDeleted = serializeMessage(updatedMessageDoc, userMap);
        const senderConv = serializeConversation(updatedConv, requesterStr, userMap);
        const recipientConv = otherId ? serializeConversation(updatedConv, otherId, userMap) : null;

        if (otherId && otherId !== requesterStr) {
            emitToUser(otherId, 'message:deleted', {
                conversationId: convIdStr,
                message: serializedDeleted,
                conversation: recipientConv
            });
        }
        emitToUser(requesterStr, 'message:deleted', {
            conversationId: convIdStr,
            message: serializedDeleted,
            conversation: senderConv
        });

        return res.status(200).json({
            message: serializedDeleted,
            conversation: senderConv
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// PUT /message/:conversationId/read - Batch mark incoming unread messages in conversation as read
export const markConversationMessagesRead = async (req, res) => {
    const { conversationId } = req.params;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return res.status(400).json({ message: 'Invalid conversation ID' });
    }

    try {
        const result = await applyReadReceipt({
            conversationId,
            readerId: requesterId
        });

        if (!result.ok) {
            const status = result.message?.includes('not found') ? 404 : 403;
            return res.status(status).json({ message: result.message || 'Access denied' });
        }

        return res.status(200).json({
            conversationId: conversationId.toString(),
            updatedIds: result.updatedIds || [],
            readAt: result.readAt || null
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};
