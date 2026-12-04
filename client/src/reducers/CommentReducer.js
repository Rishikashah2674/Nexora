const DEFAULT_BUCKET = {
    comments: [],
    totalCommentsCount: 0,
    loading: false,
    loadingMore: false,
    error: null,
    loadMoreError: null,
    hasMore: false,
    nextCursor: null,
    fetchedOnce: false
};

const getBucket = (state, postId) => state.byPostId?.[postId] || DEFAULT_BUCKET;

const mergeUniqueById = (existing = [], incoming = []) => {
    const seen = new Set(existing.map((c) => c?._id).filter(Boolean));
    const additions = incoming.filter((c) => c && c._id && !seen.has(c._id));
    return [...existing, ...additions];
};

const commentReducer = (state = { byPostId: {} }, action) => {
    const postId = action.postId;

    switch (action.type) {
        case 'COMMENTS_FETCH_START': {
            if (!postId) return state;
            const bucket = getBucket(state, postId);
            return {
                ...state,
                byPostId: {
                    ...state.byPostId,
                    [postId]: {
                        ...bucket,
                        loading: action.append ? bucket.loading : true,
                        loadingMore: action.append ? true : bucket.loadingMore,
                        error: action.append ? bucket.error : null,
                        loadMoreError: action.append ? null : bucket.loadMoreError
                    }
                }
            };
        }

        case 'COMMENTS_FETCH_SUCCESS': {
            if (!postId) return state;
            const bucket = getBucket(state, postId);
            const { comments = [], totalCommentsCount = 0, pagination = {} } = action.data || {};
            const nextComments = action.append
                ? mergeUniqueById(bucket.comments, comments)
                : comments;

            return {
                ...state,
                byPostId: {
                    ...state.byPostId,
                    [postId]: {
                        ...bucket,
                        comments: nextComments,
                        totalCommentsCount,
                        hasMore: Boolean(pagination.hasMore),
                        nextCursor: pagination.nextCursor || null,
                        loading: false,
                        loadingMore: false,
                        error: null,
                        loadMoreError: null,
                        fetchedOnce: true
                    }
                }
            };
        }

        case 'COMMENTS_FETCH_FAIL': {
            if (!postId) return state;
            const bucket = getBucket(state, postId);
            return {
                ...state,
                byPostId: {
                    ...state.byPostId,
                    [postId]: {
                        ...bucket,
                        loading: false,
                        loadingMore: false,
                        error: action.append ? bucket.error : action.error,
                        loadMoreError: action.append ? action.error : bucket.loadMoreError
                    }
                }
            };
        }

        case 'COMMENT_CREATE_SUCCESS': {
            if (!postId || !action.data?.comment) return state;
            const bucket = getBucket(state, postId);
            const created = action.data.comment;
            const filtered = bucket.comments.filter((c) => c._id !== created._id);
            const nextCount =
                typeof action.data.commentsCount === 'number'
                    ? action.data.commentsCount
                    : bucket.totalCommentsCount + 1;

            return {
                ...state,
                byPostId: {
                    ...state.byPostId,
                    [postId]: {
                        ...bucket,
                        comments: [created, ...filtered],
                        totalCommentsCount: nextCount,
                        fetchedOnce: true
                    }
                }
            };
        }

        case 'COMMENT_REPLY_SUCCESS': {
            if (!postId || !action.data?.reply) return state;
            const bucket = getBucket(state, postId);
            const { reply, parentCommentId, commentsCount } = action.data;
            const nextCount =
                typeof commentsCount === 'number'
                    ? commentsCount
                    : bucket.totalCommentsCount + 1;

            const updatedComments = bucket.comments.map((c) => {
                if (c._id !== parentCommentId) return c;
                const existingReplies = Array.isArray(c.replies) ? c.replies : [];
                const nextReplies = mergeUniqueById(existingReplies, [reply]);
                return {
                    ...c,
                    replies: nextReplies,
                    repliesCount: nextReplies.length
                };
            });

            return {
                ...state,
                byPostId: {
                    ...state.byPostId,
                    [postId]: {
                        ...bucket,
                        comments: updatedComments,
                        totalCommentsCount: nextCount
                    }
                }
            };
        }

        case 'COMMENT_UPDATE_SUCCESS': {
            if (!postId || !action.data?.comment) return state;
            const bucket = getBucket(state, postId);
            const updated = action.data.comment;

            const nextComments = bucket.comments.map((c) => {
                if (c._id === updated._id) {
                    return {
                        ...updated,
                        replies: c.replies || [],
                        repliesCount: c.repliesCount ?? (c.replies ? c.replies.length : 0)
                    };
                }
                if (Array.isArray(c.replies) && c.replies.some((r) => r._id === updated._id)) {
                    return {
                        ...c,
                        replies: c.replies.map((r) => (r._id === updated._id ? updated : r))
                    };
                }
                return c;
            });

            return {
                ...state,
                byPostId: {
                    ...state.byPostId,
                    [postId]: {
                        ...bucket,
                        comments: nextComments
                    }
                }
            };
        }

        case 'COMMENT_DELETE_SUCCESS': {
            if (!postId || !action.data?.deletedCommentId) return state;
            const bucket = getBucket(state, postId);
            const { deletedCommentId, parentCommentId, deletedCount = 1, commentsCount } = action.data;
            const nextCount =
                typeof commentsCount === 'number'
                    ? commentsCount
                    : Math.max(0, bucket.totalCommentsCount - deletedCount);

            let nextComments;
            if (parentCommentId) {
                nextComments = bucket.comments.map((c) => {
                    if (c._id !== parentCommentId) return c;
                    const nextReplies = (c.replies || []).filter((r) => r._id !== deletedCommentId);
                    return {
                        ...c,
                        replies: nextReplies,
                        repliesCount: nextReplies.length
                    };
                });
            } else {
                nextComments = bucket.comments.filter((c) => c._id !== deletedCommentId);
            }

            return {
                ...state,
                byPostId: {
                    ...state.byPostId,
                    [postId]: {
                        ...bucket,
                        comments: nextComments,
                        totalCommentsCount: nextCount
                    }
                }
            };
        }

        case 'DELETE_POST_SUCCESS': {
            const deletedPostId = action.data;
            if (!deletedPostId || !state.byPostId?.[deletedPostId]) return state;
            const { [deletedPostId]: _removed, ...rest } = state.byPostId;
            return {
                ...state,
                byPostId: rest
            };
        }

        case 'AUTH_SUCCESS':
        case 'LOG_OUT':
            return { byPostId: {} };

        default:
            return state;
    }
};

export default commentReducer;
