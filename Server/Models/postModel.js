import mongoose from "mongoose";

export const MAX_POST_DESC_LENGTH = 2200;
export const MAX_POST_IMAGES = 10;
export const MAX_POST_VIDEOS = 1;
export const MEDIA_TYPES = ['image', 'video'];

const mediaItemSchema = new mongoose.Schema(
    {
        type: {
            type: String,
            enum: MEDIA_TYPES,
            required: true
        },
        filename: {
            type: String,
            required: true,
            trim: true
        },
        mimeType: {
            type: String,
            trim: true,
            default: ""
        },
        size: {
            type: Number,
            min: 0,
            default: 0
        },
        order: {
            type: Number,
            min: 0,
            default: 0
        }
    },
    { _id: false }
);

const postSchema = mongoose.Schema(
    {
        userId: {
            type: String,
            required: true
        },
        desc: {
            type: String,
            trim: true,
            maxlength: [MAX_POST_DESC_LENGTH, `Post description cannot exceed ${MAX_POST_DESC_LENGTH} characters`],
            default: ""
        },
        likes: {
            type: [String],
            default: []
        },
        commentsCount: {
            type: Number,
            default: 0,
            min: 0
        },
        // Legacy single-image field retained for backward compatibility without silent data migration
        image: {
            type: String,
            trim: true,
            default: ""
        },
        // Module 2.4 normalized multi-image & video media array
        media: {
            type: [mediaItemSchema],
            default: []
        },
        isEdited: {
            type: Boolean,
            default: false
        },
        editedAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true,
    }
);

// Indexes for user-specific profile timelines, chronological sorting, and media reference lookups
postSchema.index({ userId: 1, createdAt: -1 });
postSchema.index({ createdAt: -1 });
postSchema.index({ image: 1 });
postSchema.index({ 'media.filename': 1 });

/**
 * Pure read-time normalizer combining Module 2.4 `media` array with legacy `image` field.
 * Does not mutate database records or duplicate data in persistence.
 */
export const normalizePostMedia = (post) => {
    if (!post) return [];

    if (Array.isArray(post.media) && post.media.length > 0) {
        return post.media
            .filter((item) => item && typeof item.filename === 'string' && item.filename.trim())
            .map((item, idx) => ({
                type: item.type === 'video' ? 'video' : 'image',
                filename: item.filename.trim(),
                mimeType: typeof item.mimeType === 'string' ? item.mimeType : '',
                size: typeof item.size === 'number' ? item.size : 0,
                order: typeof item.order === 'number' ? item.order : idx
            }))
            .sort((a, b) => a.order - b.order);
    }

    if (typeof post.image === 'string' && post.image.trim()) {
        return [
            {
                type: 'image',
                filename: post.image.trim(),
                mimeType: '',
                size: 0,
                order: 0
            }
        ];
    }

    return [];
};

const postModel = mongoose.model("Posts", postSchema);

export default postModel;
