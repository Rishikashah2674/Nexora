import express from 'express';
import authMiddleWare from '../Middleware/authMiddleWare.js';
import {
    createOrGetConversation,
    getUserConversations,
    getConversationById
} from '../Controllers/ConversationController.js';

const router = express.Router();

router.post('/', authMiddleWare, createOrGetConversation);
router.get('/', authMiddleWare, getUserConversations);
router.get('/:conversationId', authMiddleWare, getConversationById);

export default router;
