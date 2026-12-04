import API from './ApiClient.js';

export const getNotifications = ({ limit = 15, cursor = null } = {}) =>
    API.get('/notification', {
        params: {
            limit,
            ...(cursor ? { cursor } : {})
        }
    });

export const getUnreadNotificationCount = () => API.get('/notification/unread-count');

export const markNotificationAsRead = (id) => API.put(`/notification/${id}/read`);

export const markAllNotificationsAsRead = () => API.put('/notification/read-all');

export const deleteNotification = (id) => API.delete(`/notification/${id}`);

export const clearAllNotifications = () => API.delete('/notification');
