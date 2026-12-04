import express from 'express';
import authMiddleWare, { optionalAuthMiddleWare } from '../Middleware/authMiddleWare.js';
import {
    getPostComments,
    createComment,
    createReply,
    updateComment,
    deleteComment
} from '../Controllers/CommentController.js';

const router = express.Router();

// Write operations require strict JWT + active session verification
router.post('/:postId/:commentId/reply', authMiddleWare, createReply);
router.post('/:postId', authMiddleWare, createComment);
router.put('/:commentId', authMiddleWare, updateComment);
router.delete('/:commentId', authMiddleWare, deleteComment);

// Retrieval supports both public posts (optional auth) and private follower-gated posts
router.get('/:postId', optionalAuthMiddleWare, getPostComments);

export default router;
