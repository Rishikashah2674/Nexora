import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import UserModel from '../Models/userModel.js';
import { registerUser, loginUser } from '../Controllers/AuthController.js';
import {
    normalizeOriginUrl,
    getAllowedCorsOrigins,
    isOriginAllowed
} from '../Services/socketService.js';
import { checkUsername } from '../Controllers/UserController.js';

process.env.JWT_KEY = process.env.JWT_KEY || 'MERN_SECRET_KEY_2026';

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

test('CORS origin helper merges CLIENT_URL and CORS_ORIGIN and normalizes trailing slashes', () => {
    const prevClient = process.env.CLIENT_URL;
    const prevCors = process.env.CORS_ORIGIN;

    try {
        process.env.CLIENT_URL = 'https://nexora-frontend.vercel.app/';
        process.env.CORS_ORIGIN = 'https://nexora-preview.vercel.app/, http://localhost:3000/';

        const origins = getAllowedCorsOrigins();
        assert.deepEqual(origins, [
            'https://nexora-frontend.vercel.app',
            'https://nexora-preview.vercel.app',
            'http://localhost:3000'
        ]);
        assert.equal(normalizeOriginUrl('https://nexora-frontend.vercel.app///'), 'https://nexora-frontend.vercel.app');
        assert.equal(isOriginAllowed('https://nexora-frontend.vercel.app'), true);
        assert.equal(isOriginAllowed('https://nexora-preview.vercel.app'), true);
        assert.equal(isOriginAllowed('https://evil.example.com'), false);
        assert.equal(isOriginAllowed(''), true);
    } finally {
        if (prevClient === undefined) delete process.env.CLIENT_URL;
        else process.env.CLIENT_URL = prevClient;
        if (prevCors === undefined) delete process.env.CORS_ORIGIN;
        else process.env.CORS_ORIGIN = prevCors;
    }
});

test('checkUsername, registerUser, and loginUser return 503 promptly when MongoDB is disconnected', async () => {
    const prevStateDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
    Object.defineProperty(mongoose.connection, 'readyState', {
        configurable: true,
        get: () => 0
    });

    try {
        const resCheck = createMockRes();
        await checkUsername({ params: { username: 'mahi' }, query: {} }, resCheck);
        assert.equal(resCheck.statusCode, 503);
        assert.equal(resCheck.body.reason, 'service_unavailable');

        const resReg = createMockRes();
        await registerUser({
            body: {
                firstname: 'Mahi',
                lastname: 'Kansara',
                username: 'mahi',
                email: 'mahi@example.com',
                password: 'Password1!'
            }
        }, resReg);
        assert.equal(resReg.statusCode, 503);
        assert.match(resReg.body.message, /database connection is temporarily unavailable/i);

        const resLogin = createMockRes();
        await loginUser({
            body: { email: 'mahi@example.com', password: 'Password1!' }
        }, resLogin);
        assert.equal(resLogin.statusCode, 503);
    } finally {
        if (prevStateDesc) {
            Object.defineProperty(mongoose.connection, 'readyState', prevStateDesc);
        } else {
            delete mongoose.connection.readyState;
        }
    }
});

test('registerUser handles duplicate email, whitespace names, and concurrent E11000 duplicate errors safely', async () => {
    const originalFindOne = UserModel.findOne;
    const originalSave = UserModel.prototype.save;

    try {
        // Whitespace-only firstname rejected
        UserModel.findOne = async () => null;
        const badNameRes = createMockRes();
        await registerUser({
            body: {
                firstname: '   ',
                lastname: 'Kansara',
                username: 'mahi_k',
                email: 'mahi@example.com',
                password: 'Password1!'
            }
        }, badNameRes);
        assert.equal(badNameRes.statusCode, 400);

        // Duplicate email rejected cleanly
        UserModel.findOne = async (q) => (q.email ? { _id: '1', email: q.email } : null);
        const dupEmailRes = createMockRes();
        await registerUser({
            body: {
                firstname: 'Mahi',
                lastname: 'Kansara',
                username: 'mahi_k',
                email: 'mahi@example.com',
                password: 'Password1!'
            }
        }, dupEmailRes);
        assert.equal(dupEmailRes.statusCode, 400);
        assert.match(dupEmailRes.body.message, /email already exists/i);

        // Concurrent duplicate-key race (E11000) returns 400 instead of 500
        UserModel.findOne = async () => null;
        UserModel.prototype.save = async function () {
            const err = new Error('E11000 duplicate key');
            err.code = 11000;
            err.keyPattern = { username: 1 };
            throw err;
        };
        const raceRes = createMockRes();
        await registerUser({
            body: {
                firstname: 'Mahi',
                lastname: 'Kansara',
                username: 'mahi_k',
                email: 'mahi@example.com',
                password: 'Password1!'
            }
        }, raceRes);
        assert.equal(raceRes.statusCode, 400);
        assert.match(raceRes.body.message, /username is already taken/i);
    } finally {
        UserModel.findOne = originalFindOne;
        UserModel.prototype.save = originalSave;
    }
});

test('loginUser supports @username normalization and returns uniform 401 without account enumeration', async () => {
    const originalFindOne = UserModel.findOne;
    const hashed = await bcrypt.hash('MahiPass1!', 10);

    try {
        // Nonexistent account -> uniform 401
        UserModel.findOne = async () => null;
        const missingRes = createMockRes();
        await loginUser({ body: { email: 'unknown@example.com', password: 'MahiPass1!' } }, missingRes);
        assert.equal(missingRes.statusCode, 401);

        // Wrong password -> identical status and message
        UserModel.findOne = async () => ({
            _id: 'u1',
            email: 'mahi@example.com',
            username: 'mahi_k',
            password: hashed,
            isAdmin: false,
            _doc: { _id: 'u1', email: 'mahi@example.com', username: 'mahi_k', password: hashed }
        });
        const wrongPassRes = createMockRes();
        await loginUser({ body: { email: 'mahi@example.com', password: 'WrongPassword1!' } }, wrongPassRes);
        assert.equal(wrongPassRes.statusCode, 401);
        assert.equal(wrongPassRes.body.message, missingRes.body.message);

        // Login with leading @username succeeds
        let capturedQuery = null;
        UserModel.findOne = async (q) => {
            capturedQuery = q;
            return {
                _id: 'u1',
                email: 'mahi@example.com',
                username: 'mahi_k',
                password: hashed,
                isAdmin: false,
                _doc: { _id: 'u1', email: 'mahi@example.com', username: 'mahi_k', password: hashed }
            };
        };
        const atUserRes = createMockRes();
        await loginUser({ body: { email: '  @Mahi_K ', password: 'MahiPass1!' } }, atUserRes);
        assert.equal(atUserRes.statusCode, 200);
        assert.ok(atUserRes.body.token);
        assert.ok(capturedQuery.$or.some((clause) => clause.username === 'mahi_k'));

        // Empty identifier/password rejected with 400
        const emptyRes = createMockRes();
        await loginUser({ body: { email: '   ', password: '' } }, emptyRes);
        assert.equal(emptyRes.statusCode, 400);
    } finally {
        UserModel.findOne = originalFindOne;
    }
});
