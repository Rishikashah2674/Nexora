import API from './ApiClient.js';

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
