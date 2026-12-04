import mongoose from "mongoose";

export const STORY_MEDIA_TYPES = ['image', 'video'];
export const STORY_AUDIENCES = ['public', 'followers'];
export const STORY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_STORY_CAPTION_LENGTH = 220;

const storyViewerSchema = mongoose.Schema(
    {
        userId: {
            type: String,
            required: true,
            trim: true
        },
        viewedAt: {
            type: Date,
            default: Date.now
        }
    },
    { _id: false }
);

const storySchema = mongoose.Schema(
    {
        userId: {
            type: String,
            required: true,
            trim: true
        },
        mediaType: {
            type: String,
            enum: STORY_MEDIA_TYPES,
            required: true
        },
        filename: {
            type: String,
            required: true,
            trim: true
        },
        mimeType: {
            type: String,
            default: ""
        },
        size: {
            type: Number,
            default: 0
        },
        caption: {
            type: String,
            trim: true,
            maxlength: [MAX_STORY_CAPTION_LENGTH, `Story caption cannot exceed ${MAX_STORY_CAPTION_LENGTH} characters`],
            default: ""
        },
        audience: {
            type: String,
            enum: STORY_AUDIENCES,
            default: 'public'
        },
        expiresAt: {
            type: Date,
            required: true,
            default: () => new Date(Date.now() + STORY_TTL_MS)
        },
        likes: {
            type: [String],
            default: []
        },
        viewers: {
            type: [storyViewerSchema],
            default: []
        }
    },
    {
        timestamps: true
    }
);

storySchema.index({ userId: 1, expiresAt: 1, createdAt: 1 });
storySchema.index({ expiresAt: 1 });

const StoryModel = mongoose.model("Stories", storySchema);

export default StoryModel;
