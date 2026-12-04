import API from './ApiClient.js';

export const getPostComments = (postId, { limit = 10, cursor = null } = {}) =>
    API.get(`/comment/${postId}`, {
        params: {
            limit,
            ...(cursor ? { cursor } : {})
        }
    });

export const createComment = (postId, content) =>
    API.post(`/comment/${postId}`, { content });

export const createReply = (postId, commentId, content) =>
    API.post(`/comment/${postId}/${commentId}/reply`, { content });

export const updateComment = (commentId, content) =>
    API.put(`/comment/${commentId}`, { content });

export const deleteComment = (commentId) =>
    API.delete(`/comment/${commentId}`);
