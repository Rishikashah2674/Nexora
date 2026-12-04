import { io } from 'socket.io-client';
import {
    fetchConversations,
    fetchMessages,
    abortAllInFlightChatUploads
} from '../actions/MessageAction';

const rawSocketUrl = (process.env.REACT_APP_API_URL || '').trim().replace(/\/+$/, '');
const SOCKET_URL =
    rawSocketUrl || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5000');

let socketInstance = null;
let activeToken = null;
let activeUserId = null;
let hasDisconnectedOnce = false;

export const getSocket = () => socketInstance;

const emitStatus = (dispatch, status) => {
    if (typeof dispatch === 'function') {
        dispatch({ type: 'SOCKET_STATUS_CHANGE', status });
    }
};

export const detachSocketListeners = (socket) => {
    if (!socket || typeof socket.off !== 'function') return;
    socket.off('connect');
    socket.off('disconnect');
    socket.off('connect_error');
    socket.off('presence:list');
    socket.off('presence:update');
    socket.off('typing:update');
    socket.off('message:new');
    socket.off('message:deleted');
    socket.off('message:receipt');
    socket.off('notification:new');
    socket.off('notification:removed');
    socket.off('notification:unread_count');
    socket.off('follow_request:updated');
    if (socket.io && typeof socket.io.off === 'function') {
        socket.io.off('reconnect_attempt');
        socket.io.off('reconnect_failed');
    }
};

export const bindSocketEventHandlers = (socket, { dispatch, getState }) => {
    if (!socket || typeof dispatch !== 'function') return;
    detachSocketListeners(socket);

    socket.on('connect', () => {
        emitStatus(dispatch, 'connected');
        const state = typeof getState === 'function' ? getState() : {};
        const selectedConvId = state?.messageReducer?.selectedConversationId;
        if (selectedConvId) {
            socket.emit('conversation:join', { conversationId: selectedConvId });
        }

        // Resync missed conversations/messages/receipts after a reconnect
        if (hasDisconnectedOnce) {
            hasDisconnectedOnce = false;
            dispatch(fetchConversations()).catch(() => {});
            if (selectedConvId) {
                dispatch(fetchMessages(selectedConvId, { limit: 25 })).catch(() => {});
            }
        }
    });

    if (socket.io && typeof socket.io.on === 'function') {
        socket.io.on('reconnect_attempt', () => {
            hasDisconnectedOnce = true;
            emitStatus(dispatch, 'reconnecting');
        });
        socket.io.on('reconnect_failed', () => {
            emitStatus(dispatch, 'error');
        });
    }

    socket.on('disconnect', () => {
        hasDisconnectedOnce = true;
        dispatch({ type: 'TYPING_CLEAR_ALL' });
        emitStatus(dispatch, 'disconnected');
    });

    socket.on('connect_error', () => {
        emitStatus(dispatch, 'error');
    });

    socket.on('presence:list', (payload = {}) => {
        dispatch({
            type: 'PRESENCE_LIST_SET',
            onlineUserIds: Array.isArray(payload.onlineUserIds) ? payload.onlineUserIds : []
        });
    });

    socket.on('presence:update', (payload = {}) => {
        if (!payload.userId) return;
        dispatch({
            type: 'PRESENCE_USER_UPDATE',
            userId: String(payload.userId),
            isOnline: Boolean(payload.isOnline)
        });
    });

    socket.on('typing:update', (payload = {}) => {
        if (!payload.conversationId || !payload.userId) return;
        dispatch({
            type: 'TYPING_STATUS_UPDATE',
            conversationId: String(payload.conversationId),
            userId: String(payload.userId),
            isTyping: Boolean(payload.isTyping)
        });
    });

    socket.on('message:new', (payload = {}) => {
        const state = typeof getState === 'function' ? getState() : {};
        const currentUserId = state?.authReducer?.authData?.user?._id
            ? String(state.authReducer.authData.user._id)
            : null;
        const selectedConvId = state?.messageReducer?.selectedConversationId || null;

        const { conversationId, message, conversation } = payload || {};
        if (!conversationId || !message) return;

        dispatch({
            type: 'SOCKET_MESSAGE_RECEIVED',
            conversationId: String(conversationId),
            message,
            conversation,
            currentUserId,
            activeConversationId: selectedConvId
        });

        // Acknowledge delivery and read status strictly from the recipient side
        if (currentUserId && String(message.senderId) !== currentUserId) {
            if (!message.deliveredAt && message._id) {
                socket.emit('message:delivered', {
                    conversationId: String(conversationId),
                    messageIds: [String(message._id)]
                });
            }
            if (selectedConvId && String(selectedConvId) === String(conversationId)) {
                socket.emit('message:read', { conversationId: String(conversationId) });
            }
        }
    });

    socket.on('message:receipt', (payload = {}) => {
        const state = typeof getState === 'function' ? getState() : {};
        const currentUserId = state?.authReducer?.authData?.user?._id
            ? String(state.authReducer.authData.user._id)
            : null;

        dispatch({
            type: 'MESSAGE_RECEIPT_UPDATE',
            data: { ...payload, currentUserId }
        });
    });

    socket.on('message:deleted', (payload = {}) => {
        const state = typeof getState === 'function' ? getState() : {};
        const currentUserId = state?.authReducer?.authData?.user?._id
            ? String(state.authReducer.authData.user._id)
            : null;
        const { conversationId, message, conversation } = payload || {};
        if (!conversationId || !message?._id) return;
        dispatch({
            type: 'SOCKET_MESSAGE_DELETED',
            conversationId: String(conversationId),
            message,
            conversation,
            currentUserId
        });
    });

    socket.on('notification:new', (payload = {}) => {
        if (!payload?.notification) return;
        dispatch({
            type: 'NOTIFICATION_REALTIME_RECEIVED',
            data: payload
        });
    });

    socket.on('notification:removed', (payload = {}) => {
        dispatch({
            type: 'NOTIFICATION_REALTIME_REMOVED',
            data: payload
        });
    });

    socket.on('notification:unread_count', (payload = {}) => {
        if (typeof payload?.unreadCount !== 'number') return;
        dispatch({
            type: 'NOTIFICATION_UNREAD_COUNT_SUCCESS',
            data: { unreadCount: payload.unreadCount }
        });
    });

    socket.on('follow_request:updated', (payload = {}) => {
        const state = typeof getState === 'function' ? getState() : {};
        const currentUserId = state?.authReducer?.authData?.user?._id
            ? String(state.authReducer.authData.user._id)
            : null;
        if (
            currentUserId &&
            payload?.action === 'accepted' &&
            String(payload.requesterId) === currentUserId &&
            payload.targetUserId
        ) {
            dispatch({ type: 'FOLLOW_USER', data: String(payload.targetUserId) });
        }
    });
};

export const connectSocket = ({ token, userId, dispatch, getState, socketFactory = io }) => {
    if (!token || !userId) {
        disconnectSocket(dispatch);
        return null;
    }

    const userStr = String(userId);
    if (
        socketInstance &&
        activeToken === token &&
        activeUserId === userStr
    ) {
        bindSocketEventHandlers(socketInstance, { dispatch, getState });
        if (!socketInstance.connected && typeof socketInstance.connect === 'function') {
            emitStatus(dispatch, 'connecting');
            socketInstance.connect();
        }
        return socketInstance;
    }

    // Tear down previous session socket cleanly on login/account switch
    disconnectSocket(dispatch);

    activeToken = token;
    activeUserId = userStr;
    emitStatus(dispatch, 'connecting');

    socketInstance = socketFactory(SOCKET_URL, {
        auth: { token },
        transports: ['websocket', 'polling'],
        autoConnect: true,
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000
    });

    bindSocketEventHandlers(socketInstance, { dispatch, getState });
    return socketInstance;
};

export const disconnectSocket = (dispatch = null) => {
    abortAllInFlightChatUploads();
    if (socketInstance) {
        detachSocketListeners(socketInstance);
        if (typeof socketInstance.disconnect === 'function') {
            socketInstance.disconnect();
        }
        socketInstance = null;
    }
    activeToken = null;
    activeUserId = null;
    hasDisconnectedOnce = false;
    if (dispatch) {
        emitStatus(dispatch, 'idle');
    }
};

export const joinConversationRoom = (conversationId) => {
    if (!socketInstance || !conversationId) return;
    socketInstance.emit('conversation:join', { conversationId: String(conversationId) });
};

export const leaveConversationRoom = (conversationId) => {
    if (!socketInstance || !conversationId) return;
    socketInstance.emit('conversation:leave', { conversationId: String(conversationId) });
};

export const emitTypingStart = (conversationId) => {
    if (!socketInstance || !socketInstance.connected || !conversationId) return;
    socketInstance.emit('typing:start', { conversationId: String(conversationId) });
};

export const emitTypingStop = (conversationId) => {
    if (!socketInstance || !socketInstance.connected || !conversationId) return;
    socketInstance.emit('typing:stop', { conversationId: String(conversationId) });
};

export const emitMessageRead = (conversationId, ack) => {
    if (!socketInstance || !socketInstance.connected || !conversationId) return false;
    socketInstance.emit('message:read', { conversationId: String(conversationId) }, ack);
    return true;
};

export const resetSocketServiceForTests = () => {
    if (socketInstance) {
        detachSocketListeners(socketInstance);
        socketInstance = null;
    }
    activeToken = null;
    activeUserId = null;
    hasDisconnectedOnce = false;
};
