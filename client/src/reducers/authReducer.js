const applyBookmarkToUser = (user, postId, shouldSave) => {
    if (!user) return user;
    const currentSaved = Array.isArray(user.savedPosts) ? user.savedPosts.map(String) : [];
    const targetId = postId ? postId.toString() : '';
    if (!targetId) return user;

    if (shouldSave && !currentSaved.includes(targetId)) {
        return { ...user, savedPosts: [...currentSaved, targetId] };
    }
    if (!shouldSave && currentSaved.includes(targetId)) {
        return { ...user, savedPosts: currentSaved.filter((id) => id !== targetId) };
    }
    return user;
};

const authReducer = (
    state = { authData: null, loading: false, error: false, errorMessage: '', updateLoadng: false },
    action
) => {
    switch (action.type) {
        case "AUTH_START":
            return { ...state, loading: true, error: false, errorMessage: '' };
        case "AUTH_SUCCESS":
            localStorage.setItem("profile", JSON.stringify({ ...action?.data }));
            return { ...state, authData: action.data, loading: false, error: false, errorMessage: '' };
        case "AUTH_FAIL":
            return {
                ...state,
                loading: false,
                error: true,
                errorMessage: action.errorMessage || 'Authentication failed. Please try again.'
            };
        case "AUTH_CLEAR_ERROR":
            return { ...state, error: false, errorMessage: '' };

        case "UPDATING_START":
            return { ...state, updateLoadng: true, error: false };
        case "UPDATING_SUCCESS":
            localStorage.setItem("profile", JSON.stringify({ ...action?.data }));
            return { ...state, authData: action.data, updateLoadng: false, error: false };
        case "UPDATING_FAIL":
            return { ...state, updateLoadng: false, error: true };

        case "BOOKMARK_OPTIMISTIC":
        case "BOOKMARK_ROLLBACK": {
            const { postId, saved } = action.data || {};
            if (!state.authData?.user) return state;
            return {
                ...state,
                authData: {
                    ...state.authData,
                    user: applyBookmarkToUser(state.authData.user, postId, saved)
                }
            };
        }

        case "BOOKMARK_SUCCESS": {
            const { postId, saved, savedPosts } = action.data || {};
            if (!state.authData?.user) return state;
            const nextUser = Array.isArray(savedPosts)
                ? { ...state.authData.user, savedPosts }
                : applyBookmarkToUser(state.authData.user, postId, saved);
            const nextAuthData = { ...state.authData, user: nextUser };
            try {
                localStorage.setItem("profile", JSON.stringify(nextAuthData));
            } catch (_e) {
                // ignore storage errors in non-browser tests
            }
            return {
                ...state,
                authData: nextAuthData
            };
        }

        case "FOLLOW_USER": {
            if (!state.authData?.user) return state;
            const targetId = action.data ? String(action.data) : '';
            const currentFollowing = (state.authData.user.following || []).map(String);
            if (!targetId || currentFollowing.includes(targetId)) return state;
            const nextAuthData = {
                ...state.authData,
                user: {
                    ...state.authData.user,
                    following: [...currentFollowing, targetId]
                }
            };
            try {
                localStorage.setItem("profile", JSON.stringify(nextAuthData));
            } catch (_e) {
                // ignore storage errors in non-browser tests
            }
            return {
                ...state,
                authData: nextAuthData
            };
        }

        case "UNFOLLOW_USER": {
            if (!state.authData?.user) return state;
            const targetId = action.data ? String(action.data) : '';
            const currentFollowing = (state.authData.user.following || []).map(String);
            const nextAuthData = {
                ...state.authData,
                user: {
                    ...state.authData.user,
                    following: currentFollowing.filter((personId) => personId !== targetId)
                }
            };
            try {
                localStorage.setItem("profile", JSON.stringify(nextAuthData));
            } catch (_e) {
                // ignore storage errors in non-browser tests
            }
            return {
                ...state,
                authData: nextAuthData
            };
        }

        case "LOG_OUT":
            localStorage.clear();
            return { ...state, authData: null, loading: false, error: false, errorMessage: '' };
        default:
            return state;
    }
};

export default authReducer;
