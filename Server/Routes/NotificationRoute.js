import express from 'express';
import authMiddleWare from '../Middleware/authMiddleWare.js';
import {
    getNotifications,
    getUnreadCount,
    markNotificationRead,
    markAllNotificationsRead,
    deleteNotification,
    clearAllNotifications
} from '../Controllers/NotificationController.js';

const router = express.Router();

// All notification routes require verified authentication (always scoped to req.userId)
// Specific routes MUST precede parameterized :id routes
router.get('/unread-count', authMiddleWare, getUnreadCount);
router.put('/read-all', authMiddleWare, markAllNotificationsRead);

router.get('/', authMiddleWare, getNotifications);
router.delete('/', authMiddleWare, clearAllNotifications);

router.put('/:id/read', authMiddleWare, markNotificationRead);
router.delete('/:id', authMiddleWare, deleteNotification);

export default router;
