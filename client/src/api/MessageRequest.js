import API from './ApiClient.js';

export const createOrGetConversation = (recipientId) =>
    API.post('/conversation', { recipientId });

export const getConversations = () => API.get('/conversation');

export const getConversationById = (conversationId) =>
    API.get(`/conversation/${conversationId}`);

export const getMessages = (conversationId, { limit = 25, cursor = null } = {}) =>
    API.get(`/message/${conversationId}`, {
        params: {
            limit,
            ...(cursor ? { cursor } : {})
        }
    });

export const sendMessage = (conversationId, content) =>
    API.post(`/message/${conversationId}`, { content, messageType: 'text' });

export const sendImageMessage = (conversationId, formData, configOrProgress = null) => {
    const config =
        typeof configOrProgress === 'function'
            ? { onUploadProgress: configOrProgress }
            : configOrProgress || undefined;
    return API.post(`/message/${conversationId}`, formData, config);
};

export const markConversationRead = (conversationId) =>
    API.put(`/message/${conversationId}/read`);

export const deleteMessage = (messageId) =>
    API.delete(`/message/${messageId}`);

export const fetchChatMediaBlob = (mediaUrl) =>
    API.get(mediaUrl, { responseType: 'blob' });
