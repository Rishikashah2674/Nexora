import UserModel, { validateUsername, validateEmail, validatePassword } from '../Models/userModel.js';
import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { isEmailConfigured, sendPasswordResetEmail } from '../Services/emailService.js';

const RESET_TOKEN_EXPIRY_MS = 20 * 60 * 1000; // 20 minutes

const isUserStoreReady = () =>
    mongoose.connection?.readyState === 1 ||
    UserModel.findOne !== mongoose.Model.findOne;

export const sanitizeUserDocument = (userDoc) => {
    const raw = userDoc?._doc ? { ...userDoc._doc } : { ...userDoc };
    delete raw.password;
    delete raw.passwordResetToken;
    delete raw.passwordResetExpires;
    return raw;
};

export const signAuthToken = (user) => {
    return jwt.sign(
        {
            email: user.email,
            id: user._id,
            isAdmin: Boolean(user.isAdmin),
            username: user.username,
            tokenVersion: typeof user.tokenVersion === 'number' ? user.tokenVersion : 0
        },
        process.env.JWT_KEY || "MERN_SECRET_KEY_2026",
        { expiresIn: "7d" }
    );
};

// Register new user (Module 1.1 & 1.3: Unique username, email format, and password complexity validation)
export const registerUser = async (req, res) => {
    const { email, password, firstname, lastname, username } = req.body || {};

    try {
        const cleanFirst = typeof firstname === 'string' ? firstname.trim() : '';
        const cleanLast = typeof lastname === 'string' ? lastname.trim() : '';

        if (!email || !password || !cleanFirst || !cleanLast || !username) {
            return res.status(400).json({ message: "All fields (firstname, lastname, username, email, password) are required!" });
        }

        // Validate username format and check reserved list
        const usernameCheck = validateUsername(String(username).trim().replace(/^@+/, ''));
        if (!usernameCheck.valid) {
            return res.status(400).json({ message: usernameCheck.message });
        }
        const cleanUsername = usernameCheck.username;

        // Validate email format before DB check
        const emailCheck = validateEmail(email);
        if (!emailCheck.valid) {
            return res.status(400).json({ message: emailCheck.message });
        }
        const cleanEmail = emailCheck.email;

        if (!isUserStoreReady()) {
            return res.status(503).json({
                message: "Database connection is temporarily unavailable. Please try again in a moment."
            });
        }

        // Check for duplicate username
        const existingUsername = await UserModel.findOne({ username: cleanUsername });
        if (existingUsername) {
            return res.status(400).json({ message: "This username is already taken. Please choose another." });
        }

        // Check for duplicate email
        const existingEmail = await UserModel.findOne({ email: cleanEmail });
        if (existingEmail) {
            return res.status(400).json({ message: "An account with this email already exists!" });
        }

        // Enforce password complexity
        const passwordCheck = validatePassword(password);
        if (!passwordCheck.valid) {
            return res.status(400).json({ message: passwordCheck.message });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPass = await bcrypt.hash(password.toString(), salt);

        // Security: Ensure new registrations cannot set isAdmin to true
        const newUser = new UserModel({
            email: cleanEmail,
            username: cleanUsername,
            firstname: cleanFirst,
            lastname: cleanLast,
            password: hashedPass,
            isAdmin: false,
            isPrivate: false,
            isDeactivated: false,
            tokenVersion: 0,
            followers: [],
            following: [],
            followRequests: []
        });
        const user = await newUser.save();

        const token = signAuthToken(user);
        const sanitizedUser = sanitizeUserDocument(user);
        return res.status(200).json({ user: sanitizedUser, token });
    } catch (error) {
        if (error?.code === 11000) {
            const dupField = error?.keyPattern?.username ? 'username' : 'email';
            return res.status(400).json({
                message:
                    dupField === 'username'
                        ? "This username is already taken. Please choose another."
                        : "An account with this email already exists!"
            });
        }
        const safeMsg =
            process.env.NODE_ENV === 'production'
                ? "Unable to complete registration right now. Please try again."
                : error.message;
        return res.status(500).json({ message: safeMsg });
    }
};


// Login users (Module 1.1 & 1.3: Compatible login via email OR username, rejects deactivated accounts)
export const loginUser = async (req, res) => {
    const { email, password } = req.body || {};

    try {
        const rawIdentifier = typeof email === 'string' ? email.trim() : '';
        if (!rawIdentifier || typeof password !== 'string' || !password) {
            return res.status(400).json({ message: "Please enter both your email/username and password." });
        }

        if (!isUserStoreReady()) {
            return res.status(503).json({
                message: "Database connection is temporarily unavailable. Please try again in a moment."
            });
        }

        const cleanIdentifier = rawIdentifier.toLowerCase();
        const normalizedHandle = cleanIdentifier.startsWith('@')
            ? cleanIdentifier.replace(/^@+/, '')
            : cleanIdentifier;

        // Support login via email OR username (with or without leading '@')
        const user = await UserModel.findOne({
            $or: [{ email: cleanIdentifier }, { username: normalizedHandle }]
        });

        if (!user || typeof user.password !== 'string') {
            return res.status(401).json({ message: "Invalid email, username, or password." });
        }

        const validity = await bcrypt.compare(password, user.password);

        if (!validity) {
            return res.status(401).json({ message: "Invalid email, username, or password." });
        }

        // Prevent banned accounts from logging in
        if (user.isBanned) {
            return res.status(403).json({
                message: user.banReason
                    ? `This account has been banned: ${user.banReason}`
                    : "This account has been banned and cannot log in."
            });
        }

        // Prevent deactivated accounts from logging in (checked after password verification to avoid leaking status)
        if (user.isDeactivated) {
            return res.status(403).json({
                message: "This account has been deactivated and cannot log in."
            });
        }

        const token = signAuthToken(user);
        const sanitizedUser = sanitizeUserDocument(user);
        return res.status(200).json({ user: sanitizedUser, token });
    } catch (error) {
        const safeMsg =
            process.env.NODE_ENV === 'production'
                ? "Unable to sign in right now. Please try again."
                : error.message;
        return res.status(500).json({ message: safeMsg });
    }
};


// Forgot Password (Module 1.3 Part B: SHA-256 hashed single-use short-lived token, zero account enumeration)
export const forgotPassword = async (req, res) => {
    const { email } = req.body;

    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
        return res.status(400).json({ message: emailCheck.message });
    }

    const emailConfigured = isEmailConfigured();
    const genericMessage = emailConfigured
        ? "If an account with that email exists, password reset instructions have been sent."
        : "If an account with that email exists, a secure reset token has been generated, but email delivery is not configured on this server.";

    try {
        const user = await UserModel.findOne({ email: emailCheck.email });

        // Do not issue reset tokens for deactivated or banned accounts or reveal existence
        if (user && !user.isDeactivated && !user.isBanned) {
            const rawToken = crypto.randomBytes(32).toString('hex');
            const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');

            user.passwordResetToken = hashedToken;
            user.passwordResetExpires = new Date(Date.now() + RESET_TOKEN_EXPIRY_MS);
            await user.save();

            const clientUrl = (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/$/, '');
            const resetUrl = `${clientUrl}/reset-password/${rawToken}`;

            await sendPasswordResetEmail({
                toEmail: user.email,
                resetUrl
            });
        }

        return res.status(200).json({
            message: genericMessage,
            emailConfigured
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


// Reset Password (Module 1.3 Part B: Verify SHA-256 token hash, enforce expiry & single-use, invalidate sessions)
export const resetPassword = async (req, res) => {
    const rawToken = req.params.token;
    const { password } = req.body;

    if (!rawToken || typeof rawToken !== 'string' || !rawToken.trim()) {
        return res.status(400).json({ message: "Reset token is required" });
    }

    const passwordCheck = validatePassword(password);
    if (!passwordCheck.valid) {
        return res.status(400).json({ message: passwordCheck.message });
    }

    try {
        const hashedToken = crypto.createHash('sha256').update(rawToken.trim()).digest('hex');

        const user = await UserModel.findOne({
            passwordResetToken: hashedToken,
            passwordResetExpires: { $gt: new Date() },
            isDeactivated: { $ne: true },
            isBanned: { $ne: true }
        });

        if (!user) {
            return res.status(400).json({
                message: "Password reset token is invalid or has expired."
            });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPass = await bcrypt.hash(password.toString(), salt);

        user.password = hashedPass;
        user.passwordResetToken = null;
        user.passwordResetExpires = null;
        user.tokenVersion = (typeof user.tokenVersion === 'number' ? user.tokenVersion : 0) + 1;

        await user.save();

        return res.status(200).json({
            message: "Password has been reset successfully. You can now sign in with your new password."
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};
