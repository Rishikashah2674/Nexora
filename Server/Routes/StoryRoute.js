import express from 'express';
import authMiddleWare from '../Middleware/authMiddleWare.js';
import {
    createStory,
    getActiveStories,
    getStoryById,
    recordStoryView,
    getStoryViewers,
    toggleStoryLike,
    deleteStory
} from '../Controllers/StoryController.js';

const router = express.Router();

router.get('/', authMiddleWare, getActiveStories);
router.post('/', authMiddleWare, createStory);
router.get('/:id', authMiddleWare, getStoryById);
router.post('/:id/view', authMiddleWare, recordStoryView);
router.get('/:id/viewers', authMiddleWare, getStoryViewers);
router.put('/:id/like', authMiddleWare, toggleStoryLike);
router.delete('/:id', authMiddleWare, deleteStory);

export default router;
