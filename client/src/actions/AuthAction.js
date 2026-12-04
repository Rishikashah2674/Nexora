import * as AuthApi from '../api/AuthRequest.js';

const extractErrorMessage = (error, fallback) => {
    const data = error?.response?.data;
    if (data && typeof data.message === 'string') return data.message;
    if (typeof data === 'string' && data.trim()) return data;
    if (error?.code === 'ECONNABORTED') {
        return 'Server request timed out. The backend may still be starting up — please try again.';
    }
    if (!error?.response) {
        return 'Unable to reach the Nexora server. Check your backend connection and CORS configuration.';
    }
    return fallback;
};

export const logIn = (formData) => async (dispatch) => {
    dispatch({ type: 'AUTH_START' });
    try {
        const { data } = await AuthApi.logIn(formData);
        dispatch({ type: 'AUTH_SUCCESS', data: data });
    } catch (error) {
        const errorMessage = extractErrorMessage(
            error,
            'Invalid credentials or account unavailable. Please try again.'
        );
        dispatch({ type: 'AUTH_FAIL', errorMessage });
    }
};

export const signUp = (formData) => async (dispatch) => {
    dispatch({ type: 'AUTH_START' });
    try {
        const { data } = await AuthApi.signUp(formData);
        dispatch({ type: 'AUTH_SUCCESS', data: data });
    } catch (error) {
        const errorMessage = extractErrorMessage(
            error,
            'Registration failed. Please verify your details and try again.'
        );
        dispatch({ type: 'AUTH_FAIL', errorMessage });
    }
};

export const clearAuthError = () => ({ type: 'AUTH_CLEAR_ERROR' });

export const logOut = () => async (dispatch) => {
    dispatch({ type: "LOG_OUT" });
};
