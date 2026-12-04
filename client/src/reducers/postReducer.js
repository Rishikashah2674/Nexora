const initialState = {
    posts: [],
    currentPost: null,
    savedPosts: [],
    loading: false,
    loadingMore: false,
    hasMore: false,
    nextCursor: null,
    feedError: null,
    feedMoreError: null,
    detailLoading: false,
    detailError: null,
    savedLoading: false,
    savedError: null,
    error: false,
    uploading: false
};

const applyLikeDelta = (post, userId, shouldBeLiked) => {
    const currentLikes = Array.isArray(post?.likes) ? post.likes.map(String) : [];
    const uid = userId ? userId.toString() : '';
    if (!uid) return post;
    const exists = currentLikes.includes(uid);

    if (shouldBeLiked && !exists) {
        return { ...post, likes: [...currentLikes, uid] };
    }
    if (!shouldBeLiked && exists) {
        return { ...post, likes: currentLikes.filter((id) => id !== uid) };
    }
    return post;
};

const mapPostsCollection = (list, targetId, updater) =>
    (list || []).map((p) => (p?._id === targetId ? updater(p) : p));

const postReducer = (state = initialState, action) => {
    switch (action.type) {
        case "UPLOAD_START":
            return { ...state, uploading: true, error: false };
        case "UPLOAD_SUCCESS": {
            const incoming = action.data;
            const filtered = (state.posts || []).filter((p) => p._id !== incoming._id);
            return {
                ...state,
                posts: [incoming, ...filtered],
                uploading: false,
                error: false
            };
        }
        case "UPLOAD_FAIL":
            return { ...state, uploading: false, error: true };

        case "RETRIEVING_START":
            return { ...state, loading: true, error: false, feedError: null, feedMoreError: null };
        case "RETRIEVING_SUCCESS": {
            const payload = action.data || {};
            const posts = Array.isArray(payload) ? payload : (payload.posts || []);
            const pagination = payload.pagination || {};
            return {
                ...state,
                posts,
                hasMore: Boolean(pagination.hasMore),
                nextCursor: pagination.nextCursor || null,
                loading: false,
                error: false,
                feedError: null,
                feedMoreError: null
            };
        }
        case "RETRIEVING_FAIL":
            return {
                ...state,
                loading: false,
                error: true,
                feedError: action.error || "Unable to load feed."
            };

        case "RETRIEVING_MORE_START":
            return { ...state, loadingMore: true, feedMoreError: null };
        case "RETRIEVING_MORE_SUCCESS": {
            const payload = action.data || {};
            const incomingPosts = payload.posts || [];
            const pagination = payload.pagination || {};
            const existingIds = new Set((state.posts || []).map((p) => p._id));
            const uniqueNewPosts = incomingPosts.filter((p) => p && p._id && !existingIds.has(p._id));

            return {
                ...state,
                posts: [...(state.posts || []), ...uniqueNewPosts],
                hasMore: Boolean(pagination.hasMore),
                nextCursor: pagination.nextCursor || null,
                loadingMore: false,
                feedMoreError: null
            };
        }
        case "RETRIEVING_MORE_FAIL":
            return {
                ...state,
                loadingMore: false,
                feedMoreError: action.error || "Failed to load more posts."
            };

        case "POST_DETAIL_START":
            return { ...state, detailLoading: true, detailError: null, currentPost: null };
        case "POST_DETAIL_SUCCESS":
            return { ...state, detailLoading: false, detailError: null, currentPost: action.data };
        case "POST_DETAIL_FAIL":
            return { ...state, detailLoading: false, detailError: action.error, currentPost: null };

        case "UPDATE_POST_SUCCESS": {
            const updated = action.data;
            return {
                ...state,
                posts: mapPostsCollection(state.posts, updated._id, () => updated),
                savedPosts: mapPostsCollection(state.savedPosts, updated._id, () => updated),
                currentPost: state.currentPost?._id === updated._id ? updated : state.currentPost
            };
        }

        case "DELETE_POST_SUCCESS": {
            const deletedId = action.data;
            return {
                ...state,
                posts: (state.posts || []).filter((p) => p._id !== deletedId),
                savedPosts: (state.savedPosts || []).filter((p) => p._id !== deletedId),
                currentPost: state.currentPost?._id === deletedId ? null : state.currentPost
            };
        }

        case "LIKE_POST_OPTIMISTIC":
        case "LIKE_POST_ROLLBACK": {
            const { postId, userId, liked } = action.data || {};
            return {
                ...state,
                posts: mapPostsCollection(state.posts, postId, (p) => applyLikeDelta(p, userId, liked)),
                savedPosts: mapPostsCollection(state.savedPosts, postId, (p) => applyLikeDelta(p, userId, liked)),
                currentPost:
                    state.currentPost?._id === postId
                        ? applyLikeDelta(state.currentPost, userId, liked)
                        : state.currentPost
            };
        }

        case "LIKE_POST_SUCCESS": {
            const { postId, likes } = action.data || {};
            if (!Array.isArray(likes)) return state;
            return {
                ...state,
                posts: mapPostsCollection(state.posts, postId, (p) => ({ ...p, likes })),
                savedPosts: mapPostsCollection(state.savedPosts, postId, (p) => ({ ...p, likes })),
                currentPost:
                    state.currentPost?._id === postId
                        ? { ...state.currentPost, likes }
                        : state.currentPost
            };
        }

        case "BOOKMARK_SUCCESS": {
            const { postId, saved } = action.data || {};
            if (saved === false) {
                return {
                    ...state,
                    savedPosts: (state.savedPosts || []).filter((p) => p._id !== postId)
                };
            }
            return state;
        }

        case "SAVED_POSTS_START":
            return { ...state, savedLoading: true, savedError: null };
        case "SAVED_POSTS_SUCCESS":
            return { ...state, savedLoading: false, savedError: null, savedPosts: action.data || [] };
        case "SAVED_POSTS_FAIL":
            return { ...state, savedLoading: false, savedError: action.error || "Unable to load saved posts." };

        case "COMMENTS_FETCH_SUCCESS": {
            const targetId = action.postId;
            const total = action.data?.totalCommentsCount;
            if (!targetId || typeof total !== 'number') return state;
            return {
                ...state,
                posts: mapPostsCollection(state.posts, targetId, (p) => ({ ...p, commentsCount: total })),
                savedPosts: mapPostsCollection(state.savedPosts, targetId, (p) => ({ ...p, commentsCount: total })),
                currentPost:
                    state.currentPost?._id === targetId
                        ? { ...state.currentPost, commentsCount: total }
                        : state.currentPost
            };
        }

        case "COMMENT_CREATE_SUCCESS":
        case "COMMENT_REPLY_SUCCESS": {
            const targetId = action.postId;
            const serverCount = action.data?.commentsCount;
            if (!targetId) return state;
            const nextCountFor = (p) =>
                typeof serverCount === 'number'
                    ? serverCount
                    : (typeof p?.commentsCount === 'number' ? p.commentsCount : 0) + 1;

            return {
                ...state,
                posts: mapPostsCollection(state.posts, targetId, (p) => ({ ...p, commentsCount: nextCountFor(p) })),
                savedPosts: mapPostsCollection(state.savedPosts, targetId, (p) => ({ ...p, commentsCount: nextCountFor(p) })),
                currentPost:
                    state.currentPost?._id === targetId
                        ? { ...state.currentPost, commentsCount: nextCountFor(state.currentPost) }
                        : state.currentPost
            };
        }

        case "COMMENT_DELETE_SUCCESS": {
            const targetId = action.postId;
            const serverCount = action.data?.commentsCount;
            const deletedCount = typeof action.data?.deletedCount === 'number' ? action.data.deletedCount : 1;
            if (!targetId) return state;
            const nextCountFor = (p) =>
                typeof serverCount === 'number'
                    ? serverCount
                    : Math.max(0, (typeof p?.commentsCount === 'number' ? p.commentsCount : 0) - deletedCount);

            return {
                ...state,
                posts: mapPostsCollection(state.posts, targetId, (p) => ({ ...p, commentsCount: nextCountFor(p) })),
                savedPosts: mapPostsCollection(state.savedPosts, targetId, (p) => ({ ...p, commentsCount: nextCountFor(p) })),
                currentPost:
                    state.currentPost?._id === targetId
                        ? { ...state.currentPost, commentsCount: nextCountFor(state.currentPost) }
                        : state.currentPost
            };
        }

        case "AUTH_SUCCESS":
        case "LOG_OUT":
            return { ...initialState };

        default:
            return state;
    }
};

export default postReducer;
