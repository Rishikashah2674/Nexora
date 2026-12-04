import express from "express";
import {
    UnFollowUser,
    acceptFollowRequest,
    changePassword,
    checkUsername,
    deactivateAccount,
    deleteUser,
    followUser,
    getAllUsers,
    getFollowRequests,
    getUser,
    rejectFollowRequest,
    updateUser
} from "../Controllers/UserController.js";
import authMiddleWare, { optionalAuthMiddleWare } from "../Middleware/authMiddleWare.js";

const router = express.Router();

router.get('/', optionalAuthMiddleWare, getAllUsers);
router.get('/check-username/:username', checkUsername);

// Module 1.3: Authenticated Account Security & Deactivation Endpoints
router.post('/change-password', authMiddleWare, changePassword);
router.post('/deactivate', authMiddleWare, deactivateAccount);

// Follow Requests & User Profile Endpoints
router.get('/:id/follow-requests', authMiddleWare, getFollowRequests);
router.get('/:id', optionalAuthMiddleWare, getUser);
router.put('/:id', authMiddleWare, updateUser);
router.delete('/:id', authMiddleWare, deleteUser);
router.put('/:id/follow', authMiddleWare, followUser);
router.put('/:id/unfollow', authMiddleWare, UnFollowUser);
router.put('/:id/accept-follow', authMiddleWare, acceptFollowRequest);
router.put('/:id/reject-follow', authMiddleWare, rejectFollowRequest);

export default router;
