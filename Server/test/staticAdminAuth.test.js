import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { adminLogin } from '../Controllers/AdminController.js';
import adminMiddleWare from '../Middleware/adminMiddleWare.js';
import UserModel from '../Models/userModel.js';

const createMockRes = () => {
    const res = {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
    return res;
};

test('Static Admin Login: authenticates configured admin, rejects wrong password, and enforces adminMiddleWare', async () => {
    const prevEmail = process.env.ADMIN_EMAIL;
    const prevHash = process.env.ADMIN_PASSWORD_HASH;
    const prevSecret = process.env.ADMIN_JWT_SECRET;
    const prevJwtKey = process.env.JWT_KEY;

    const adminEmail = 'admin.portal@nexora.com';
    const adminPass = 'AdminPortal#2026!';
    const adminHash = await bcrypt.hash(adminPass, 10);

    process.env.ADMIN_EMAIL = adminEmail;
    process.env.ADMIN_PASSWORD_HASH = adminHash;
    process.env.ADMIN_JWT_SECRET = 'TEST_STATIC_ADMIN_SECRET_2026';
    process.env.JWT_KEY = 'TEST_USER_JWT_KEY_2026';

    const originalFindById = UserModel.findById;

    try {
        // 1. Wrong password -> 401
        const badRes = createMockRes();
        await adminLogin({ body: { email: adminEmail, password: 'WrongPassword!' } }, badRes);
        assert.equal(badRes.statusCode, 401);
        assert.match(badRes.body.message, /invalid admin email or password/i);

        // 2. Correct credentials -> 200 + JWT
        const okRes = createMockRes();
        await adminLogin({ body: { email: '  ADMIN.PORTAL@nexora.com ', password: adminPass } }, okRes);
        assert.equal(okRes.statusCode, 200);
        assert.ok(okRes.body.token);
        assert.equal(okRes.body.admin.isAdmin, true);
        assert.equal(okRes.body.admin.isStaticAdmin, true);

        // 3. Static admin JWT passes adminMiddleWare
        let nextCalled = false;
        const adminReq = { headers: { authorization: `Bearer ${okRes.body.token}` }, body: {} };
        const adminMwRes = createMockRes();
        await adminMiddleWare(adminReq, adminMwRes, () => {
            nextCalled = true;
        });
        assert.equal(nextCalled, true);
        assert.equal(adminReq.userId, 'static-admin');
        assert.equal(adminReq.adminUser.isAdmin, true);

        // 4. Normal user JWT (isAdmin: false) is still denied (403)
        UserModel.findById = async () => ({
            _id: 'normal_u1',
            isAdmin: false,
            isDeactivated: false,
            isBanned: false,
            tokenVersion: 0
        });
        const normalToken = jwt.sign({ id: 'normal_u1', tokenVersion: 0 }, process.env.JWT_KEY);
        let normalNext = false;
        const normalRes = createMockRes();
        await adminMiddleWare(
            { headers: { authorization: `Bearer ${normalToken}` }, body: {} },
            normalRes,
            () => {
                normalNext = true;
            }
        );
        assert.equal(normalNext, false);
        assert.equal(normalRes.statusCode, 403);

        // 5. Unauthenticated request is denied (401)
        const unauthRes = createMockRes();
        await adminMiddleWare({ headers: {}, body: {} }, unauthRes, () => {});
        assert.equal(unauthRes.statusCode, 401);
    } finally {
        UserModel.findById = originalFindById;
        if (prevEmail === undefined) delete process.env.ADMIN_EMAIL;
        else process.env.ADMIN_EMAIL = prevEmail;
        if (prevHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
        else process.env.ADMIN_PASSWORD_HASH = prevHash;
        if (prevSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
        else process.env.ADMIN_JWT_SECRET = prevSecret;
        if (prevJwtKey === undefined) delete process.env.JWT_KEY;
        else process.env.JWT_KEY = prevJwtKey;
    }
});
