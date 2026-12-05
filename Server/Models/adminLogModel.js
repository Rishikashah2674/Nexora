import mongoose from "mongoose";

const AdminLogSchema = mongoose.Schema(
    {
        adminId: {
            type: String,
            required: true
        },
        adminUsername: {
            type: String,
            default: ""
        },
        targetUserId: {
            type: String,
            required: true
        },
        targetUsername: {
            type: String,
            default: ""
        },
        action: {
            type: String,
            required: true,
            enum: [
                "PROMOTE_ADMIN",
                "DEMOTE_ADMIN",
                "BAN_USER",
                "UNBAN_USER",
                "DEACTIVATE_USER",
                "REACTIVATE_USER",
                "REMOVE_POST",
                "ADMIN_LOGIN"
            ]
        },
        reason: {
            type: String,
            default: null
        },
        metadata: {
            type: mongoose.Schema.Types.Mixed,
            default: {}
        }
    },
    { timestamps: true }
);

AdminLogSchema.index({ createdAt: -1 });
AdminLogSchema.index({ targetUserId: 1, createdAt: -1 });

const AdminLogModel = mongoose.model("AdminLogs", AdminLogSchema);

export default AdminLogModel;
