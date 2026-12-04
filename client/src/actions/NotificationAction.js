import * as NotificationApi from '../api/NotificationRequest.js';

export const fetchNotifications = ({ limit = 15, cursor = null, append = false } = {}) => async (dispatch) => {
    dispatch({
        type: 'NOTIFICATIONS_FETCH_START',
        append
    });

    try {
        const { data } = await NotificationApi.getNotifications({ limit, cursor });
        dispatch({
            type: 'NOTIFICATIONS_FETCH_SUCCESS',
            append,
            data: {
                notifications: data?.notifications || [],
                unreadCount: typeof data?.unreadCount === 'number' ? data.unreadCount : 0,
                pagination: data?.pagination || { limit, count: 0, hasMore: false, nextCursor: null }
            }
        });
        return data;
    } catch (error) {
        const msg = error?.response?.data?.message || 'Unable to load notifications right now.';
        dispatch({
            type: 'NOTIFICATIONS_FETCH_FAIL',
            append,
            error: msg
        });
        throw error;
    }
};

export const fetchUnreadNotificationCount = () => async (dispatch) => {
    try {
        const { data } = await NotificationApi.getUnreadNotificationCount();
        const unreadCount = typeof data?.unreadCount === 'number' ? data.unreadCount : 0;
        dispatch({
            type: 'NOTIFICATION_UNREAD_COUNT_SUCCESS',
            data: { unreadCount }
        });
        return unreadCount;
    } catch (_error) {
        return null;
    }
};

export const markNotificationRead = (notificationId) => async (dispatch) => {
    const { data } = await NotificationApi.markNotificationAsRead(notificationId);
    dispatch({
        type: 'NOTIFICATION_MARK_READ_SUCCESS',
        data: {
            notificationId,
            notification: data?.notification || null,
            unreadCount: typeof data?.unreadCount === 'number' ? data.unreadCount : undefined
        }
    });
    return data;
};

export const markAllNotificationsRead = () => async (dispatch) => {
    const { data } = await NotificationApi.markAllNotificationsAsRead();
    dispatch({
        type: 'NOTIFICATION_MARK_ALL_READ_SUCCESS',
        data: {
            unreadCount: typeof data?.unreadCount === 'number' ? data.unreadCount : 0
        }
    });
    return data;
};

export const removeNotification = (notificationId) => async (dispatch) => {
    const { data } = await NotificationApi.deleteNotification(notificationId);
    dispatch({
        type: 'NOTIFICATION_DELETE_SUCCESS',
        data: {
            deletedId: data?.deletedId || notificationId,
            unreadCount: typeof data?.unreadCount === 'number' ? data.unreadCount : undefined
        }
    });
    return data;
};

export const clearAllNotifications = () => async (dispatch) => {
    const { data } = await NotificationApi.clearAllNotifications();
    dispatch({
        type: 'NOTIFICATION_CLEAR_ALL_SUCCESS',
        data: {
            unreadCount: 0
        }
    });
    return data;
};
