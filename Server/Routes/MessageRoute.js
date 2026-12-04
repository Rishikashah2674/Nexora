import express from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import authMiddleWare from '../Middleware/authMiddleWare.js';
import ConversationModel from '../Models/conversationModel.js';
import {
    getMessages,
    sendMessage,
    markConversationMessagesRead,
    getMessageMedia,
    deleteMessage,
    messageRateLimiter
} from '../Controllers/MessageController.js';
import { chatImageUpload, cleanupPartialMulterFiles } from './UploadRoute.js';

const router = express.Router();

// Pre-validate conversation membership before streaming multipart chat uploads onto disk
const conditionalChatImageUpload = async (req, res, next) => {
    const contentType = req.headers?.['content-type'] || '';
    if (!contentType.toLowerCase().includes('multipart/form-data')) {
        return next();
    }

    const { conversationId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return res.status(400).json({ message: 'Invalid conversation ID' });
    }

    try {
        const conversation = await ConversationModel.findById(conversationId);
        if (!conversation) {
            return res.status(404).json({ message: 'Conversation not found' });
        }
        const participants = (conversation.participants || []).map(String);
        if (!participants.includes(String(req.userId || ''))) {
            return res.status(403).json({
                message: 'Access denied: You are not a participant in this conversation'
            });
        }
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }

    return chatImageUpload.fields([
        { name: 'image', maxCount: 1 },
        { name: 'file', maxCount: 1 }
    ])(req, res, async (err) => {
        const uploadedList = [
            ...(req.files?.image || []),
            ...(req.files?.file || [])
        ];

        if (err) {
            await cleanupPartialMulterFiles(uploadedList);
            if (err instanceof multer.MulterError) {
                if (err.code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({ message: 'Image size exceeds 5MB limit' });
                }
                if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
                    return res.status(400).json({ message: 'Only 1 image can be sent per message' });
                }
            }
            return res.status(400).json({ message: err.message || 'Invalid image upload' });
        }

        if (uploadedList.length > 1) {
            await cleanupPartialMulterFiles(uploadedList);
            return res.status(400).json({ message: 'Only 1 image can be sent per message' });
        }

        req.file = uploadedList[0] || null;
        return next();
    });
};

router.get('/:conversationId/media/:filename', authMiddleWare, getMessageMedia);
router.get('/:conversationId', authMiddleWare, getMessages);
router.post('/:conversationId', authMiddleWare, messageRateLimiter, conditionalChatImageUpload, sendMessage);
router.put('/:conversationId/read', authMiddleWare, markConversationMessagesRead);
router.delete('/:messageId', authMiddleWare, deleteMessage);

export default router;
