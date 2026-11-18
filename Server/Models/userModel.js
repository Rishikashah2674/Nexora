import mongoose from "mongoose";

export const RESERVED_USERNAMES = new Set([
    'admin', 'administrator', 'nexora', 'root', 'settings',
    'api', 'auth', 'null', 'undefined', 'support', 'help',
    'moderator', 'system', 'dashboard', 'explore', 'search',
    'profile', 'user', 'users', 'post', 'posts'
]);

export const validateUsername = (raw) => {
    if (!raw || typeof raw !== 'string') {
        return { valid: false, message: "Username is required" };
    }
    const trimmed = raw.trim().toLowerCase();
    if (trimmed.length < 3 || trimmed.length > 20) {
        return { valid: false, message: "Username must be between 3 and 20 characters" };
    }
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(trimmed)) {
        return { valid: false, message: "Username can only contain letters, numbers, and underscores" };
    }
    if (RESERVED_USERNAMES.has(trimmed)) {
        return { valid: false, message: `The username '${trimmed}' is reserved by Nexora` };
    }
    return { valid: true, username: trimmed };
};

export const validateEmail = (raw) => {
    if (!raw || typeof raw !== 'string') {
        return { valid: false, message: "Email address is required" };
    }
    const trimmed = raw.trim().toLowerCase();
    if (trimmed.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
        return { valid: false, message: "Please enter a valid email address" };
    }
    return { valid: true, email: trimmed };
};

export const validatePassword = (password) => {
    if (!password || typeof password !== 'string') {
        return {
            valid: false,
            message: "Password is required",
            checks: { minLength: false, hasNumber: false, hasSpecial: false }
        };
    }
    const minLength = password.length >= 8 && password.length <= 128;
    const hasNumber = /\d/.test(password);
    const hasSpecial = /[^A-Za-z0-9\s]/.test(password);

    if (!minLength) {
        return {
            valid: false,
            message: "Password must be between 8 and 128 characters long",
            checks: { minLength, hasNumber, hasSpecial }
        };
    }
    if (!hasNumber) {
        return {
            valid: false,
            message: "Password must contain at least one number",
            checks: { minLength, hasNumber, hasSpecial }
        };
    }
    if (!hasSpecial) {
        return {
            valid: false,
            message: "Password must contain at least one special character",
            checks: { minLength, hasNumber, hasSpecial }
        };
    }
    return {
        valid: true,
        checks: { minLength, hasNumber, hasSpecial }
    };
};

const UserSchema = mongoose.Schema(
    {
        username: {
            type: String,
            unique: true,
            sparse: true,
            trim: true,
            lowercase: true,
            minlength: [3, "Username must be at least 3 characters long"],
            maxlength: [20, "Username cannot exceed 20 characters"]
        },
        email: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            lowercase: true
        },
        password: {
            type: String,
            required: true
        },
        firstname: {
            type: String,
            required: true,
            trim: true
        },
        lastname: {
            type: String,
            required: true,
            trim: true
        },
        isAdmin: {
            type: Boolean,
            default: false
        },
        isPrivate: {
            type: Boolean,
            default: false
        },
        isDeactivated: {
            type: Boolean,
            default: false
        },
        deactivatedAt: {
            type: Date,
            default: null
        },
        isBanned: {
            type: Boolean,
            default: false
        },
        banReason: {
            type: String,
            default: null
        },
        bannedAt: {
            type: Date,
            default: null
        },
        bannedBy: {
            type: String,
            default: null
        },
        tokenVersion: {
            type: Number,
            default: 0
        },
        passwordResetToken: {
            type: String,
            default: null
        },
        passwordResetExpires: {
            type: Date,
            default: null
        },
        profilePicture: String,
        coverPicture: String,
        about: String,
        livesin: String,
        worksAt: String,
        country: String,
        relationship: String,
        followers: [],
        following: [],
        followRequests: {
            type: [String],
            default: []
        },
        savedPosts: {
            type: [String],
            default: []
        }
    },
    { timestamps: true }
);

// Ensure index exists for fast and unique sparse lookups and saved post cleanup
UserSchema.index({ username: 1 }, { unique: true, sparse: true });
UserSchema.index({ savedPosts: 1 });

const UserModel = mongoose.model("Users", UserSchema);

export default UserModel;
