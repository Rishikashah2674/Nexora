import mongoose from "mongoose";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import UserModel from "../Models/userModel.js";
import AdminLogModel from "../Models/adminLogModel.js";
import postModel from "../Models/postModel.js";
import CommentModel from "../Models/commentModel.js";
import StoryModel from "../Models/storyModel.js";
import MessageModel from "../Models/messageModel.js";
import { safeDeletePostMediaFile } from "./PostController.js";
import { cleanupNotificationsForPost } from "./NotificationController.js";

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

// 1. Overview Metrics (Real database counts + recent activity)
export const getAdminOverview = async (_req, res) => {
    try {
        const isLiveDb = mongoose.connection?.readyState === 1;

        const [totalUsers, activeUsers, deactivatedUsers, bannedUsers, adminUsers] = await Promise.all([
            UserModel.countDocuments({}),
            UserModel.countDocuments({ isDeactivated: { $ne: true }, isBanned: { $ne: true } }),
            UserModel.countDocuments({ isDeactivated: true }),
            UserModel.countDocuments({ isBanned: true }),
            UserModel.countDocuments({ isAdmin: true, isDeactivated: { $ne: true }, isBanned: { $ne: true } })
        ]);

        if (!isLiveDb) {
            return res.status(200).json({
                totalUsers,
                activeUsers,
                deactivatedUsers,
                bannedUsers,
                adminUsers
            });
        }

        const [
            totalPosts,
            totalComments,
            totalStories,
            totalMessages,
            recentUsersDocs,
            recentPostsDocs,
            recentLogsDocs
        ] = await Promise.all([
            postModel.countDocuments({}),
            CommentModel.countDocuments({ isDeleted: { $ne: true } }),
            StoryModel.countDocuments({}),
            MessageModel.countDocuments({ isDeleted: { $ne: true } }),
            UserModel.find({}).sort({ createdAt: -1 }).limit(5),
            postModel.find({}).sort({ createdAt: -1 }).limit(5),
            AdminLogModel.find({}).sort({ createdAt: -1 }).limit(5)
        ]);

        const recentUsers = (recentUsersDocs || []).map((u) => sanitizeAdminUser(u));
        const recentPosts = (recentPostsDocs || []).map((p) => ({
            _id: p._id,
            userId: p.userId,
            desc: p.desc || "",
            mediaCount: Array.isArray(p.media) ? p.media.length : p.image ? 1 : 0,
            createdAt: p.createdAt || null
        }));

        return res.status(200).json({
            totalUsers,
            activeUsers,
            deactivatedUsers,
            bannedUsers,
            adminUsers,
            totalPosts,
            totalComments,
            totalStories,
            totalMessages,
            recentUsers,
            recentPosts,
            recentLogs: recentLogsDocs || []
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


// 8. Deactivate / Reactivate User Account
export const deactivateAdminUser = async (req, res) => {
    const targetId = req.params.id;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";

    if (!mongoose.Types.ObjectId.isValid(targetId)) {
        return res.status(404).json({ message: "User not found" });
    }
    if (targetId === req.userId?.toString()) {
        return res.status(400).json({ message: "You cannot deactivate your own account from Admin Dashboard" });
    }

    try {
        const targetUser = await UserModel.findById(targetId);
        if (!targetUser) {
            return res.status(404).json({ message: "User not found" });
        }
        if (targetUser.isDeactivated) {
            return res.status(400).json({ message: "Account is already deactivated" });
        }

        const updated = await UserModel.findByIdAndUpdate(
            targetId,
            { $set: { isDeactivated: true, deactivatedAt: new Date() } },
            { new: true }
        );

        await AdminLogModel.create({
            adminId: req.userId.toString(),
            adminUsername: req.adminUser?.username || req.adminUser?.email || "",
            targetUserId: targetId,
            targetUsername: targetUser.username || targetUser.email || "",
            action: "DEACTIVATE_USER",
            reason: reason || null
        });

        return res.status(200).json({
            message: "User account deactivated",
            user: sanitizeAdminUser(updated)
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const reactivateAdminUser = async (req, res) => {
    const targetId = req.params.id;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";

    if (!mongoose.Types.ObjectId.isValid(targetId)) {
        return res.status(404).json({ message: "User not found" });
    }

    try {
        const targetUser = await UserModel.findById(targetId);
        if (!targetUser) {
            return res.status(404).json({ message: "User not found" });
        }
        if (!targetUser.isDeactivated) {
            return res.status(400).json({ message: "Account is not deactivated" });
        }

        const updated = await UserModel.findByIdAndUpdate(
            targetId,
            { $set: { isDeactivated: false, deactivatedAt: null } },
            { new: true }
        );

        await AdminLogModel.create({
            adminId: req.userId.toString(),
            adminUsername: req.adminUser?.username || req.adminUser?.email || "",
            targetUserId: targetId,
            targetUsername: targetUser.username || targetUser.email || "",
            action: "REACTIVATE_USER",
            reason: reason || null
        });

        return res.status(200).json({
            message: "User account reactivated",
            user: sanitizeAdminUser(updated)
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// 9. Content Management: List & Search Posts (Paginated)
export const getAdminPosts = async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query?.page, 10) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query?.limit, 10) || 10));
        const search = typeof req.query?.search === "string" ? req.query.search.trim() : "";
        const mediaFilter = typeof req.query?.mediaType === "string" ? req.query.mediaType.trim().toLowerCase() : "all";

        const filter = {};
        if (mediaFilter === "image") {
            filter.$or = [{ image: { $nin: [null, ""] } }, { "media.type": "image" }];
        } else if (mediaFilter === "video") {
            filter["media.type"] = "video";
        } else if (mediaFilter === "text") {
            filter.$and = [
                { $or: [{ image: null }, { image: "" }, { image: { $exists: false } }] },
                { $or: [{ media: { $size: 0 } }, { media: { $exists: false } }] }
            ];
        }

        if (search) {
            const safePattern = new RegExp(escapeRegex(search), "i");
            const matchingUsers = await UserModel.find({
                $or: [{ username: safePattern }, { firstname: safePattern }, { lastname: safePattern }]
            }).select("_id");
            const matchingUserIds = (matchingUsers || []).map((u) => u._id.toString());

            const searchOr = [{ desc: safePattern }];
            if (matchingUserIds.length > 0) {
                searchOr.push({ userId: { $in: matchingUserIds } });
            }
            filter.$and = [...(filter.$and || []), { $or: searchOr }];
        }

        const skip = (page - 1) * limit;
        const [posts, total] = await Promise.all([
            postModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
            postModel.countDocuments(filter)
        ]);

        const authorIds = [...new Set((posts || []).map((p) => p.userId).filter(Boolean))];
        const authors = authorIds.length > 0 ? await UserModel.find({ _id: { $in: authorIds } }) : [];
        const authorMap = new Map((authors || []).map((a) => [a._id.toString(), sanitizeAdminUser(a)]));

        const enriched = (posts || []).map((p) => {
            const raw = p?._doc ? { ...p._doc } : { ...p };
            return {
                _id: raw._id,
                userId: raw.userId,
                author: authorMap.get(String(raw.userId)) || null,
                desc: raw.desc || "",
                image: raw.image || "",
                media: Array.isArray(raw.media) ? raw.media : [],
                likesCount: Array.isArray(raw.likes) ? raw.likes.length : 0,
                commentsCount: typeof raw.commentsCount === "number" ? raw.commentsCount : 0,
                createdAt: raw.createdAt || null
            };
        });

        return res.status(200).json({
            posts: enriched,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.max(1, Math.ceil(total / limit))
            }
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// 10. Content Management: Remove Policy-Violating Post with Reason & Audit Log
export const deleteAdminPost = async (req, res) => {
    const postId = req.params.id;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";

    if (!mongoose.Types.ObjectId.isValid(postId)) {
        return res.status(404).json({ message: "Post not found" });
    }
    if (!reason) {
        return res.status(400).json({ message: "A moderation reason is required to remove a post." });
    }

    try {
        const post = await postModel.findById(postId);
        if (!post) {
            return res.status(404).json({ message: "Post not found" });
        }

        const owner = post.userId ? await UserModel.findById(post.userId) : null;

        await post.deleteOne();

        if (post.image) {
            await safeDeletePostMediaFile(post.image);
        }
        if (Array.isArray(post.media)) {
            for (const item of post.media) {
                if (item?.filename) {
                    await safeDeletePostMediaFile(item.filename);
                }
            }
        }
        await CommentModel.deleteMany({ postId: postId.toString() });
        await cleanupNotificationsForPost(postId.toString());

        await AdminLogModel.create({
            adminId: req.userId.toString(),
            adminUsername: req.adminUser?.username || req.adminUser?.email || "",
            targetUserId: post.userId ? post.userId.toString() : "unknown",
            targetUsername: owner?.username || owner?.email || "",
            action: "REMOVE_POST",
            reason,
            metadata: { postId: postId.toString() }
        });

        return res.status(200).json({ message: "Post removed by administrator.", postId });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// 11. Real Database Analytics (7 / 30 / 90 days)
export const getAdminAnalytics = async (req, res) => {
    try {
        const rawDays = parseInt(req.query?.days, 10);
        const days = [7, 30, 90].includes(rawDays) ? rawDays : 30;

        const startDate = new Date();
        startDate.setHours(0, 0, 0, 0);
        startDate.setDate(startDate.getDate() - (days - 1));

        const [
            usersInRange,
            postsInRange,
            logsInRange,
            activeUsers,
            bannedUsers,
            deactivatedUsers,
            totalComments,
            totalLikesAgg
        ] = await Promise.all([
            UserModel.find({ createdAt: { $gte: startDate } }).select("createdAt"),
            postModel.find({ createdAt: { $gte: startDate } }).select("createdAt"),
            AdminLogModel.find({ createdAt: { $gte: startDate } }).select("action createdAt"),
            UserModel.countDocuments({ isDeactivated: { $ne: true }, isBanned: { $ne: true } }),
            UserModel.countDocuments({ isBanned: true }),
            UserModel.countDocuments({ isDeactivated: true }),
            CommentModel.countDocuments({ isDeleted: { $ne: true } }),
            postModel.aggregate([
                { $project: { likesCount: { $size: { $ifNull: ["$likes", []] } } } },
                { $group: { _id: null, totalLikes: { $sum: "$likesCount" } } }
            ])
        ]);

        const bucketMap = new Map();
        for (let i = 0; i < days; i += 1) {
            const d = new Date(startDate);
            d.setDate(startDate.getDate() + i);
            const key = d.toISOString().slice(0, 10);
            bucketMap.set(key, { date: key, users: 0, posts: 0, moderation: 0 });
        }

        for (const u of usersInRange || []) {
            if (!u.createdAt) continue;
            const key = new Date(u.createdAt).toISOString().slice(0, 10);
            if (bucketMap.has(key)) bucketMap.get(key).users += 1;
        }
        for (const p of postsInRange || []) {
            if (!p.createdAt) continue;
            const key = new Date(p.createdAt).toISOString().slice(0, 10);
            if (bucketMap.has(key)) bucketMap.get(key).posts += 1;
        }
        for (const l of logsInRange || []) {
            if (!l.createdAt) continue;
            const key = new Date(l.createdAt).toISOString().slice(0, 10);
            if (bucketMap.has(key)) bucketMap.get(key).moderation += 1;
        }

        const moderationBreakdown = {};
        for (const l of logsInRange || []) {
            moderationBreakdown[l.action] = (moderationBreakdown[l.action] || 0) + 1;
        }

        const totalLikes = totalLikesAgg?.[0]?.totalLikes || 0;

        return res.status(200).json({
            days,
            timeline: Array.from(bucketMap.values()),
            accountStatus: {
                active: activeUsers,
                banned: bannedUsers,
                deactivated: deactivatedUsers
            },
            engagement: {
                totalLikes,
                totalComments
            },
            moderationBreakdown
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};
