import UserModel, { validateUsername, validateEmail, validatePassword } from '../Models/userModel.js';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { isEmailConfigured, sendPasswordResetEmail } from '../Services/emailService.js';

const RESET_TOKEN_EXPIRY_MS = 20 * 60 * 1000; // 20 minutes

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
    const { email, password, firstname, lastname, username } = req.body;

    try {
        if (!email || !password || !firstname || !lastname || !username) {
            return res.status(400).json({ message: "All fields (firstname, lastname, username, email, password) are required!" });
        }

        // Validate username format and check reserved list
        const usernameCheck = validateUsername(username);
        if (!usernameCheck.valid) {
            return res.status(400).json({ message: usernameCheck.message });
        }
        const cleanUsername = usernameCheck.username;

        // Check for duplicate username
        const existingUsername = await UserModel.findOne({ username: cleanUsername });
        if (existingUsername) {
            return res.status(400).json({ message: "This username is already taken. Please choose another." });
        }

        // Validate email format
        const emailCheck = validateEmail(email);
        if (!emailCheck.valid) {
            return res.status(400).json({ message: emailCheck.message });
        }
        const cleanEmail = emailCheck.email;

        // Check for duplicate email
        const existingEmail = await UserModel.findOne({ email: cleanEmail });
        if (existingEmail) {
            return res.status(400).json({ message: "This user already exists!" });
        }

        // Enforce password complexity (min 8 chars, 1 number, 1 special char)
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
            firstname: firstname.trim(),
            lastname: lastname.trim(),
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
        res.status(200).json({ user: sanitizedUser, token });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};


// Login users (Module 1.1 & 1.3: Compatible login via email OR username, rejects deactivated accounts)
export const loginUser = async (req, res) => {
    const { email, password } = req.body;

    try {
        if (!email || !password) {
            return res.status(400).json("Please enter both email and password!");
        }

        const identifier = email.trim().toLowerCase();

        // Support login via email OR username while remaining backward-compatible
        const user = await UserModel.findOne({
            $or: [{ email: identifier }, { username: identifier }]
        });

        if (user) {
            const validity = await bcrypt.compare(password, user.password);

            if (!validity) {
                return res.status(400).json("Sorry, Please enter the correct email or password!");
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
        } else {
            return res.status(404).json("Sorry, Please enter the correct email or password!");
        }
    } catch (error) {
        return res.status(500).json({ message: error.message });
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
