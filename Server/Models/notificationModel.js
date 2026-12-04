import mongoose from "mongoose";

export const NOTIFICATION_TYPES = [
    'like',
    'comment',
    'reply',
    'follow',
    'follow_request',
    'follow_request_accepted',
    'message',
    'story_like'
];
export const MAX_NOTIFICATION_MESSAGE_LENGTH = 300;

const notificationSchema = mongoose.Schema(
    {
        recipientId: {
            type: String,
            required: true,
            trim: true
        },
        senderId: {
            type: String,
            required: true,
            trim: true
        },
        type: {
            type: String,
            enum: NOTIFICATION_TYPES,
            required: true
        },
        postId: {
            type: String,
            default: null
        },
        commentId: {
            type: String,
            default: null
        },
        conversationId: {
            type: String,
            default: null
        },
        messageId: {
            type: String,
            default: null
        },
        storyId: {
            type: String,
            default: null
        },
        message: {
            type: String,
            trim: true,
            maxlength: [MAX_NOTIFICATION_MESSAGE_LENGTH, `Notification message cannot exceed ${MAX_NOTIFICATION_MESSAGE_LENGTH} characters`],
            default: ""
        },
        isRead: {
            type: Boolean,
            default: false
        }
    },
    {
        timestamps: true
    }
);

// Indexes for recipient feed pagination, fast unread badge counts, and event deduplication/cleanup
notificationSchema.index({ recipientId: 1, createdAt: -1, _id: -1 });
notificationSchema.index({ recipientId: 1, isRead: 1 });
notificationSchema.index({ recipientId: 1, senderId: 1, type: 1, postId: 1 });
notificationSchema.index({ postId: 1 });
notificationSchema.index({ commentId: 1 });
notificationSchema.index({ conversationId: 1 });
notificationSchema.index({ recipientId: 1, senderId: 1, type: 1, messageId: 1 });
notificationSchema.index({ recipientId: 1, senderId: 1, type: 1, storyId: 1 });
notificationSchema.index({ storyId: 1 });

const NotificationModel = mongoose.model("Notifications", notificationSchema);

export default NotificationModel;
