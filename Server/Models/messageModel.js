import mongoose from "mongoose";

export const MAX_MESSAGE_LENGTH = 5000;
export const MESSAGE_TYPES = ['text', 'image'];

const mediaAttachmentSchema = new mongoose.Schema(
    {
        filename: {
            type: String,
            required: true,
            trim: true
        },
        mimeType: {
            type: String,
            default: ''
        },
        size: {
            type: Number,
            default: 0
        },
        url: {
            type: String,
            default: ''
        }
    },
    { _id: false }
);

const messageSchema = mongoose.Schema(
    {
        conversationId: {
            type: String,
            required: true,
            trim: true
        },
        senderId: {
            type: String,
            required: true,
            trim: true
        },
        content: {
            type: String,
            trim: true,
            default: '',
            maxlength: [MAX_MESSAGE_LENGTH, `Message cannot exceed ${MAX_MESSAGE_LENGTH} characters`],
            validate: {
                validator(val) {
                    if (this.isDeleted || this.messageType === 'image') {
                        return true;
                    }
                    return typeof val === 'string' && val.trim().length >= 1;
                },
                message: "Message cannot be empty"
            }
        },
        messageType: {
            type: String,
            enum: MESSAGE_TYPES,
            default: 'text'
        },
        media: {
            type: mediaAttachmentSchema,
            default: null
        },
        isDeleted: {
            type: Boolean,
            default: false
        },
        deletedAt: {
            type: Date,
            default: null
        },
        deliveredAt: {
            type: Date,
            default: null
        },
        readAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true
    }
);

// Compound index for cursor-paginated message history retrieval
messageSchema.index({ conversationId: 1, createdAt: -1, _id: -1 });
messageSchema.index({ senderId: 1, createdAt: -1 });
messageSchema.index({ conversationId: 1, senderId: 1, deliveredAt: 1 });
messageSchema.index({ conversationId: 1, senderId: 1, readAt: 1 });
messageSchema.index({ 'media.filename': 1 });

const MessageModel = mongoose.model("Messages", messageSchema);

export default MessageModel;
