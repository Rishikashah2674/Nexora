import * as CommentApi from '../api/CommentRequest.js';

export const fetchPostComments = (postId, { limit = 10, cursor = null, append = false } = {}) => async (dispatch) => {
    dispatch({
        type: 'COMMENTS_FETCH_START',
        postId,
        append
    });

    try {
        const { data } = await CommentApi.getPostComments(postId, { limit, cursor });
        dispatch({
            type: 'COMMENTS_FETCH_SUCCESS',
            postId,
            append,
            data: {
                comments: data?.comments || [],
                totalCommentsCount: typeof data?.totalCommentsCount === 'number' ? data.totalCommentsCount : 0,
                pagination: data?.pagination || { limit, count: 0, hasMore: false, nextCursor: null }
            }
        });
        return data;
    } catch (error) {
        const msg =
            error?.response?.data?.message ||
            'Unable to load comments right now. Please try again.';
        dispatch({
            type: 'COMMENTS_FETCH_FAIL',
            postId,
            append,
            error: msg
        });
        throw error;
    }
};

export const addComment = (postId, content) => async (dispatch) => {
    const { data } = await CommentApi.createComment(postId, content);
    dispatch({
        type: 'COMMENT_CREATE_SUCCESS',
        postId,
        data: {
            comment: data?.comment,
            commentsCount: data?.commentsCount
        }
    });
    return data;
};

export const addReply = (postId, commentId, content) => async (dispatch) => {
    const { data } = await CommentApi.createReply(postId, commentId, content);
    dispatch({
        type: 'COMMENT_REPLY_SUCCESS',
        postId,
        data: {
            reply: data?.reply,
            parentCommentId: data?.parentCommentId || commentId,
            commentsCount: data?.commentsCount
        }
    });
    return data;
};

export const editComment = (postId, commentId, content) => async (dispatch) => {
    const { data } = await CommentApi.updateComment(commentId, content);
    dispatch({
        type: 'COMMENT_UPDATE_SUCCESS',
        postId,
        data: {
            comment: data?.comment
        }
    });
    return data;
};

export const removeComment = (postId, commentId) => async (dispatch) => {
    const { data } = await CommentApi.deleteComment(commentId);
    dispatch({
        type: 'COMMENT_DELETE_SUCCESS',
        postId: data?.postId || postId,
        data: {
            deletedCommentId: data?.deletedCommentId || commentId,
            parentCommentId: data?.parentCommentId || null,
            deletedCount: typeof data?.deletedCount === 'number' ? data.deletedCount : 1,
            commentsCount: data?.commentsCount
        }
    });
    return data;
};
