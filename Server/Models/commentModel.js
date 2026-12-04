import mongoose from "mongoose";

export const MAX_COMMENT_LENGTH = 1000;

const commentSchema = mongoose.Schema(
    {
        postId: {
            type: String,
            required: true,
            trim: true
        },
        userId: {
            type: String,
            required: true,
            trim: true
        },
        content: {
            type: String,
            required: true,
            trim: true,
            minlength: [1, "Comment cannot be empty"],
            maxlength: [MAX_COMMENT_LENGTH, `Comment cannot exceed ${MAX_COMMENT_LENGTH} characters`]
        },
        parentCommentId: {
            type: String,
            default: null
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
        timestamps: true
    }
);

// Indexes for paginated top-level comments per post, chronological replies per parent, and post-delete cleanup
commentSchema.index({ postId: 1, parentCommentId: 1, createdAt: -1 });
commentSchema.index({ parentCommentId: 1, createdAt: 1 });
commentSchema.index({ postId: 1 });
commentSchema.index({ userId: 1, createdAt: -1 });

const CommentModel = mongoose.model("Comments", commentSchema);

export default CommentModel;
