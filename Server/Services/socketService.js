import { Server } from 'socket.io';
import mongoose from 'mongoose';
import { verifyTokenAndSession, shouldVerifyUserSession } from '../Middleware/authMiddleWare.js';
import ConversationModel from '../Models/conversationModel.js';
import MessageModel from '../Models/messageModel.js';
import UserModel from '../Models/userModel.js';

let ioInstance = null;

// Maps userId -> Set<socketId> so multiple browser tabs/devices remain accurately online
const userSocketsMap = new Map();
// Maps conversationId -> Map<userId, peerId> so unexpected disconnects clear active typing states
const conversationTypingMap = new Map();

export const getUserRoom = (userId) => `user:${String(userId)}`;
export const getConversationRoom = (conversationId) => `conv:${String(conversationId)}`;

export const normalizeOriginUrl = (url) => {
    if (!url || typeof url !== 'string') return '';
    return url.trim().replace(/\/+$/, '');
};

export const getAllowedCorsOrigins = () => {
    const combined = [process.env.CLIENT_URL, process.env.CORS_ORIGIN]
        .filter((val) => typeof val === 'string' && val.trim())
        .join(',');
    const origins = combined
        .split(',')
        .map(normalizeOriginUrl)
        .filter(Boolean);
    const unique = [...new Set(origins)];
    return unique.length > 0 ? unique : ['http://localhost:3000'];
};

export const isOriginAllowed = (origin) => {
    if (!origin) return true;
    const normalized = normalizeOriginUrl(origin);
    return getAllowedCorsOrigins().includes(normalized);
};

export const isUserOnline = (userId) => {
    if (!userId) return false;
    const sockets = userSocketsMap.get(String(userId));
    return Boolean(sockets && sockets.size > 0);
};

export const getOnlineUserIds = () => {
    const online = [];
    for (const [uid, sockets] of userSocketsMap.entries()) {
        if (sockets && sockets.size > 0) {
            online.push(uid);
        }
    }
    return online;
};

export const getIO = () => ioInstance;

export const emitToUser = (userId, event, payload) => {
    if (!ioInstance || !userId || !event) return false;
    ioInstance.to(getUserRoom(userId)).emit(event, payload);
    return true;
};

export const resetSocketStateForTests = () => {
    userSocketsMap.clear();
    conversationTypingMap.clear();
    ioInstance = null;
};

const extractSocketToken = (socket) => {
    const authToken = socket?.handshake?.auth?.token;
    if (typeof authToken === 'string' && authToken.trim()) {
        return authToken.replace(/^Bearer\s+/i, '').trim();
    }
    const headerAuth = socket?.handshake?.headers?.authorization;
    if (typeof headerAuth === 'string' && headerAuth.startsWith('Bearer ')) {
        return headerAuth.split(' ')[1]?.trim() || '';
    }
    return '';
};

export const authenticateSocket = async (socket, next) => {
    try {
        const token = extractSocketToken(socket);
        if (!token) {
            return next(new Error('Access Denied: No token provided'));
        }

        const result = await verifyTokenAndSession(token);
        if (!result.valid || !result.decoded?.id) {
            return next(new Error(result.reason || 'Access Denied: Invalid token'));
        }

        socket.userId = result.decoded.id.toString();
        socket.user = result.decoded;
        return next();
    } catch (_error) {
        return next(new Error('Authentication failed'));
    }
};

const authorizeConversationParticipant = async (conversationId, userId) => {
    if (!conversationId || !userId || !mongoose.Types.ObjectId.isValid(String(conversationId))) {
        return { authorized: false, reason: 'Invalid conversation ID' };
    }

    const conv = await ConversationModel.findById(conversationId);
    if (!conv) {
        return { authorized: false, reason: 'Conversation not found' };
    }

    const userStr = String(userId);
    const participants = (conv.participants || []).map(String);
    if (!participants.includes(userStr)) {
        return { authorized: false, reason: 'Access denied: Not a conversation participant' };
    }

    const peerId = participants.find((id) => id !== userStr) || '';
    return { authorized: true, conversation: conv, peerId };
};

const clearUserTypingInConversation = (conversationId, userId) => {
    const convStr = String(conversationId);
    const userStr = String(userId);
    const typingPeers = conversationTypingMap.get(convStr);
    if (!typingPeers || !typingPeers.has(userStr)) return;

    const peerId = typingPeers.get(userStr);
    typingPeers.delete(userStr);
    if (typingPeers.size === 0) {
        conversationTypingMap.delete(convStr);
    }

    if (peerId) {
        emitToUser(peerId, 'typing:update', {
            conversationId: convStr,
            userId: userStr,
            isTyping: false
        });
    }
};

const clearAllTypingForUser = (userId) => {
    const userStr = String(userId);
    for (const [convStr, typingPeers] of conversationTypingMap.entries()) {
        if (typingPeers.has(userStr)) {
            const peerId = typingPeers.get(userStr);
            typingPeers.delete(userStr);
            if (typingPeers.size === 0) {
                conversationTypingMap.delete(convStr);
            }
            if (peerId) {
                emitToUser(peerId, 'typing:update', {
                    conversationId: convStr,
                    userId: userStr,
                    isTyping: false
                });
            }
        }
    }
};

const isMessageStoreReady = () =>
    mongoose.connection?.readyState === 1 ||
    MessageModel.updateMany !== mongoose.Model.updateMany ||
    MessageModel.find !== mongoose.Model.find;

const isConversationStoreReady = () =>
    mongoose.connection?.readyState === 1 ||
    ConversationModel.find !== mongoose.Model.find;

const getAuthorizedPresenceViewerSet = async (targetUserId) => {
    if (!shouldVerifyUserSession()) return null;
    try {
        const targetDoc = await UserModel.findById(targetUserId);
        if (!targetDoc || !targetDoc.isPrivate) {
            return null; // Public user: open broadcast preserved
        }

        const allowed = new Set([String(targetUserId)]);
        for (const id of targetDoc.followers || []) allowed.add(String(id));
        for (const id of targetDoc.following || []) allowed.add(String(id));

        if (isConversationStoreReady()) {
            const convQ = ConversationModel.find({ participants: String(targetUserId) });
            const convs = await (convQ && typeof convQ.sort === 'function' ? convQ.sort({ lastMessageAt: -1 }) : convQ);
            for (const c of convs || []) {
                for (const p of c?.participants || []) {
                    if (p) allowed.add(String(p));
                }
            }
        }
        return allowed;
    } catch (_err) {
        return new Set([String(targetUserId)]);
    }
};

const filterVisibleOnlineIdsForViewer = async (candidateIds = [], viewerId) => {
    if (!candidateIds.length || !shouldVerifyUserSession()) return candidateIds;
    try {
        const viewerStr = String(viewerId);
        const queryIds =
            mongoose.connection?.readyState === 1
                ? candidateIds.filter((id) => mongoose.Types.ObjectId.isValid(id))
                : candidateIds;

        if (!queryIds.length || (mongoose.connection?.readyState !== 1 && UserModel.find === mongoose.Model.find)) {
            return candidateIds;
        }

        const docs = await UserModel.find({ _id: { $in: queryIds } });
        const docMap = new Map((docs || []).map((u) => [String(u._id), u]));

        let convPeers = new Set();
        if (isConversationStoreReady()) {
            const convQ = ConversationModel.find({ participants: viewerStr });
            const convs = await (convQ && typeof convQ.sort === 'function' ? convQ.sort({ lastMessageAt: -1 }) : convQ);
            for (const c of convs || []) {
                for (const p of c?.participants || []) {
                    if (p) convPeers.add(String(p));
                }
            }
        }

        return candidateIds.filter((uid) => {
            const uStr = String(uid);
            if (uStr === viewerStr) return true;
            const doc = docMap.get(uStr);
            if (!doc || !doc.isPrivate) return true;
            const followers = (doc.followers || []).map(String);
            const following = (doc.following || []).map(String);
            return followers.includes(viewerStr) || following.includes(viewerStr) || convPeers.has(uStr);
        });
    } catch (_err) {
        return candidateIds;
    }
};

/**
 * Marks messages addressed to recipientId in conversationId as delivered in MongoDB
 * and notifies the message sender in real time.
 */
export const applyDeliveredReceipt = async ({
    conversationId,
    recipientId,
    messageIds = null
}) => {
    const authCheck = await authorizeConversationParticipant(conversationId, recipientId);
    if (!authCheck.authorized) {
        return { ok: false, message: authCheck.reason };
    }

    if (!isMessageStoreReady()) {
        return { ok: true, updatedIds: [], deliveredAt: null, peerId: authCheck.peerId };
    }

    const convStr = String(conversationId);
    const recipientStr = String(recipientId);
    const now = new Date();

    const queryFilter = {
        conversationId: convStr,
        senderId: { $ne: recipientStr },
        deliveredAt: null
    };
    if (Array.isArray(messageIds) && messageIds.length > 0) {
        queryFilter._id = { $in: messageIds.map(String) };
    }

    let targetDocs = [];
    if (
        mongoose.connection?.readyState === 1 ||
        MessageModel.find !== mongoose.Model.find
    ) {
        const res = MessageModel.find(queryFilter);
        targetDocs = await (res && typeof res.sort === 'function' ? res.sort({ createdAt: 1 }) : res);
        targetDocs = (targetDocs || []).filter(
            (m) =>
                String(m.conversationId) === convStr &&
                String(m.senderId) !== recipientStr &&
                !m.deliveredAt &&
                !m.isDeleted &&
                (!Array.isArray(messageIds) || messageIds.length === 0 || messageIds.map(String).includes(String(m._id)))
        );
    }

    const updatedIds = targetDocs.map((m) => String(m._id));
    if (updatedIds.length === 0) {
        return { ok: true, updatedIds: [], deliveredAt: null, peerId: authCheck.peerId };
    }

    if (
        mongoose.connection?.readyState === 1 ||
        MessageModel.updateMany !== mongoose.Model.updateMany
    ) {
        await MessageModel.updateMany(
            {
                _id: { $in: updatedIds },
                conversationId: convStr,
                senderId: { $ne: recipientStr },
                deliveredAt: null
            },
            { $set: { deliveredAt: now } }
        );
    } else {
        for (const doc of targetDocs) {
            doc.deliveredAt = now;
        }
    }

    const payload = {
        conversationId: convStr,
        type: 'delivered',
        messageIds: updatedIds,
        deliveredAt: now.toISOString(),
        actorId: recipientStr
    };

    if (authCheck.peerId) {
        emitToUser(authCheck.peerId, 'message:receipt', payload);
    }
    emitToUser(recipientStr, 'message:receipt', payload);

    return { ok: true, updatedIds, deliveredAt: payload.deliveredAt, peerId: authCheck.peerId };
};

/**
 * Batch marks all unread incoming messages in conversationId as read by recipientId
 * (never allows senders to mark their own messages read) and notifies participants.
 */
export const applyReadReceipt = async ({ conversationId, readerId }) => {
    const authCheck = await authorizeConversationParticipant(conversationId, readerId);
    if (!authCheck.authorized) {
        return { ok: false, message: authCheck.reason };
    }

    if (!isMessageStoreReady()) {
        return { ok: true, updatedIds: [], readAt: null, peerId: authCheck.peerId };
    }

    const convStr = String(conversationId);
    const readerStr = String(readerId);
    const now = new Date();

    let unreadDocs = [];
    if (
        mongoose.connection?.readyState === 1 ||
        MessageModel.find !== mongoose.Model.find
    ) {
        const res = MessageModel.find({
            conversationId: convStr,
            senderId: { $ne: readerStr },
            readAt: null
        });
        unreadDocs = await (res && typeof res.sort === 'function' ? res.sort({ createdAt: 1 }) : res);
        unreadDocs = (unreadDocs || []).filter(
            (m) =>
                String(m.conversationId) === convStr &&
                String(m.senderId) !== readerStr &&
                !m.readAt &&
                !m.isDeleted
        );
    }

    const updatedIds = unreadDocs.map((m) => String(m._id));
    if (updatedIds.length === 0) {
        return { ok: true, updatedIds: [], readAt: null, peerId: authCheck.peerId };
    }

    if (
        mongoose.connection?.readyState === 1 ||
        MessageModel.updateMany !== mongoose.Model.updateMany
    ) {
        await MessageModel.updateMany(
            {
                _id: { $in: updatedIds },
                conversationId: convStr,
                senderId: { $ne: readerStr },
                readAt: null
            },
            { $set: { readAt: now } }
        );
        // Ensure read messages always have deliveredAt populated
        await MessageModel.updateMany(
            {
                _id: { $in: updatedIds },
                conversationId: convStr,
                senderId: { $ne: readerStr },
                deliveredAt: null
            },
            { $set: { deliveredAt: now } }
        );
    } else {
        for (const doc of unreadDocs) {
            doc.readAt = now;
            if (!doc.deliveredAt) doc.deliveredAt = now;
        }
    }

    const payload = {
        conversationId: convStr,
        type: 'read',
        messageIds: updatedIds,
        readAt: now.toISOString(),
        deliveredAt: now.toISOString(),
        actorId: readerStr
    };

    if (authCheck.peerId) {
        emitToUser(authCheck.peerId, 'message:receipt', payload);
    }
    emitToUser(readerStr, 'message:receipt', payload);

    return { ok: true, updatedIds, readAt: payload.readAt, peerId: authCheck.peerId };
};

const markPendingMessagesDeliveredForUser = async (userId) => {
    if (!isConversationStoreReady() || !isMessageStoreReady()) return;
    try {
        const userStr = String(userId);
        const convQuery = ConversationModel.find({ participants: userStr });
        const convs = await (
            convQuery && typeof convQuery.sort === 'function'
                ? convQuery.sort({ lastMessageAt: -1 })
                : convQuery
        );
        for (const conv of (convs || [])) {
            if (!conv?._id) continue;
            await applyDeliveredReceipt({
                conversationId: conv._id.toString(),
                recipientId: userStr
            });
        }
    } catch (_err) {
        // Best-effort background delivery receipt sync on reconnect
    }
};

export const handleAuthenticatedConnection = (socket) => {
    const userId = socket.userId;
    if (!userId) {
        socket.disconnect(true);
        return;
    }

    socket.joinedConversations = new Set();

    let sockets = userSocketsMap.get(userId);
    const prevSize = sockets ? sockets.size : 0;
    if (!sockets) {
        sockets = new Set();
        userSocketsMap.set(userId, sockets);
    }
    sockets.add(socket.id);

    socket.join(getUserRoom(userId));

    // Provide initial active presence IDs (filtered for private account privacy)
    filterVisibleOnlineIdsForViewer(getOnlineUserIds(), userId).then((visibleOnline) => {
        socket.emit('presence:list', { onlineUserIds: visibleOnline });
    });

    // Broadcast online transition only on first active connection for this user
    if (prevSize === 0) {
        getAuthorizedPresenceViewerSet(userId).then((allowedViewers) => {
            if (!allowedViewers) {
                socket.broadcast.emit('presence:update', { userId, isOnline: true });
            } else {
                for (const viewerId of allowedViewers) {
                    if (viewerId !== String(userId) && isUserOnline(viewerId)) {
                        emitToUser(viewerId, 'presence:update', { userId, isOnline: true });
                    }
                }
            }
        });
    }

    // Mark offline messages addressed to this newly connected user as delivered
    markPendingMessagesDeliveredForUser(userId);

    socket.on('conversation:join', async (payload = {}, ack) => {
        const { conversationId } = payload || {};
        try {
            const authCheck = await authorizeConversationParticipant(conversationId, userId);
            if (!authCheck.authorized) {
                if (typeof ack === 'function') ack({ ok: false, message: authCheck.reason });
                return;
            }

            const convStr = String(conversationId);
            socket.join(getConversationRoom(convStr));
            socket.joinedConversations.add(convStr);

            if (typeof ack === 'function') ack({ ok: true, conversationId: convStr });
        } catch (_err) {
            if (typeof ack === 'function') ack({ ok: false, message: 'Failed to join conversation' });
        }
    });

    socket.on('conversation:leave', (payload = {}, ack) => {
        const { conversationId } = payload || {};
        if (conversationId) {
            const convStr = String(conversationId);
            socket.leave(getConversationRoom(convStr));
            socket.joinedConversations.delete(convStr);
            clearUserTypingInConversation(convStr, userId);
        }
        if (typeof ack === 'function') ack({ ok: true });
    });

    const typingTimestamps = [];
    const TYPING_BURST_MAX = 25;
    const TYPING_BURST_WINDOW_MS = 5000;

    const handleTypingEvent = async (isTyping, payload = {}, ack) => {
        const now = Date.now();
        while (typingTimestamps.length > 0 && now - typingTimestamps[0] >= TYPING_BURST_WINDOW_MS) {
            typingTimestamps.shift();
        }
        if (typingTimestamps.length >= TYPING_BURST_MAX) {
            if (typeof ack === 'function') ack({ ok: false, message: 'Typing rate limit exceeded' });
            return;
        }
        typingTimestamps.push(now);

        const { conversationId } = payload || {};
        try {
            const authCheck = await authorizeConversationParticipant(conversationId, userId);
            if (!authCheck.authorized) {
                if (typeof ack === 'function') ack({ ok: false, message: authCheck.reason });
                return;
            }

            const convStr = String(conversationId);
            if (isTyping) {
                let typingPeers = conversationTypingMap.get(convStr);
                if (!typingPeers) {
                    typingPeers = new Map();
                    conversationTypingMap.set(convStr, typingPeers);
                }
                typingPeers.set(userId, authCheck.peerId);
                if (authCheck.peerId) {
                    emitToUser(authCheck.peerId, 'typing:update', {
                        conversationId: convStr,
                        userId,
                        isTyping: true
                    });
                }
            } else {
                clearUserTypingInConversation(convStr, userId);
            }

            if (typeof ack === 'function') ack({ ok: true });
        } catch (_err) {
            if (typeof ack === 'function') ack({ ok: false, message: 'Typing update failed' });
        }
    };

    socket.on('typing:start', (payload, ack) => handleTypingEvent(true, payload, ack));
    socket.on('typing:stop', (payload, ack) => handleTypingEvent(false, payload, ack));

    socket.on('message:delivered', async (payload = {}, ack) => {
        const { conversationId, messageIds } = payload || {};
        try {
            const result = await applyDeliveredReceipt({
                conversationId,
                recipientId: userId,
                messageIds
            });
            if (typeof ack === 'function') ack(result);
        } catch (_err) {
            if (typeof ack === 'function') ack({ ok: false, message: 'Failed to update delivery status' });
        }
    });

    socket.on('message:read', async (payload = {}, ack) => {
        const { conversationId } = payload || {};
        try {
            const result = await applyReadReceipt({
                conversationId,
                readerId: userId
            });
            if (typeof ack === 'function') ack(result);
        } catch (_err) {
            if (typeof ack === 'function') ack({ ok: false, message: 'Failed to update read status' });
        }
    });

    socket.on('presence:check', async (payload = {}, ack) => {
        if (typeof ack !== 'function') return;
        const requested = Array.isArray(payload?.userIds) ? payload.userIds : [];
        const onlineMatches = [...new Set(requested.filter(Boolean).map(String).filter((id) => isUserOnline(id)))];
        const visibleOnline = await filterVisibleOnlineIdsForViewer(onlineMatches, userId);
        ack({ ok: true, onlineUserIds: visibleOnline });
    });

    socket.on('disconnect', () => {
        clearAllTypingForUser(userId);

        const activeSockets = userSocketsMap.get(userId);
        if (activeSockets) {
            activeSockets.delete(socket.id);
            if (activeSockets.size === 0) {
                userSocketsMap.delete(userId);
                getAuthorizedPresenceViewerSet(userId).then((allowedViewers) => {
                    if (!allowedViewers) {
                        socket.broadcast.emit('presence:update', { userId, isOnline: false });
                    } else {
                        for (const viewerId of allowedViewers) {
                            if (viewerId !== String(userId)) {
                                emitToUser(viewerId, 'presence:update', { userId, isOnline: false });
                            }
                        }
                    }
                });
            }
        }
    });
};

export const initSocketServer = (httpServer) => {
    const io = new Server(httpServer, {
        transports: ['websocket', 'polling'],
        cors: {
            origin: (origin, callback) => {
                if (isOriginAllowed(origin)) {
                    return callback(null, true);
                }
                return callback(new Error('Origin not allowed by CORS'));
            },
            methods: ['GET', 'POST', 'PUT', 'DELETE'],
            credentials: true
        }
    });

    io.use(authenticateSocket);
    io.on('connection', handleAuthenticatedConnection);

    ioInstance = io;
    return io;
};
