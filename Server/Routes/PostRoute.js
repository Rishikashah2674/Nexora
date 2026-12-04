import express from 'express';
import {
    bookmarkPost,
    createPost,
    deletePost,
    getPost,
    getSavedPosts,
    getUserPosts,
    like_dislike_Post,
    timeline,
    unbookmarkPost,
    updatePost
} from '../Controllers/PostController.js';
import authMiddleWare, { optionalAuthMiddleWare } from '../Middleware/authMiddleWare.js';

const router = express.Router();

// Saved / bookmarked posts for authenticated user (must precede /:id)
router.get('/saved', authMiddleWare, getSavedPosts);

// User-specific posts with server-side privacy & deactivation enforcement (must precede /:id)
router.get('/user/:userId', optionalAuthMiddleWare, getUserPosts);

// Post view with privacy & deactivation checks
router.get('/:id', optionalAuthMiddleWare, getPost);

// Authenticated post & engagement operations (SEC-01 & Module 2.3)
router.post('/', authMiddleWare, createPost);
router.put('/:id', authMiddleWare, updatePost);
router.delete('/:id', authMiddleWare, deletePost);
router.put('/:id/like_dislike', authMiddleWare, like_dislike_Post);
router.post('/:id/bookmark', authMiddleWare, bookmarkPost);
router.delete('/:id/bookmark', authMiddleWare, unbookmarkPost);
router.get('/:id/timeline', authMiddleWare, timeline);

export default router;
