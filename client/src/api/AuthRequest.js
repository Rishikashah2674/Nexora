import API from './ApiClient.js';

export const logIn = (formData) => API.post('/auth/login', formData);

export const signUp = (formData) => API.post('/auth/register', formData);

export const forgotPassword = (email) => API.post('/auth/forgot-password', { email });

export const resetPassword = (token, password) =>
    API.post(`/auth/reset-password/${encodeURIComponent(token)}`, { password });

export const checkServerHealth = () =>
    API.get('/health', { timeout: 45000 });
