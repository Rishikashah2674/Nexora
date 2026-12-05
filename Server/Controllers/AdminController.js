import mongoose from "mongoose";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import UserModel from "../Models/userModel.js";
import AdminLogModel from "../Models/adminLogModel.js";

export const adminLogin = async (req, res) => {
    const { email, password } = req.body || {};

    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!cleanEmail || typeof password !== "string" || !password) {
        return res.status(400).json({ message: "Admin email and password are required." });
    }

    const configuredEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
    const configuredHash = (process.env.ADMIN_PASSWORD_HASH || "").trim();

    if (!configuredEmail || !configuredHash) {
        return res.status(503).json({
            message: "Static admin login is not configured on this server."
        });
    }

    try {
        const emailMatches = cleanEmail === configuredEmail;
        const passwordMatches = emailMatches
            ? await bcrypt.compare(password, configuredHash)
            : false;

        if (!emailMatches || !passwordMatches) {
            return res.status(401).json({ message: "Invalid admin email or password." });
        }

        const adminSecret =
            process.env.ADMIN_JWT_SECRET || process.env.JWT_KEY || "MERN_SECRET_KEY_2026";
        const token = jwt.sign(
            {
                id: "static-admin",
                email: configuredEmail,
                isAdmin: true,
                isStaticAdmin: true,
                role: "static_admin"
            },
            adminSecret,
            { expiresIn: "12h" }
        );

        return res.status(200).json({
            admin: {
                id: "static-admin",
                email: configuredEmail,
                isAdmin: true,
                isStaticAdmin: true
            },
            token
        });
    } catch (error) {
        return res.status(500).json({ message: "Unable to authenticate admin." });
    }
};

/**
 * Sanitizes a user document for admin dashboard consumption.
 * Explicitly excludes password hashes, passwordResetToken, passwordResetExpires, and tokenVersion.
 */
export const sanitizeAdminUser = (userDoc) => {
    const raw = userDoc?._doc ? { ...userDoc._doc } : { ...userDoc };
    return {
        _id: raw._id,
        username: raw.username || null,
        firstname: raw.firstname || "",
        lastname: raw.lastname || "",
        email: raw.email || "",
        profilePicture: raw.profilePicture || null,
        coverPicture: raw.coverPicture || null,
        worksAt: raw.worksAt || "",
        about: raw.about || "",
        livesin: raw.livesin || "",
        country: raw.country || "",
        isAdmin: Boolean(raw.isAdmin),
        isPrivate: Boolean(raw.isPrivate),
        isDeactivated: Boolean(raw.isDeactivated),
        deactivatedAt: raw.deactivatedAt || null,
        isBanned: Boolean(raw.isBanned),
        banReason: raw.banReason || null,
        bannedAt: raw.bannedAt || null,
        bannedBy: raw.bannedBy || null,
        followersCount: Array.isArray(raw.followers) ? raw.followers.length : 0,
        followingCount: Array.isArray(raw.following) ? raw.following.length : 0,
        createdAt: raw.createdAt || null,
        updatedAt: raw.updatedAt || null
    };
};

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// 1. Overview Metrics (Real database counts)
export const getAdminOverview = async (_req, res) => {
    try {
        const [totalUsers, activeUsers, deactivatedUsers, bannedUsers, adminUsers] = await Promise.all([
            UserModel.countDocuments({}),
            UserModel.countDocuments({ isDeactivated: { $ne: true }, isBanned: { $ne: true } }),
            UserModel.countDocuments({ isDeactivated: true }),
            UserModel.countDocuments({ isBanned: true }),
            UserModel.countDocuments({ isAdmin: true, isDeactivated: { $ne: true }, isBanned: { $ne: true } })
        ]);

        return res.status(200).json({
            totalUsers,
            activeUsers,
            deactivatedUsers,
            bannedUsers,
            adminUsers
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// 2. Get All Users with Pagination, Search, and Status Filtering
export const getAdminUsers = async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query?.page, 10) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query?.limit, 10) || 10));
        const search = typeof req.query?.search === "string" ? req.query.search.trim() : "";
        const status = typeof req.query?.status === "string" ? req.query.status.trim().toLowerCase() : "all";

        const filter = {};

        if (status === "active") {
            filter.isDeactivated = { $ne: true };
            filter.isBanned = { $ne: true };
        } else if (status === "deactivated") {
            filter.isDeactivated = true;
        } else if (status === "banned") {
            filter.isBanned = true;
        }

        if (search) {
            const safePattern = new RegExp(escapeRegex(search), "i");
            filter.$or = [
                { username: safePattern },
                { firstname: safePattern },
                { lastname: safePattern },
                { email: safePattern }
            ];
        }

        const skip = (page - 1) * limit;

        const [users, total] = await Promise.all([
            UserModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
            UserModel.countDocuments(filter)
        ]);

        const sanitizedUsers = (users || []).map((u) => sanitizeAdminUser(u));
        const totalPages = Math.max(1, Math.ceil(total / limit));

        return res.status(200).json({
            users: sanitizedUsers,
            pagination: {
                page,
                limit,
                total,
                totalPages
            }
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// 3. Get Single User Details & Recent Moderation History
export const getAdminUserDetails = async (req, res) => {
    const id = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(404).json({ message: "User not found" });
    }

    try {
        const user = await UserModel.findById(id);
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        const recentLogs = await AdminLogModel.find({ targetUserId: id.toString() })
            .sort({ createdAt: -1 })
            .limit(10);

        return res.status(200).json({
            user: sanitizeAdminUser(user),
            recentLogs: recentLogs || []
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// 4. Promote / Demote User Role (Protects last active administrator)
export const updateUserRole = async (req, res) => {
    const id = req.params.id;
    const { isAdmin, reason } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(404).json({ message: "User not found" });
    }

    if (typeof isAdmin !== "boolean") {
        return res.status(400).json({ message: "isAdmin boolean value is required" });
    }

    try {
        const target = await UserModel.findById(id);
        if (!target) {
            return res.status(404).json({ message: "User not found" });
        }

        if (Boolean(target.isAdmin) === isAdmin) {
            return res.status(400).json({
                message: isAdmin ? "User is already an administrator" : "User is already a regular member"
            });
        }

        // Prevent demoting the last active administrator (including self-demotion)
        if (!isAdmin && target.isAdmin) {
            const activeAdminCount = await UserModel.countDocuments({
                isAdmin: true,
                isDeactivated: { $ne: true },
                isBanned: { $ne: true }
            });

            if (activeAdminCount <= 1) {
                return res.status(400).json({
                    message: "Action blocked: Cannot demote the last active administrator."
                });
            }
        }

        const updatedUser = await UserModel.findByIdAndUpdate(
            id,
            { $set: { isAdmin } },
            { new: true }
        );

        await AdminLogModel.create({
            adminId: req.userId.toString(),
            adminUsername: req.adminUser?.username || req.adminUser?.firstname || "",
            targetUserId: id.toString(),
            targetUsername: target.username || target.email || "",
            action: isAdmin ? "PROMOTE_ADMIN" : "DEMOTE_ADMIN",
            reason: typeof reason === "string" && reason.trim() ? reason.trim() : null
        });

        return res.status(200).json({
            message: isAdmin
                ? "User has been promoted to administrator."
                : "Administrator privileges have been revoked.",
            user: sanitizeAdminUser(updatedUser)
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// 5. Ban User (Requires reason, preserves deactivation state, invalidates active tokens)
export const banUser = async (req, res) => {
    const id = req.params.id;
    const { reason } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(404).json({ message: "User not found" });
    }

    const cleanReason = typeof reason === "string" ? reason.trim() : "";
    if (cleanReason.length < 3) {
        return res.status(400).json({ message: "A ban reason (at least 3 characters) is required." });
    }

    if (id.toString() === (req.userId || "").toString()) {
        return res.status(400).json({ message: "Administrators cannot ban their own account." });
    }

    try {
        const target = await UserModel.findById(id);
        if (!target) {
            return res.status(404).json({ message: "User not found" });
        }

        if (target.isBanned) {
            return res.status(400).json({ message: "This user is already banned." });
        }

        if (target.isAdmin) {
            const activeAdminCount = await UserModel.countDocuments({
                isAdmin: true,
                isDeactivated: { $ne: true },
                isBanned: { $ne: true }
            });
            if (activeAdminCount <= 1) {
                return res.status(400).json({
                    message: "Action blocked: Cannot ban the last active administrator."
                });
            }
        }

        const nextTokenVersion = (typeof target.tokenVersion === "number" ? target.tokenVersion : 0) + 1;

        const updatedUser = await UserModel.findByIdAndUpdate(
            id,
            {
                $set: {
                    isBanned: true,
                    banReason: cleanReason,
                    bannedAt: new Date(),
                    bannedBy: req.userId.toString(),
                    tokenVersion: nextTokenVersion,
                    passwordResetToken: null,
                    passwordResetExpires: null
                }
            },
            { new: true }
        );

        await AdminLogModel.create({
            adminId: req.userId.toString(),
            adminUsername: req.adminUser?.username || req.adminUser?.firstname || "",
            targetUserId: id.toString(),
            targetUsername: target.username || target.email || "",
            action: "BAN_USER",
            reason: cleanReason
        });

        return res.status(200).json({
            message: "User account has been banned.",
            user: sanitizeAdminUser(updatedUser)
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// 6. Unban User (Preserves isDeactivated status — never silently reactivates deactivated accounts)
export const unbanUser = async (req, res) => {
    const id = req.params.id;
    const { reason } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(404).json({ message: "User not found" });
    }

    try {
        const target = await UserModel.findById(id);
        if (!target) {
            return res.status(404).json({ message: "User not found" });
        }

        if (!target.isBanned) {
            return res.status(400).json({ message: "This user is not currently banned." });
        }

        const updatedUser = await UserModel.findByIdAndUpdate(
            id,
            {
                $set: {
                    isBanned: false,
                    banReason: null,
                    bannedAt: null,
                    bannedBy: null
                }
            },
            { new: true }
        );

        await AdminLogModel.create({
            adminId: req.userId.toString(),
            adminUsername: req.adminUser?.username || req.adminUser?.firstname || "",
            targetUserId: id.toString(),
            targetUsername: target.username || target.email || "",
            action: "UNBAN_USER",
            reason: typeof reason === "string" && reason.trim() ? reason.trim() : null
        });

        return res.status(200).json({
            message: "User ban has been lifted.",
            user: sanitizeAdminUser(updatedUser)
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// 7. Recent Admin Activity Logs
export const getAdminLogs = async (req, res) => {
    try {
        const limit = Math.min(50, Math.max(1, parseInt(req.query?.limit, 10) || 20));
        const logs = await AdminLogModel.find({}).sort({ createdAt: -1 }).limit(limit);
        return res.status(200).json({ logs: logs || [] });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};
