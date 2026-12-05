import express from "express";
import adminMiddleWare from "../Middleware/adminMiddleWare.js";
import {
    adminLogin,
    banUser,
    getAdminLogs,
    getAdminOverview,
    getAdminUserDetails,
    getAdminUsers,
    unbanUser,
    updateUserRole
} from "../Controllers/AdminController.js";

const router = express.Router();

// Public static admin authentication endpoint
router.post("/login", adminLogin);

// Every protected admin route requires verified administrator authorization
router.use(adminMiddleWare);

router.get("/overview", getAdminOverview);
router.get("/users", getAdminUsers);
router.get("/users/:id", getAdminUserDetails);
router.put("/users/:id/role", updateUserRole);
router.put("/users/:id/ban", banUser);
router.put("/users/:id/unban", unbanUser);
router.get("/logs", getAdminLogs);

export default router;
