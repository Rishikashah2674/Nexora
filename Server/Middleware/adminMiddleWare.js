import authMiddleWare from "./authMiddleWare.js";
import UserModel from "../Models/userModel.js";

/**
 * Dedicated Admin Authorization Middleware (Module 1.4 Part A)
 * 1. Verifies JWT signature, expiration, tokenVersion, and active status via authMiddleWare.
 * 2. Queries MongoDB directly for the user's current isAdmin flag (never trusts client/JWT claims alone).
 * 3. Rejects non-admins, deactivated accounts, or banned accounts with 403 Forbidden.
 */
const adminMiddleWare = async (req, res, next) => {
    await authMiddleWare(req, res, async () => {
        try {
            const requesterId = req.userId;
            if (!requesterId) {
                return res.status(401).json({ message: "Authentication required" });
            }

            const dbUser = await UserModel.findById(requesterId);
            if (!dbUser) {
                return res.status(401).json({ message: "Access Denied: Account not found" });
            }

            if (dbUser.isDeactivated || dbUser.isBanned) {
                return res.status(403).json({ message: "Access Denied: Account is inactive or banned" });
            }

            if (dbUser.isAdmin !== true) {
                return res.status(403).json({ message: "Access Denied: Administrator privileges required" });
            }

            req.adminUser = dbUser;
            return next();
        } catch (error) {
            return res.status(500).json({ message: error.message });
        }
    });
};

export default adminMiddleWare;
