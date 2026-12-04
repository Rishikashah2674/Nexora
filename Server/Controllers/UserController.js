import mongoose from "mongoose";
import UserModel, { validateUsername, validatePassword } from "../Models/userModel.js";
import bcrypt from 'bcrypt';
import { sanitizeUserDocument, signAuthToken } from "./AuthController.js";
import { shouldVerifyUserSession } from "../Middleware/authMiddleWare.js";
import { upsertEventNotification, removeEventNotification } from "./NotificationController.js";
import NotificationModel from "../Models/notificationModel.js";
import { emitToUser } from "../Services/socketService.js";

/**
 * Sanitizes a user profile according to the requester's relationship & account privacy.
 * - Never exposes password, passwordResetToken, or passwordResetExpires.
 * - Private accounts expose only basic profile info (name, username, avatars, bio, counts)
 *   to non-followers while hiding sensitive/personal details and lists.
 */
export const sanitizeUserForViewer = (userDoc, requesterId = null) => {
    const raw = sanitizeUserDocument(userDoc);
    const ownerId = raw._id ? raw._id.toString() : '';
    const viewerId = requesterId ? requesterId.toString() : null;

    const isOwner = Boolean(viewerId && ownerId && viewerId === ownerId);
    const followersList = Array.isArray(raw.followers) ? raw.followers.map(String) : [];
    const followRequestsList = Array.isArray(raw.followRequests) ? raw.followRequests.map(String) : [];
    const isFollower = Boolean(viewerId && followersList.includes(viewerId));

    // Only owner sees their followRequests queue, savedPosts, and tokenVersion
    if (!isOwner) {
        delete raw.followRequests;
        delete raw.savedPosts;
        delete raw.tokenVersion;
    }

    if (raw.isPrivate && !isOwner && !isFollower) {
        return {
            _id: raw._id,
            firstname: raw.firstname,
            lastname: raw.lastname,
            username: raw.username,
            profilePicture: raw.profilePicture,
            coverPicture: raw.coverPicture,
            about: raw.about || '',
            isPrivate: true,
            isPrivateRestricted: true,
            followersCount: followersList.length,
            followingCount: Array.isArray(raw.following) ? raw.following.length : 0,
            hasRequestedFollow: Boolean(viewerId && followRequestsList.includes(viewerId))
        };
    }

    if (!isOwner) {
        delete raw.email;
    }

    return {
        ...raw,
        isPrivate: Boolean(raw.isPrivate),
        isPrivateRestricted: false,
        hasRequestedFollow: false
    };
};

// Check username availability (Module 1.1 / 1.2: Public availability endpoint with optional self-exclusion)
export const checkUsername = async (req, res) => {
    const raw = req.params.username;
    const excludeUserId = req.query?.userId;

    const validation = validateUsername(raw);
    if (!validation.valid) {
        return res.status(200).json({
            available: false,
            reason: validation.message.includes('reserved') ? 'reserved' : 'invalid_format',
            message: validation.message
        });
    }

    const cleanUsername = validation.username;

    const isDbOrMockReady =
        mongoose.connection?.readyState === 1 ||
        UserModel.findOne !== mongoose.Model.findOne;

    if (!isDbOrMockReady) {
        return res.status(503).json({
            available: false,
            reason: 'service_unavailable',
            message: 'Database connection is unavailable. Please try again shortly.'
        });
    }

    try {
        const query = { username: cleanUsername };
        if (excludeUserId) {
            query._id = { $ne: excludeUserId };
        }
        const existing = await UserModel.findOne(query);
        if (existing) {
            return res.status(200).json({
                available: false,
                reason: 'taken',
                message: "This username is already taken"
            });
        }

        return res.status(200).json({
            available: true,
            username: cleanUsername,
            message: "Username is available"
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


// Get all active users (sanitized for viewer, excludes deactivated and banned accounts)
export const getAllUsers = async (req, res) => {
    try {
        const users = await UserModel.find({
            isDeactivated: { $ne: true },
            isBanned: { $ne: true }
        });
        const requesterId = req.userId || null;

        const sanitized = (users || [])
            .filter((u) => !u.isDeactivated && !u.isBanned)
            .map((user) => sanitizeUserForViewer(user, requesterId));

        res.status(200).json(sanitized);
    } catch (error) {
        res.status(500).json(error);
    }
};


// Get a user (enforces deactivation/ban hiding and server-side privacy controls)
export const getUser = async (req, res) => {
    const id = req.params.id;
    const requesterId = req.userId || null;

    try {
        const user = await UserModel.findById(id);

        if (!user || user.isDeactivated || user.isBanned) {
            return res.status(404).json({ message: "Account not found or unavailable" });
        }

        const sanitized = sanitizeUserForViewer(user, requesterId);
        return res.status(200).json(sanitized);
    } catch (error) {
        return res.status(500).json(error);
    }
};


// Update a user (SEC-04: Whitelisted update fields & privilege escalation prevention + privacy toggle)
export const updateUser = async (req, res) => {
    const id = req.params.id;
    const requesterId = (req.userId || req.body._id);

    if (!requesterId) {
        return res.status(401).json({ message: "Authentication required" });
    }

    // Only allow updating one's own profile (or verified admin)
    let isAuthorized = requesterId.toString() === id.toString();
    if (!isAuthorized) {
        const requester = await UserModel.findById(requesterId);
        if (requester && requester.isAdmin) {
            isAuthorized = true;
        }
    }

    if (!isAuthorized) {
        return res.status(403).json("Access Denied! You can only update your own profile");
    }

    try {
        // SEC-04: Strict whitelist of editable profile fields
        // Explicitly prevents setting isAdmin, followers, following, email, password, tokenVersion, or _id
        const ALLOWED_PROFILE_FIELDS = [
            'firstname', 'lastname', 'about', 'livesin',
            'worksAt', 'country', 'relationship',
            'profilePicture', 'coverPicture'
        ];

        const updateData = {};
        for (const field of ALLOWED_PROFILE_FIELDS) {
            if (req.body[field] !== undefined) {
                updateData[field] = req.body[field];
            }
        }

        // Module 1.3: Allow toggling account privacy strictly as a boolean
        if (typeof req.body.isPrivate === 'boolean') {
            updateData.isPrivate = req.body.isPrivate;
            if (req.body.isPrivate === false) {
                updateData.followRequests = [];
            }
        }

        // Module 1.2: Username editing with validation and duplicate prevention
        if (req.body.username !== undefined) {
            const rawUsername = typeof req.body.username === 'string' ? req.body.username.trim() : '';
            if (rawUsername) {
                const validation = validateUsername(rawUsername);
                if (!validation.valid) {
                    return res.status(400).json({ message: validation.message });
                }
                const cleanUsername = validation.username;
                const existing = await UserModel.findOne({
                    username: cleanUsername,
                    _id: { $ne: id }
                });
                if (existing) {
                    return res.status(400).json({ message: "Username is already taken" });
                }
                updateData.username = cleanUsername;
            }
        }

        const updatedUser = await UserModel.findByIdAndUpdate(
            id,
            { $set: updateData },
            { new: true, runValidators: true }
        );

        if (!updatedUser) {
            return res.status(404).json("User not found");
        }

        if (
            req.body.isPrivate === false &&
            (mongoose.connection?.readyState === 1 || NotificationModel.deleteMany !== mongoose.Model.deleteMany)
        ) {
            try {
                await NotificationModel.deleteMany({
                    recipientId: id.toString(),
                    type: 'follow_request'
                });
            } catch (_cleanupErr) {
                // Best-effort cleanup of stale pending follow-request notifications
            }
        }

        const token = signAuthToken(updatedUser);
        const userWithoutPassword = sanitizeUserDocument(updatedUser);

        res.status(200).json({ user: userWithoutPassword, token });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};


// Change Password (Module 1.3 Part A: Requires currentPassword, enforces complexity, hashes new password, increments tokenVersion)
export const changePassword = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: "Authentication required" });
    }

    const { currentPassword, newPassword } = req.body || {};

    if (!currentPassword || !newPassword) {
        return res.status(400).json({ message: "Current password and new password are required" });
    }

    const passwordCheck = validatePassword(newPassword);
    if (!passwordCheck.valid) {
        return res.status(400).json({ message: passwordCheck.message });
    }

    try {
        const user = await UserModel.findById(requesterId);
        if (!user || user.isDeactivated || user.isBanned) {
            return res.status(404).json({ message: "Account not found or unavailable" });
        }

        const isCurrentValid = await bcrypt.compare(currentPassword.toString(), user.password);
        if (!isCurrentValid) {
            return res.status(400).json({ message: "Current password is incorrect" });
        }

        if (currentPassword === newPassword) {
            return res.status(400).json({ message: "New password must be different from your current password" });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPass = await bcrypt.hash(newPassword.toString(), salt);
        const nextTokenVersion = (typeof user.tokenVersion === 'number' ? user.tokenVersion : 0) + 1;

        const updatedUser = await UserModel.findByIdAndUpdate(
            requesterId,
            {
                $set: {
                    password: hashedPass,
                    tokenVersion: nextTokenVersion,
                    passwordResetToken: null,
                    passwordResetExpires: null
                }
            },
            { new: true }
        );

        const freshToken = signAuthToken(updatedUser || {
            ...user._doc,
            _id: user._id,
            tokenVersion: nextTokenVersion
        });

        return res.status(200).json({
            message: "Password changed successfully. Previous sessions have been invalidated.",
            token: freshToken,
            user: sanitizeUserDocument(updatedUser || user)
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


// Deactivate Account (Module 1.3 Part D: Password-confirmed soft deactivation without deleting user data)
export const deactivateAccount = async (req, res) => {
    const requesterId = req.userId;
    if (!requesterId) {
        return res.status(401).json({ message: "Authentication required" });
    }

    const { password } = req.body || {};
    if (!password || typeof password !== 'string') {
        return res.status(400).json({ message: "Password confirmation is required to deactivate your account" });
    }

    try {
        const user = await UserModel.findById(requesterId);
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        if (user.isDeactivated) {
            return res.status(400).json({ message: "Account is already deactivated" });
        }

        const isPasswordValid = await bcrypt.compare(password, user.password);
        if (!isPasswordValid) {
            return res.status(400).json({ message: "Incorrect password. Account was not deactivated." });
        }

        const nextTokenVersion = (typeof user.tokenVersion === 'number' ? user.tokenVersion : 0) + 1;

        await UserModel.findByIdAndUpdate(
            requesterId,
            {
                $set: {
                    isDeactivated: true,
                    deactivatedAt: new Date(),
                    tokenVersion: nextTokenVersion,
                    passwordResetToken: null,
                    passwordResetExpires: null
                }
            },
            { new: true }
        );

        return res.status(200).json({
            message: "Your account has been deactivated."
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


// Delete a User (SEC-05: Account deletion only by owner or verified database admin)
export const deleteUser = async (req, res) => {
    const id = req.params.id;
    const requesterId = (req.userId || req.body._id);

    if (!requesterId) {
        return res.status(401).json({ message: "Authentication required" });
    }

    try {
        // SEC-05: Ignore client-supplied currentUserAdminStatus in req.body
        // Verify authorization via token ownership or database-verified admin status
        let isAuthorized = requesterId.toString() === id.toString();
        if (!isAuthorized) {
            const requester = await UserModel.findById(requesterId);
            if (requester && requester.isAdmin === true) {
                isAuthorized = true;
            }
        }

        if (!isAuthorized) {
            return res.status(403).json("Access Denied! You can only delete your own profile or must be an admin");
        }

        // Prevent deletion of the last active administrator
        if (
            shouldVerifyUserSession() &&
            (mongoose.connection?.readyState === 1 || UserModel.countDocuments !== mongoose.Model.countDocuments)
        ) {
            const targetUser = await UserModel.findById(id);
            if (targetUser && targetUser.isAdmin && !targetUser.isDeactivated && !targetUser.isBanned) {
                const activeAdminCount = await UserModel.countDocuments({
                    isAdmin: true,
                    isDeactivated: { $ne: true },
                    isBanned: { $ne: true }
                });
                if (activeAdminCount <= 1) {
                    return res.status(400).json({ message: "Action blocked: Cannot delete the last active administrator." });
                }
            }
        }

        const deleted = await UserModel.findByIdAndDelete(id);
        if (!deleted) {
            return res.status(404).json("User not found");
        }

        res.status(200).json("User deleted successfully");
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};


// Follow a User (Module 1.3 Part C: Private accounts require follow request approval; public accounts follow immediately)
export const followUser = async (req, res) => {
    const id = req.params.id;
    const requesterId = (req.userId || req.body._id || '').toString();

    if (!requesterId) {
        return res.status(401).json({ message: "Authentication required" });
    }

    if (requesterId === id.toString()) {
        return res.status(403).json("Action forbidden");
    }

    try {
        const targetUser = await UserModel.findById(id);
        const followingUser = await UserModel.findById(requesterId);

        if (!targetUser || targetUser.isDeactivated || targetUser.isBanned || !followingUser || followingUser.isDeactivated || followingUser.isBanned) {
            return res.status(404).json("User not found");
        }

        const existingFollowers = (targetUser.followers || []).map(String);
        if (existingFollowers.includes(requesterId)) {
            return res.status(403).json("User is Already followed by you");
        }

        // Enforce pending follow request for private accounts (prevent duplicates)
        if (targetUser.isPrivate) {
            const existingRequests = (targetUser.followRequests || []).map(String);
            if (existingRequests.includes(requesterId)) {
                return res.status(200).json({
                    status: 'requested',
                    alreadyRequested: true,
                    message: "Follow request already pending"
                });
            }

            await targetUser.updateOne({ $addToSet: { followRequests: requesterId } });

            await upsertEventNotification({
                recipientId: id,
                senderId: requesterId,
                type: 'follow_request'
            });

            emitToUser(id, 'follow_request:updated', {
                action: 'created',
                targetUserId: id.toString(),
                requesterId
            });

            return res.status(200).json({ status: 'requested', message: "Follow request sent" });
        }

        // Public account: immediate follow without approval (atomic deduplication + clear any stale request)
        await targetUser.updateOne({
            $addToSet: { followers: requesterId },
            $pull: { followRequests: requesterId }
        });
        await followingUser.updateOne({ $addToSet: { following: id } });

        await upsertEventNotification({
            recipientId: id,
            senderId: requesterId,
            type: 'follow'
        });

        return res.status(200).json({ status: 'following', message: "User Followed!" });
    } catch (error) {
        return res.status(500).json(error);
    }
};


// UnFollow a User or Cancel Pending Follow Request
export const UnFollowUser = async (req, res) => {
    const id = req.params.id;
    const requesterId = (req.userId || req.body._id || '').toString();

    if (!requesterId) {
        return res.status(401).json({ message: "Authentication required" });
    }

    if (requesterId === id.toString()) {
        return res.status(403).json("Action forbidden");
    }

    try {
        const targetUser = await UserModel.findById(id);
        const followingUser = await UserModel.findById(requesterId);

        if (!targetUser || !followingUser) {
            return res.status(404).json("User not found");
        }

        const existingFollowers = (targetUser.followers || []).map(String);
        const existingRequests = (targetUser.followRequests || []).map(String);

        if (existingFollowers.includes(requesterId)) {
            await targetUser.updateOne({ $pull: { followers: requesterId } });
            await followingUser.updateOne({ $pull: { following: id } });
            await removeEventNotification({
                recipientId: id,
                senderId: requesterId,
                type: 'follow'
            });
            return res.status(200).json({ status: 'unfollowed', message: "User Unfollowed!" });
        } else if (existingRequests.includes(requesterId)) {
            await targetUser.updateOne({ $pull: { followRequests: requesterId } });
            await removeEventNotification({
                recipientId: id,
                senderId: requesterId,
                type: 'follow_request'
            });
            emitToUser(id, 'follow_request:updated', {
                action: 'cancelled',
                targetUserId: id.toString(),
                requesterId
            });
            return res.status(200).json({ status: 'cancelled', message: "Follow request cancelled" });
        } else {
            return res.status(403).json("User is not followed by you");
        }
    } catch (error) {
        return res.status(500).json(error);
    }
};


// Get pending follow requests for the authenticated account owner
export const getFollowRequests = async (req, res) => {
    const id = req.params.id;
    const requesterId = (req.userId || '').toString();

    if (!requesterId || requesterId !== id.toString()) {
        return res.status(403).json({ message: "Access denied" });
    }

    try {
        const owner = await UserModel.findById(id);
        if (!owner || owner.isDeactivated) {
            return res.status(404).json({ message: "User not found" });
        }

        const requestIds = (owner.followRequests || []).map(String);
        if (requestIds.length === 0) {
            return res.status(200).json([]);
        }

        const requesters = await UserModel.find({
            _id: { $in: requestIds },
            isDeactivated: { $ne: true }
        });

        const safeList = (requesters || []).map((u) => ({
            _id: u._id,
            firstname: u.firstname,
            lastname: u.lastname,
            username: u.username,
            profilePicture: u.profilePicture
        }));

        return res.status(200).json(safeList);
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


// Accept a pending follow request (Account owner only)
export const acceptFollowRequest = async (req, res) => {
    const id = req.params.id;
    const ownerId = (req.userId || '').toString();
    const { requesterId } = req.body || {};

    if (!ownerId || ownerId !== id.toString()) {
        return res.status(403).json({ message: "Access denied" });
    }

    if (!requesterId) {
        return res.status(400).json({ message: "requesterId is required" });
    }

    try {
        const owner = await UserModel.findById(ownerId);
        const requester = await UserModel.findById(requesterId);

        if (!owner || !requester || requester.isDeactivated) {
            return res.status(404).json({ message: "User not found" });
        }

        const reqStr = requesterId.toString();
        if (!(owner.followRequests || []).map(String).includes(reqStr)) {
            return res.status(400).json({ message: "No pending follow request from this user" });
        }

        await owner.updateOne({
            $pull: { followRequests: reqStr },
            $addToSet: { followers: reqStr }
        });
        await requester.updateOne({
            $addToSet: { following: ownerId }
        });

        await removeEventNotification({
            recipientId: ownerId,
            senderId: reqStr,
            type: 'follow_request'
        });

        await upsertEventNotification({
            recipientId: ownerId,
            senderId: reqStr,
            type: 'follow'
        });

        await upsertEventNotification({
            recipientId: reqStr,
            senderId: ownerId,
            type: 'follow_request_accepted'
        });

        emitToUser(ownerId, 'follow_request:updated', {
            action: 'accepted',
            targetUserId: ownerId,
            requesterId: reqStr
        });
        emitToUser(reqStr, 'follow_request:updated', {
            action: 'accepted',
            targetUserId: ownerId,
            requesterId: reqStr
        });

        return res.status(200).json({ message: "Follow request accepted", requesterId: reqStr });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


// Reject/Decline a pending follow request (Account owner only)
export const rejectFollowRequest = async (req, res) => {
    const id = req.params.id;
    const ownerId = (req.userId || '').toString();
    const { requesterId } = req.body || {};

    if (!ownerId || ownerId !== id.toString()) {
        return res.status(403).json({ message: "Access denied" });
    }

    if (!requesterId) {
        return res.status(400).json({ message: "requesterId is required" });
    }

    try {
        const owner = await UserModel.findById(ownerId);
        if (!owner) {
            return res.status(404).json({ message: "User not found" });
        }

        const reqStr = requesterId.toString();
        await owner.updateOne({ $pull: { followRequests: reqStr } });
        await removeEventNotification({
            recipientId: ownerId,
            senderId: reqStr,
            type: 'follow_request'
        });

        emitToUser(ownerId, 'follow_request:updated', {
            action: 'rejected',
            targetUserId: ownerId,
            requesterId: reqStr
        });

        return res.status(200).json({ message: "Follow request declined", requesterId: reqStr });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};
