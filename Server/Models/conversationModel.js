import mongoose from "mongoose";

export const buildParticipantsKey = (userIdA, userIdB) => {
    const a = userIdA ? userIdA.toString().trim() : '';
    const b = userIdB ? userIdB.toString().trim() : '';
    return [a, b].sort().join('__');
};

const lastMessageSchema = new mongoose.Schema(
    {
        text: {
            type: String,
            trim: true,
            default: ""
        },
        senderId: {
            type: String,
            default: null
        },
        createdAt: {
            type: Date,
            default: null
        },
        messageType: {
            type: String,
            enum: ['text', 'image'],
            default: 'text'
        },
        isDeleted: {
            type: Boolean,
            default: false
        }
    },
    { _id: false }
);

const conversationSchema = mongoose.Schema(
    {
        participants: {
            type: [String],
            required: true,
            validate: {
                validator(arr) {
                    return Array.isArray(arr) && arr.length === 2 && arr[0] && arr[1] && arr[0] !== arr[1];
                },
                message: "A conversation must have exactly two distinct participants"
            }
        },
        // Canonical sorted "idA__idB" key enforces atomic uniqueness between any pair of users
        participantsKey: {
            type: String,
            required: true,
            unique: true,
            trim: true
        },
        lastMessage: {
            type: lastMessageSchema,
            default: () => ({
                text: "",
                senderId: null,
                createdAt: null,
                messageType: 'text'
            })
        },
        lastMessageAt: {
            type: Date,
            default: Date.now
        }
    },
    {
        timestamps: true
    }
);

conversationSchema.index({ participants: 1, lastMessageAt: -1 });
conversationSchema.index({ lastMessageAt: -1 });

const ConversationModel = mongoose.model("Conversations", conversationSchema);

export default ConversationModel;
