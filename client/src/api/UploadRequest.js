import API from './ApiClient.js';

export const uploadImage = (data, onUploadProgress = null) =>
    API.post('/upload/', data, onUploadProgress ? { onUploadProgress } : undefined);

export const uploadImages = (data, onUploadProgress = null) =>
    API.post('/upload/images', data, onUploadProgress ? { onUploadProgress } : undefined);

export const uploadVideo = (data, onUploadProgress = null) =>
    API.post('/upload/video', data, onUploadProgress ? { onUploadProgress } : undefined);

export const uploadPost = (data) => API.post('/post', data);

export const cleanupUploadedImage = (filename, uploadToken) =>
    API.delete('/upload/cleanup', { data: { filename, uploadToken } });

export const cleanupUploadedMedia = (items) =>
    API.delete('/upload/cleanup', { data: { items } });
