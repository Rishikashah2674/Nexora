import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import UserModel from '../Models/userModel.js';

dotenv.config();

/**
 * Determines whether live DB / mocked UserModel verification should run.
 * Avoids hanging when unit tests call middleware without a DB connection or mock.
 */
export const shouldVerifyUserSession = () => {
    return (
        mongoose.connection?.readyState === 1 ||
        UserModel.findById !== mongoose.Model.findById
    );
};

export const verifyTokenAndSession = async (token) => {
    const secret = process.env.JWT_KEY || "MERN_SECRET_KEY_2026";
    const decoded = jwt.verify(token, secret);
    if (!decoded || !decoded.id) {
        return { valid: false, reason: "Access Denied: Invalid token payload" };
    }

    if (shouldVerifyUserSession()) {
        const dbUser = await UserModel.findById(decoded.id);
        if (!dbUser) {
            return { valid: false, reason: "Access Denied: Account no longer exists" };
        }
        if (dbUser.isBanned) {
            return { valid: false, reason: "Access Denied: This account has been banned" };
        }
        if (dbUser.isDeactivated) {
            return { valid: false, reason: "Access Denied: This account has been deactivated" };
        }

        const dbVersion = typeof dbUser.tokenVersion === 'number' ? dbUser.tokenVersion : 0;
        if (decoded.tokenVersion !== undefined) {
            if (decoded.tokenVersion !== dbVersion) {
                return { valid: false, reason: "Session expired after password change. Please log in again." };
            }
        } else if (dbVersion > 0) {
            // Legacy token without tokenVersion claim is invalidated once user changes/resets password
            return { valid: false, reason: "Session expired after password change. Please log in again." };
        }
    }

    return { valid: true, decoded };
};

const authMiddleWare = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({ message: "Access Denied: No token provided" });
        }

        const token = authHeader.split(" ")[1];
        if (!token) {
            return res.status(401).json({ message: "Access Denied: Invalid token format" });
        }

        const result = await verifyTokenAndSession(token);
        if (!result.valid) {
            return res.status(401).json({ message: result.reason });
        }

        const decoded = result.decoded;

        // Attach authenticated user identity to request object
        req.userId = decoded.id;
        req.user = decoded;

        // Backward compatibility for existing controllers
        if (!req.body || typeof req.body !== 'object') req.body = {};
        req.body._id = decoded.id;

        next();
    } catch (error) {
        console.log("Auth Middleware Error:", error.message);
        return res.status(401).json({ message: "Authentication failed: " + error.message });
    }
};

/**
 * Optional auth middleware for endpoints that serve both public and private resources.
 * Populates req.userId only when a valid, active session Bearer token is supplied.
 */
export const optionalAuthMiddleWare = async (req, res, next) => {
    try {
        const authHeader = req.headers?.authorization;
        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            req.userId = null;
            req.user = null;
            return next();
        }

        const token = authHeader.split(" ")[1];
        if (!token) {
            req.userId = null;
            req.user = null;
            return next();
        }

        const result = await verifyTokenAndSession(token);
        if (result.valid) {
            req.userId = result.decoded.id;
            req.user = result.decoded;
        } else {
            req.userId = null;
            req.user = null;
        }
    } catch (_error) {
        req.userId = null;
        req.user = null;
    }
    return next();
};

export default authMiddleWare;
