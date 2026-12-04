import API from './ApiClient.js';

export const uploadStoryImage = (data, onUploadProgress = null) =>
    API.post('/upload/?purpose=story_media', data, onUploadProgress ? { onUploadProgress } : undefined);

export const uploadStoryVideo = (data, onUploadProgress = null) =>
    API.post('/upload/video?purpose=story_media', data, onUploadProgress ? { onUploadProgress } : undefined);

export const cleanupStoryMedia = (filename, uploadToken) =>
    API.delete('/upload/cleanup', { data: { filename, uploadToken } });

export const createStory = (data) => API.post('/story', data);

export const getActiveStories = (options = {}) =>
    options?.scope
        ? API.get('/story', { params: { scope: options.scope } })
        : API.get('/story');

export const getStoryById = (storyId) => API.get(`/story/${storyId}`);

export const viewStory = (storyId) => API.post(`/story/${storyId}/view`);

export const toggleLikeStory = (storyId) => API.put(`/story/${storyId}/like`);

export const getStoryViewers = (storyId) => API.get(`/story/${storyId}/viewers`);

export const deleteStory = (storyId) => API.delete(`/story/${storyId}`);
