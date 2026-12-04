import * as MessageApi from '../api/MessageRequest.js';
import { emitMessageRead } from '../services/socketClient.js';

const activeUploadControllers = new Set();

export const abortAllInFlightChatUploads = () => {
    for (const ctrl of activeUploadControllers) {
        try {
            ctrl.abort();
        } catch (_err) {
            // Ignore abort errors
        }
    }
    activeUploadControllers.clear();
};

const isSameAuthSession = (getState, expectedUserId) => {
    if (!expectedUserId || typeof getState !== 'function') return true;
    const currentId = getState()?.authReducer?.authData?.user?._id;
    return Boolean(currentId && String(currentId) === String(expectedUserId));
};

export const fetchConversations = () => async (dispatch) => {
    dispatch({ type: 'CONVERSATIONS_FETCH_START' });
    try {
        const { data } = await MessageApi.getConversations();
        const conversations = data?.conversations || [];
        dispatch({
            type: 'CONVERSATIONS_FETCH_SUCCESS',
            data: { conversations }
        });
        return conversations;
    } catch (error) {
        const msg = error?.response?.data?.message || 'Unable to load conversations.';
        dispatch({
            type: 'CONVERSATIONS_FETCH_FAIL',
            error: msg
        });
        throw error;
    }
};

export const openOrCreateConversation = (recipientId) => async (dispatch) => {
    dispatch({ type: 'CONVERSATION_OPEN_START' });
    try {
        const { data } = await MessageApi.createOrGetConversation(recipientId);
        const conversation = data?.conversation;
        dispatch({
            type: 'CONVERSATION_OPEN_SUCCESS',
            data: { conversation }
        });
        return conversation;
    } catch (error) {
        const msg = error?.response?.data?.message || 'Could not open conversation.';
        dispatch({
            type: 'CONVERSATION_OPEN_FAIL',
            error: msg
        });
        throw error;
    }
};

export const loadConversationDetails = (conversationId) => async (dispatch) => {
    dispatch({ type: 'CONVERSATION_SELECT', conversationId });
    try {
        const { data } = await MessageApi.getConversationById(conversationId);
        if (data?.conversation) {
            dispatch({
                type: 'CONVERSATION_OPEN_SUCCESS',
                data: { conversation: data.conversation }
            });
        }
        return data?.conversation;
    } catch (error) {
        const msg = error?.response?.data?.message || 'Conversation unavailable.';
        dispatch({
            type: 'CONVERSATION_OPEN_FAIL',
            error: msg
        });
        throw error;
    }
};

export const selectConversation = (conversationId) => ({
    type: 'CONVERSATION_SELECT',
    conversationId
});

export const fetchMessages = (
    conversationId,
    { limit = 25, cursor = null, appendOlder = false } = {}
) => async (dispatch) => {
    dispatch({
        type: 'MESSAGES_FETCH_START',
        conversationId,
        appendOlder
    });

    try {
        const { data } = await MessageApi.getMessages(conversationId, { limit, cursor });
        dispatch({
            type: 'MESSAGES_FETCH_SUCCESS',
            conversationId,
            appendOlder,
            data: {
                messages: data?.messages || [],
                pagination: data?.pagination || { limit, count: 0, hasMore: false, nextCursor: null }
            }
        });
        return data;
    } catch (error) {
        const msg = error?.response?.data?.message || 'Unable to load messages.';
        dispatch({
            type: 'MESSAGES_FETCH_FAIL',
            conversationId,
            appendOlder,
            error: msg
        });
        throw error;
    }
};

export const sendChatMessage = (conversationId, content) => async (dispatch, getState) => {
    const startedUserId = getState?.()?.authReducer?.authData?.user?._id || null;
    dispatch({ type: 'MESSAGE_SEND_START' });
    try {
        const { data } = await MessageApi.sendMessage(conversationId, content);
        if (!isSameAuthSession(getState, startedUserId)) return null;
        dispatch({
            type: 'MESSAGE_SEND_SUCCESS',
            conversationId,
            data: {
                message: data?.message,
                conversation: data?.conversation
            }
        });
        return data;
    } catch (error) {
        if (!isSameAuthSession(getState, startedUserId)) return null;
        const msg = error?.response?.data?.message || 'Failed to send message.';
        dispatch({
            type: 'MESSAGE_SEND_FAIL',
            error: msg
        });
        throw error;
    }
};

export const sendImageChatMessage = (conversationId, file, caption = '') => async (dispatch, getState) => {
    const startedUserId = getState?.()?.authReducer?.authData?.user?._id || null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (controller) activeUploadControllers.add(controller);

    dispatch({ type: 'MESSAGE_SEND_START', isImage: true });
    try {
        const formData = new FormData();
        formData.append('image', file);
        if (typeof caption === 'string' && caption.trim()) {
            formData.append('content', caption.trim());
        }

        const { data } = await MessageApi.sendImageMessage(conversationId, formData, {
            signal: controller?.signal,
            onUploadProgress: (event) => {
                if (!event || !event.total || !isSameAuthSession(getState, startedUserId)) return;
                const percent = Math.min(100, Math.max(0, Math.round((event.loaded * 100) / event.total)));
                dispatch({ type: 'MESSAGE_UPLOAD_PROGRESS', progress: percent });
            }
        });

        if (!isSameAuthSession(getState, startedUserId)) return null;

        dispatch({
            type: 'MESSAGE_SEND_SUCCESS',
            conversationId,
            data: {
                message: data?.message,
                conversation: data?.conversation
            }
        });
        return data;
    } catch (error) {
        if (error?.code === 'ERR_CANCELED' || !isSameAuthSession(getState, startedUserId)) {
            return null;
        }
        const msg = error?.response?.data?.message || 'Failed to send image.';
        dispatch({
            type: 'MESSAGE_SEND_FAIL',
            error: msg
        });
        throw error;
    } finally {
        if (controller) activeUploadControllers.delete(controller);
    }
};

export const deleteChatMessage = (messageId) => async (dispatch, getState) => {
    const startedUserId = getState?.()?.authReducer?.authData?.user?._id || null;
    dispatch({ type: 'MESSAGE_DELETE_START', messageId });
    try {
        const { data } = await MessageApi.deleteMessage(messageId);
        if (!isSameAuthSession(getState, startedUserId)) return null;
        dispatch({
            type: 'MESSAGE_DELETE_SUCCESS',
            conversationId: data?.message?.conversationId || data?.conversation?._id || null,
            data: {
                message: data?.message,
                conversation: data?.conversation
            }
        });
        return data;
    } catch (error) {
        if (!isSameAuthSession(getState, startedUserId)) return null;
        const msg = error?.response?.data?.message || 'Failed to delete message.';
        dispatch({
            type: 'MESSAGE_DELETE_FAIL',
            messageId,
            error: msg
        });
        throw error;
    }
};

export const markConversationAsRead = (conversationId) => async (dispatch, getState) => {
    if (!conversationId) return null;

    dispatch({ type: 'CONVERSATION_MARK_READ_LOCAL', conversationId });

    const socketSent = emitMessageRead(conversationId);
    if (socketSent) {
        return { via: 'socket', conversationId };
    }

    try {
        const { data } = await MessageApi.markConversationRead(conversationId);
        const currentUserId = getState?.()?.authReducer?.authData?.user?._id || null;
        dispatch({
            type: 'MESSAGE_RECEIPT_UPDATE',
            data: {
                conversationId,
                type: 'read',
                messageIds: data?.updatedIds || [],
                readAt: data?.readAt || new Date().toISOString(),
                actorId: currentUserId,
                currentUserId
            }
        });
        return data;
    } catch (_error) {
        return null;
    }
};
