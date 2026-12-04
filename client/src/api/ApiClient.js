import axios from 'axios';

const rawApiUrl = (process.env.REACT_APP_API_URL || '').trim().replace(/\/+$/, '');
const baseURL =
    rawApiUrl || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5000');

const API = axios.create({
    baseURL,
    timeout: 45000,
});

// Helper to safely extract token from localStorage (profile or Redux persisted store)
export const getAuthToken = () => {
    try {
        const profile = localStorage.getItem('profile');
        if (profile) {
            const parsed = JSON.parse(profile);
            if (parsed && parsed.token) {
                return parsed.token;
            }
        }
        const store = localStorage.getItem('store');
        if (store) {
            const parsed = JSON.parse(store);
            if (parsed?.authReducer?.authData?.token) {
                return parsed.authReducer.authData.token;
            }
        }
    } catch (e) {
        console.error("Error reading auth token from storage:", e);
    }
    return null;
};

// Request Interceptor: automatically attach Bearer token if present
API.interceptors.request.use(
    (config) => {
        const token = getAuthToken();
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
    },
    (error) => {
        return Promise.reject(error);
    }
);

// Response Interceptor: handle token expiration or unauthorized responses without infinite redirect loops
API.interceptors.response.use(
    (response) => {
        return response;
    },
    (error) => {
        const originalRequest = error.config;

        if (error.response && error.response.status === 401) {
            const requestUrl = originalRequest?.url || '';
            const isAuthRoute =
                requestUrl.includes('/auth/login') ||
                requestUrl.includes('/auth/register') ||
                requestUrl.includes('/auth/forgot-password') ||
                requestUrl.includes('/auth/reset-password');

            // Only redirect if it's not an auth attempt and user is not already on an auth recovery page
            if (!isAuthRoute && typeof window !== 'undefined' && window.location) {
                const currentPath = window.location.pathname || '';
                const isOnAuthPage =
                    currentPath === '/auth' ||
                    currentPath === '/forgot-password' ||
                    currentPath.startsWith('/reset-password');
                if (!isOnAuthPage) {
                    console.warn("Session expired or unauthorized. Redirecting to login...");
                    try {
                        localStorage.removeItem('profile');
                        localStorage.removeItem('store');
                    } catch (e) {
                        // ignore storage errors
                    }
                    window.location.href = '/auth';
                }
            }
        }

        return Promise.reject(error);
    }
);

export default API;
export { API };
