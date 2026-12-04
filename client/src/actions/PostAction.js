import * as PostApi from '../api/PostRequest.js';

export const getTimelinePosts = (id, { limit = 10, cursor = null, append = false } = {}) => async (dispatch) => {
    dispatch({ type: append ? "RETRIEVING_MORE_START" : "RETRIEVING_START" });

    try {
        const { data } = await PostApi.getTimelinePosts(id, { limit, cursor });
        const posts = Array.isArray(data) ? data : (data?.posts || []);
        const pagination = Array.isArray(data)
            ? { limit: posts.length, count: posts.length, hasMore: false, nextCursor: null }
            : (data?.pagination || { limit, count: posts.length, hasMore: false, nextCursor: null });

        dispatch({
            type: append ? "RETRIEVING_MORE_SUCCESS" : "RETRIEVING_SUCCESS",
            data: { posts, pagination }
        });
        return { posts, pagination };
    } catch (error) {
        const msg =
            error?.response?.data?.message ||
            "Unable to load posts right now. Please try again.";
        dispatch({
            type: append ? "RETRIEVING_MORE_FAIL" : "RETRIEVING_FAIL",
            error: msg
        });
        return null;
    }
};

export const getSinglePost = (id) => async (dispatch) => {
    dispatch({ type: "POST_DETAIL_START" });

    try {
        const { data } = await PostApi.getPost(id);
        dispatch({ type: "POST_DETAIL_SUCCESS", data: data });
        return data;
    } catch (error) {
        const status = error?.response?.status || 500;
        const message =
            error?.response?.data?.message ||
            (typeof error?.response?.data === 'string' ? error.response.data : null) ||
            "Unable to load post.";
        dispatch({ type: "POST_DETAIL_FAIL", error: { status, message } });
        throw error;
    }
};

export const updatePost = (id, formData) => async (dispatch) => {
    try {
        const { data } = await PostApi.updatePost(id, formData);
        dispatch({ type: "UPDATE_POST_SUCCESS", data: data });
        return data;
    } catch (error) {
        console.error("Update post failed:", error);
        throw error;
    }
};

export const deletePost = (id) => async (dispatch) => {
    try {
        await PostApi.deletePost(id);
        dispatch({ type: "DELETE_POST_SUCCESS", data: id });
        return { _id: id };
    } catch (error) {
        console.error("Delete post failed:", error);
        throw error;
    }
};

export const toggleLikePost = (postId, userId, currentlyLiked) => async (dispatch) => {
    const nextLiked = !currentlyLiked;
    dispatch({
        type: "LIKE_POST_OPTIMISTIC",
        data: { postId, userId, liked: nextLiked }
    });

    try {
        const { data } = await PostApi.likePost(postId, userId, nextLiked ? 'like' : 'unlike');
        dispatch({
            type: "LIKE_POST_SUCCESS",
            data: {
                postId,
                likes: data?.likes,
                liked: data?.liked
            }
        });
        return data;
    } catch (error) {
        dispatch({
            type: "LIKE_POST_ROLLBACK",
            data: { postId, userId, liked: currentlyLiked }
        });
        throw error;
    }
};

export const toggleBookmarkPost = (postId, currentlySaved) => async (dispatch) => {
    const nextSaved = !currentlySaved;
    dispatch({
        type: "BOOKMARK_OPTIMISTIC",
        data: { postId, saved: nextSaved }
    });

    try {
        const { data } = nextSaved
            ? await PostApi.bookmarkPost(postId)
            : await PostApi.unbookmarkPost(postId);

        dispatch({
            type: "BOOKMARK_SUCCESS",
            data: {
                postId,
                saved: data?.saved ?? nextSaved,
                savedPosts: data?.savedPosts
            }
        });
        return data;
    } catch (error) {
        dispatch({
            type: "BOOKMARK_ROLLBACK",
            data: { postId, saved: currentlySaved }
        });
        throw error;
    }
};

export const getSavedPosts = () => async (dispatch) => {
    dispatch({ type: "SAVED_POSTS_START" });

    try {
        const { data } = await PostApi.getSavedPosts();
        dispatch({
            type: "SAVED_POSTS_SUCCESS",
            data: Array.isArray(data) ? data : []
        });
        return data;
    } catch (error) {
        const msg = error?.response?.data?.message || "Failed to load saved posts.";
        dispatch({ type: "SAVED_POSTS_FAIL", error: msg });
        return [];
    }
};
