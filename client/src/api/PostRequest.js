import API from './ApiClient.js';

export const getTimelinePosts = (id, { limit = 10, cursor = null } = {}) =>
    API.get(`/post/${id}/timeline`, {
        params: {
            limit,
            ...(cursor ? { cursor } : {})
        }
    });

export const getUserPosts = (userId) => API.get(`/post/user/${userId}`);

export const getPost = (id) => API.get(`/post/${id}`);

export const updatePost = (id, formData) => API.put(`/post/${id}`, formData);

export const deletePost = (id) => API.delete(`/post/${id}`);

export const likePost = (id, userId, action = null) =>
    API.put(`/post/${id}/like_dislike`, {
        userId: userId,
        ...(action ? { action } : {})
    });

export const bookmarkPost = (id) => API.post(`/post/${id}/bookmark`);

export const unbookmarkPost = (id) => API.delete(`/post/${id}/bookmark`);

export const getSavedPosts = () => API.get('/post/saved');
