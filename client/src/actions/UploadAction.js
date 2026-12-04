import * as UploadApi from '../api/UploadRequest.js';

export const uploadImage = (data, onUploadProgress = null) => async (_dispatch) => {
    try {
        const res = await UploadApi.uploadImage(data, onUploadProgress);
        return res?.data;
    } catch (error) {
        console.error("Upload error:", error);
        throw error;
    }
};

export const uploadImages = (data, onUploadProgress = null) => async (_dispatch) => {
    try {
        const res = await UploadApi.uploadImages(data, onUploadProgress);
        return res?.data;
    } catch (error) {
        console.error("Multi-image upload error:", error);
        throw error;
    }
};

export const uploadVideo = (data, onUploadProgress = null) => async (_dispatch) => {
    try {
        const res = await UploadApi.uploadVideo(data, onUploadProgress);
        return res?.data;
    } catch (error) {
        console.error("Video upload error:", error);
        throw error;
    }
};

export const uploadPost = (data) => async (dispatch) => {
    dispatch({ type: 'UPLOAD_START' });
    try {
        const newPost = await UploadApi.uploadPost(data);
        dispatch({ type: 'UPLOAD_SUCCESS', data: newPost.data });
        return newPost.data;
    } catch (error) {
        console.error("Post creation error:", error);
        dispatch({ type: 'UPLOAD_FAIL' });
        throw error;
    }
};
