import jwt from "jsonwebtoken";
import authMiddleWare from "./authMiddleWare.js";
import UserModel from "../Models/userModel.js";

/**
 * Dedicated Admin Authorization Middleware
 * Supports:
 * 1. Static Admin JWT (signed with ADMIN_JWT_SECRET || JWT_KEY, verified against ADMIN_EMAIL).
 * 2. Database-verified Admin user JWT (verified via authMiddleWare + UserModel.isAdmin === true).
 */
const adminMiddleWare = async (req, res, next) => {
    const authHeader = req.headers?.authorization;
    const token =
        typeof authHeader === "string" && authHeader.startsWith("Bearer ")
            ? authHeader.split(" ")[1]?.trim()
            : "";

    if (token) {
        const adminSecret = process.env.ADMIN_JWT_SECRET || process.env.JWT_KEY || "MERN_SECRET_KEY_2026";
        try {
            const decoded = jwt.verify(token, adminSecret);
            if (decoded && decoded.isStaticAdmin === true && decoded.isAdmin === true) {
                const configuredEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
                if (!configuredEmail || (decoded.email || "").toLowerCase() !== configuredEmail) {
                    return res.status(401).json({ message: "Access Denied: Invalid admin session" });
                }
                req.userId = decoded.id || "static-admin";
                req.adminUser = {
                    _id: req.userId,
                    email: configuredEmail,
                    isAdmin: true,
                    isStaticAdmin: true
                };
                return next();
            }
        } catch (_err) {
            // Fall through to standard authMiddleWare for normal DB-backed user/admin tokens
        }
    }

    await authMiddleWare(req, res, async () => {
        try {
            const requesterId = req.userId;
            if (!requesterId) {
                return res.status(401).json({ message: "Authentication required" });
            }

            const dbUser = await UserModel.findById(requesterId);
            if (!dbUser) {
                return res.status(401).json({ message: "Access Denied: Account not found" });
            }

            if (dbUser.isDeactivated || dbUser.isBanned) {
                return res.status(403).json({ message: "Access Denied: Account is inactive or banned" });
            }

            if (dbUser.isAdmin !== true) {
                return res.status(403).json({ message: "Access Denied: Administrator privileges required" });
            }

            req.adminUser = dbUser;
            return next();
        } catch (error) {
            return res.status(500).json({ message: error.message });
        }
    });
};

export default adminMiddleWare;
