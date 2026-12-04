import * as AuthApi from '../api/AuthRequest.js';

const extractErrorMessage = (error, fallback) => {
    const status = error?.response?.status;
    const data = error?.response?.data;
    if (status === 503) {
        return data?.message || 'Database service is temporarily unavailable. Please try again in a moment.';
    }
    if (data && typeof data.message === 'string' && data.message.trim()) return data.message;
    if (typeof data === 'string' && data.trim()) return data;
    if (error?.code === 'ECONNABORTED') {
        return 'Request timed out while waiting for the server. Please try again.';
    }
    if (!error?.response) {
        return 'Cannot reach the Nexora backend server. Please wait if the server is waking up, or verify backend URL and CORS settings.';
    }
    return fallback;
};

export const logIn = (formData) => async (dispatch) => {
    dispatch({ type: 'AUTH_START' });
    try {
        const payload = {
            ...formData,
            email: typeof formData?.email === 'string' ? formData.email.trim() : ''
        };
        const { data } = await AuthApi.logIn(payload);
        dispatch({ type: 'AUTH_SUCCESS', data: data });
        return data;
    } catch (error) {
        const errorMessage = extractErrorMessage(
            error,
            'Invalid email, username, or password.'
        );
        dispatch({ type: 'AUTH_FAIL', errorMessage });
        return null;
    }
};

export const signUp = (formData) => async (dispatch) => {
    dispatch({ type: 'AUTH_START' });
    try {
        const payload = {
            ...formData,
            firstname: typeof formData?.firstname === 'string' ? formData.firstname.trim() : '',
            lastname: typeof formData?.lastname === 'string' ? formData.lastname.trim() : '',
            username: typeof formData?.username === 'string' ? formData.username.trim().toLowerCase().replace(/^@+/, '') : '',
            email: typeof formData?.email === 'string' ? formData.email.trim().toLowerCase() : ''
        };
        const { data } = await AuthApi.signUp(payload);
        dispatch({ type: 'AUTH_SUCCESS', data: data });
        return data;
    } catch (error) {
        const errorMessage = extractErrorMessage(
            error,
            'Registration failed. Please verify your details and try again.'
        );
        dispatch({ type: 'AUTH_FAIL', errorMessage });
        return null;
    }
};

export const clearAuthError = () => ({ type: 'AUTH_CLEAR_ERROR' });

export const logOut = () => async (dispatch) => {
    dispatch({ type: "LOG_OUT" });
};
