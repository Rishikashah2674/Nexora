import API from './ApiClient.js';

export const ADMIN_SESSION_STORAGE_KEY = 'nexora_admin_session';

export const getAdminSession = () => {
    try {
        const raw = localStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && parsed.token && parsed.admin ? parsed : null;
    } catch (_e) {
        return null;
    }
};

export const saveAdminSession = (sessionData) => {
    try {
        localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, JSON.stringify(sessionData));
    } catch (_e) {
        // ignore storage errors
    }
};

export const clearAdminSession = () => {
    try {
        localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
    } catch (_e) {
        // ignore storage errors
    }
};

export const adminLogin = (email, password) =>
    API.post('/admin/login', { email, password });

export const getAdminOverview = () => API.get('/admin/overview');

export const getAdminUsers = ({ page = 1, limit = 10, search = '', status = 'all' } = {}) =>
    API.get('/admin/users', { params: { page, limit, search, status } });

export const getAdminUserDetails = (id) => API.get(`/admin/users/${id}`);

export const updateUserRole = (id, isAdmin, reason) =>
    API.put(`/admin/users/${id}/role`, { isAdmin, reason });

export const banUser = (id, reason) =>
    API.put(`/admin/users/${id}/ban`, { reason });

export const unbanUser = (id, reason) =>
    API.put(`/admin/users/${id}/unban`, { reason });

export const getAdminLogs = (limit = 20) =>
    API.get('/admin/logs', { params: { limit } });
