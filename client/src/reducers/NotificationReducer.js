const initialState = {
    items: [],
    unreadCount: 0,
    loading: false,
    loadingMore: false,
    error: null,
    loadMoreError: null,
    hasMore: false,
    nextCursor: null,
    fetchedOnce: false
};

const mergeUniqueById = (existing = [], incoming = []) => {
    const seen = new Set(existing.map((n) => n?._id).filter(Boolean));
    const additions = incoming.filter((n) => n && n._id && !seen.has(n._id));
    return [...existing, ...additions];
};

const notificationReducer = (state = initialState, action) => {
    switch (action.type) {
        case 'NOTIFICATIONS_FETCH_START':
            return {
                ...state,
                loading: action.append ? state.loading : true,
                loadingMore: action.append ? true : state.loadingMore,
                error: action.append ? state.error : null,
                loadMoreError: action.append ? null : state.loadMoreError
            };

        case 'NOTIFICATIONS_FETCH_SUCCESS': {
            const { notifications = [], unreadCount = 0, pagination = {} } = action.data || {};
            const nextItems = action.append
                ? mergeUniqueById(state.items, notifications)
                : notifications;

            return {
                ...state,
                items: nextItems,
                unreadCount,
                hasMore: Boolean(pagination.hasMore),
                nextCursor: pagination.nextCursor || null,
                loading: false,
                loadingMore: false,
                error: null,
                loadMoreError: null,
                fetchedOnce: true
            };
        }

        case 'NOTIFICATIONS_FETCH_FAIL':
            return {
                ...state,
                loading: false,
                loadingMore: false,
                error: action.append ? state.error : action.error,
                loadMoreError: action.append ? action.error : state.loadMoreError
            };

        case 'NOTIFICATION_UNREAD_COUNT_SUCCESS':
            return {
                ...state,
                unreadCount: typeof action.data?.unreadCount === 'number' ? action.data.unreadCount : state.unreadCount
            };

        case 'NOTIFICATION_REALTIME_RECEIVED': {
            const incoming = action.data?.notification;
            if (!incoming?._id) return state;
            const alreadyExists = (state.items || []).some((item) => item._id === incoming._id);
            const nextItems = alreadyExists
                ? state.items.map((item) => (item._id === incoming._id ? { ...item, ...incoming } : item))
                : [incoming, ...(state.items || [])];
            const nextUnreadCount =
                typeof action.data?.unreadCount === 'number'
                    ? action.data.unreadCount
                    : alreadyExists
                    ? state.unreadCount
                    : state.unreadCount + 1;

            return {
                ...state,
                items: nextItems,
                unreadCount: nextUnreadCount
            };
        }

        case 'NOTIFICATION_REALTIME_REMOVED': {
            const { senderId, type, postId = null, commentId = null, storyId = null, unreadCount } = action.data || {};
            const nextItems = (state.items || []).filter((item) => {
                if (!item) return false;
                if (senderId && String(item.senderId) !== String(senderId)) return true;
                if (type && item.type !== type) return true;
                if (postId && String(item.postId || '') !== String(postId)) return true;
                if (commentId && String(item.commentId || '') !== String(commentId)) return true;
                if (storyId && String(item.storyId || '') !== String(storyId)) return true;
                return false;
            });

            return {
                ...state,
                items: nextItems,
                unreadCount: typeof unreadCount === 'number' ? unreadCount : state.unreadCount
            };
        }

        case 'NOTIFICATION_MARK_READ_SUCCESS': {
            const { notificationId, notification, unreadCount } = action.data || {};
            let wasUnread = false;
            const nextItems = (state.items || []).map((item) => {
                if (item._id !== notificationId) return item;
                if (!item.isRead) wasUnread = true;
                return notification ? { ...item, ...notification, isRead: true } : { ...item, isRead: true };
            });

            const nextUnreadCount =
                typeof unreadCount === 'number'
                    ? unreadCount
                    : wasUnread
                    ? Math.max(0, state.unreadCount - 1)
                    : state.unreadCount;

            return {
                ...state,
                items: nextItems,
                unreadCount: nextUnreadCount
            };
        }

        case 'NOTIFICATION_MARK_ALL_READ_SUCCESS':
            return {
                ...state,
                items: (state.items || []).map((item) => ({ ...item, isRead: true })),
                unreadCount: 0
            };

        case 'NOTIFICATION_DELETE_SUCCESS': {
            const { deletedId, unreadCount } = action.data || {};
            const target = (state.items || []).find((item) => item._id === deletedId);
            const nextItems = (state.items || []).filter((item) => item._id !== deletedId);
            const nextUnreadCount =
                typeof unreadCount === 'number'
                    ? unreadCount
                    : target && !target.isRead
                    ? Math.max(0, state.unreadCount - 1)
                    : state.unreadCount;

            return {
                ...state,
                items: nextItems,
                unreadCount: nextUnreadCount
            };
        }

        case 'NOTIFICATION_CLEAR_ALL_SUCCESS':
            return {
                ...state,
                items: [],
                unreadCount: 0,
                hasMore: false,
                nextCursor: null
            };

        case 'AUTH_SUCCESS':
        case 'LOG_OUT':
            return { ...initialState };

        default:
            return state;
    }
};

export default notificationReducer;
