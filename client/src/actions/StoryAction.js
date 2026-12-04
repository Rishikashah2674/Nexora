import * as StoryApi from '../api/StoryRequest';

export const fetchActiveStories = ({ scope = 'following' } = {}) => async (dispatch, getState) => {
    dispatch({ type: 'STORIES_FETCH_START' });
    try {
        const { data } = await StoryApi.getActiveStories(scope ? { scope } : undefined);
        const currentUserId = getState?.()?.authReducer?.authData?.user?._id || null;
        dispatch({
            type: 'STORIES_FETCH_SUCCESS',
            data,
            currentUserId
        });
        return data;
    } catch (error) {
        const msg = error?.response?.data?.message || 'Unable to load stories';
        dispatch({ type: 'STORIES_FETCH_FAIL', error: msg });
        throw error;
    }
};

export const publishStory = (storyPayload) => async (dispatch, getState) => {
    dispatch({ type: 'STORY_UPLOAD_START' });
    try {
        const { data } = await StoryApi.createStory(storyPayload);
        const currentUserId = getState?.()?.authReducer?.authData?.user?._id || null;
        dispatch({
            type: 'STORY_UPLOAD_SUCCESS',
            story: data?.story,
            currentUserId
        });
        return data?.story;
    } catch (error) {
        const msg = error?.response?.data?.message || 'Failed to publish story';
        dispatch({ type: 'STORY_UPLOAD_FAIL', error: msg });
        throw error;
    }
};

export const markStoryViewed = (storyId) => async (dispatch, getState) => {
    if (!storyId) return;
    const currentUserId = getState?.()?.authReducer?.authData?.user?._id || null;
    dispatch({ type: 'STORY_VIEWED', storyId, currentUserId });
    try {
        await StoryApi.viewStory(storyId);
    } catch (_err) {
        // Non-blocking background view record
    }
};

export const likeUnlikeStory = (storyId) => async (dispatch, getState) => {
    const { data } = await StoryApi.toggleLikeStory(storyId);
    const currentUserId = getState?.()?.authReducer?.authData?.user?._id || null;
    if (data?.story) {
        dispatch({
            type: 'STORY_UPDATED',
            story: data.story,
            currentUserId
        });
    }
    return data;
};

export const removeStory = (storyId) => async (dispatch, getState) => {
    await StoryApi.deleteStory(storyId);
    const currentUserId = getState?.()?.authReducer?.authData?.user?._id || null;
    dispatch({
        type: 'STORY_DELETED',
        storyId,
        currentUserId
    });
};
