import API from './ApiClient.js';

export const getUser = (userId) => API.get(`/user/${userId}`);

export const checkUsername = (username, userId) =>
    API.get(`/user/check-username/${encodeURIComponent(username)}${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`);

export const updateUser = (id, formData) => API.put(`/user/${id}`, formData);

export const getAllUser = () => API.get('/user');

export const followUser = (id, data) => API.put(`/user/${id}/follow`, data);

export const unFollowUser = (id, data) => API.put(`/user/${id}/unfollow`, data);

export const changePassword = (currentPassword, newPassword) =>
    API.post('/user/change-password', { currentPassword, newPassword });

export const deactivateAccount = (password) =>
    API.post('/user/deactivate', { password });

export const getFollowRequests = (id) => API.get(`/user/${id}/follow-requests`);

export const acceptFollowRequest = (id, requesterId) =>
    API.put(`/user/${id}/accept-follow`, { requesterId });

export const rejectFollowRequest = (id, requesterId) =>
    API.put(`/user/${id}/reject-follow`, { requesterId });
