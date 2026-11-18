export const validateEmail = (raw) => {
    if (!raw || typeof raw !== 'string') {
        return { valid: false, message: 'Email address is required' };
    }
    const trimmed = raw.trim().toLowerCase();
    if (trimmed.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
        return { valid: false, message: 'Please enter a valid email address' };
    }
    return { valid: true, email: trimmed };
};

export const validatePassword = (password) => {
    const value = typeof password === 'string' ? password : '';
    const minLength = value.length >= 8 && value.length <= 128;
    const hasNumber = /\d/.test(value);
    const hasSpecial = /[^A-Za-z0-9\s]/.test(value);

    if (!minLength) {
        return {
            valid: false,
            message: 'Password must be between 8 and 128 characters long',
            checks: { minLength, hasNumber, hasSpecial }
        };
    }
    if (!hasNumber) {
        return {
            valid: false,
            message: 'Password must include at least one number',
            checks: { minLength, hasNumber, hasSpecial }
        };
    }
    if (!hasSpecial) {
        return {
            valid: false,
            message: 'Password must include at least one special character',
            checks: { minLength, hasNumber, hasSpecial }
        };
    }

    return {
        valid: true,
        message: '',
        checks: { minLength, hasNumber, hasSpecial }
    };
};
