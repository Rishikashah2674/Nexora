import mongoose from 'mongoose';
import ConversationModel, { buildParticipantsKey } from '../Models/conversationModel.js';
import MessageModel from '../Models/messageModel.js';
import UserModel from '../Models/userModel.js';
import { shouldVerifyUserSession } from '../Middleware/authMiddleWare.js';
import { buildPublicAuthorSummary } from './PostController.js';

export const serializeConversation = (convDoc, requesterId, userMap = new Map(), unreadCount = 0) => {
    const raw = convDoc?._doc ? { ...convDoc._doc } : { ...convDoc };
    const participants = Array.isArray(raw.participants) ? raw.participants.map(String) : [];
    const requesterStr = requesterId ? requesterId.toString() : '';
    const otherId = participants.find((id) => id !== requesterStr) || participants[0] || '';
    const otherDoc = userMap.get(otherId) || null;

    return {
        _id: raw._id,
        participants,
        otherParticipant: buildPublicAuthorSummary(otherDoc, otherId),
        lastMessage: raw.lastMessage || {
            text: '',
            senderId: null,
            createdAt: null,
            messageType: 'text'
        },
        lastMessageAt: raw.lastMessageAt || raw.updatedAt || raw.createdAt || null,
        unreadCount: Number.isFinite(unreadCount) ? unreadCount : 0,
        createdAt: raw.createdAt || null,
        updatedAt: raw.updatedAt || null
    };
};

const batchFetchUsersMap = async (userIds = []) => {
    const userMap = new Map();
    const cleanIds = [...new Set(userIds.filter(Boolean).map(String))];
    if (cleanIds.length === 0) return userMap;

    const queryIds =
        mongoose.connection?.readyState === 1
            ? cleanIds.filter((id) => mongoose.Types.ObjectId.isValid(id))
            : cleanIds;
    if (queryIds.length === 0) return userMap;

    const shouldQuery =
        mongoose.connection?.readyState === 1 ||
        UserModel.find !== mongoose.Model.find;

    if (shouldQuery) {
        const users = await UserModel.find({ _id: { $in: queryIds } });
        for (const u of (users || [])) {
            if (u && u._id) {
                userMap.set(u._id.toString(), u);
            }
        }
    }
    return userMap;
};

// POST /conversation - Create or return existing 1-to-1 conversation
export const createOrGetConversation = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const rawRecipient =
        req.body?.recipientId ||
        req.body?.receiverId ||
        req.body?.participantId ||
        req.body?.userId;

    if (!rawRecipient || !mongoose.Types.ObjectId.isValid(rawRecipient.toString())) {
        return res.status(400).json({ message: 'Valid recipient user ID is required' });
    }

    const requesterStr = requesterId.toString();
    const recipientStr = rawRecipient.toString();

    if (requesterStr === recipientStr) {
        return res.status(400).json({ message: 'You cannot start a conversation with yourself' });
    }

    try {
        let recipientUser = null;
        if (shouldVerifyUserSession()) {
            const requesterUser = await UserModel.findById(requesterStr);
            if (!requesterUser || requesterUser.isDeactivated || requesterUser.isBanned) {
                return res.status(403).json({ message: 'Access Denied: Account is inactive or banned' });
            }

            recipientUser = await UserModel.findById(recipientStr);
            if (!recipientUser || recipientUser.isDeactivated || recipientUser.isBanned) {
                return res.status(404).json({ message: 'User not found or unavailable' });
            }
        }

        const participantsKey = buildParticipantsKey(requesterStr, recipientStr);
        const sortedParticipants = [requesterStr, recipientStr].sort();

        // Check existing conversation first so ongoing private chats stay accessible
        let existing = null;
        if (
            mongoose.connection?.readyState === 1 ||
            ConversationModel.findOne !== mongoose.Model.findOne
        ) {
            existing = await ConversationModel.findOne({ participantsKey });
        }

        if (!existing && recipientUser?.isPrivate) {
            const followers = (recipientUser.followers || []).map(String);
            const following = (recipientUser.following || []).map(String);
            const canMessagePrivateUser =
                followers.includes(requesterStr) || following.includes(requesterStr);
            if (!canMessagePrivateUser) {
                return res.status(403).json({
                    message: 'This account is private. Follow this user to start a conversation.'
                });
            }
        }

        let conversation = existing;
        let createdNew = false;

        if (!conversation) {
            if (
                mongoose.connection?.readyState === 1 ||
                ConversationModel.findOneAndUpdate !== mongoose.Model.findOneAndUpdate
            ) {
                conversation = await ConversationModel.findOneAndUpdate(
                    { participantsKey },
                    {
                        $setOnInsert: {
                            participants: sortedParticipants,
                            participantsKey,
                            lastMessage: {
                                text: '',
                                senderId: null,
                                createdAt: null,
                                messageType: 'text'
                            },
                            lastMessageAt: new Date()
                        }
                    },
                    { upsert: true, new: true }
                );
                createdNew = true;
            } else {
                conversation = new ConversationModel({
                    participants: sortedParticipants,
                    participantsKey,
                    lastMessage: {
                        text: '',
                        senderId: null,
                        createdAt: null,
                        messageType: 'text'
                    },
                    lastMessageAt: new Date()
                });
                await conversation.save();
                createdNew = true;
            }
        }

        const userMap = new Map();
        if (recipientUser) {
            userMap.set(recipientStr, recipientUser);
        } else {
            const fetched = await batchFetchUsersMap([recipientStr]);
            if (fetched.has(recipientStr)) userMap.set(recipientStr, fetched.get(recipientStr));
        }

        return res.status(createdNew ? 201 : 200).json({
            conversation: serializeConversation(conversation, requesterStr, userMap)
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// GET /conversation - List authenticated user's conversations sorted by most recent activity
export const getUserConversations = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const requesterStr = requesterId.toString();
        const queryOrResult = ConversationModel.find({ participants: requesterStr });
        let convDocs = await (
            queryOrResult && typeof queryOrResult.sort === 'function'
                ? queryOrResult.sort({ lastMessageAt: -1, updatedAt: -1 })
                : queryOrResult
        );

        // Enforce strict participant filtering and newest-activity sort
        convDocs = (convDocs || [])
            .filter((c) => Array.isArray(c?.participants) && c.participants.map(String).includes(requesterStr))
            .sort(
                (a, b) =>
                    new Date(b.lastMessageAt || b.updatedAt || b.createdAt || 0).getTime() -
                    new Date(a.lastMessageAt || a.updatedAt || a.createdAt || 0).getTime()
            );

        const otherUserIds = convDocs
            .map((c) => c.participants.map(String).find((id) => id !== requesterStr))
            .filter(Boolean);

        const userMap = await batchFetchUsersMap(otherUserIds);

        const unreadMap = new Map();
        const convIds = convDocs.map((c) => c?._id?.toString()).filter(Boolean);
        if (convIds.length > 0 && mongoose.connection?.readyState === 1) {
            const agg = await MessageModel.aggregate([
                {
                    $match: {
                        conversationId: { $in: convIds },
                        senderId: { $ne: requesterStr },
                        readAt: null,
                        isDeleted: { $ne: true }
                    }
                },
                {
                    $group: {
                        _id: '$conversationId',
                        count: { $sum: 1 }
                    }
                }
            ]);
            for (const row of (agg || [])) {
                if (row?._id) unreadMap.set(String(row._id), row.count || 0);
            }
        }

        const conversations = convDocs.map((c) =>
            serializeConversation(
                c,
                requesterStr,
                userMap,
                unreadMap.get(c?._id?.toString()) || 0
            )
        );

        return res.status(200).json({ conversations });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// GET /conversation/:conversationId - Fetch single conversation details (participant only)
export const getConversationById = async (req, res) => {
    const { conversationId } = req.params;
    const requesterId = req.userId;

    if (!requesterId) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return res.status(400).json({ message: 'Invalid conversation ID' });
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

        const otherId = participants.find((id) => id !== requesterStr) || '';
        const userMap = await batchFetchUsersMap([otherId]);

        return res.status(200).json({
            conversation: serializeConversation(conversation, requesterStr, userMap)
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};
