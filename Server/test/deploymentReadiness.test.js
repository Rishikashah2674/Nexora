import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
    normalizeOriginUrl,
    getAllowedCorsOrigins,
    isOriginAllowed
} from '../Services/socketService.js';
import { checkUsername } from '../Controllers/UserController.js';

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

test('checkUsername returns 503 promptly instead of hanging when MongoDB is disconnected', async () => {
    const prevStateDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
    Object.defineProperty(mongoose.connection, 'readyState', {
        configurable: true,
        get: () => 0
    });

    try {
        const req = { params: { username: 'mahi' }, query: {} };
        const res = createMockRes();
        await checkUsername(req, res);

        assert.equal(res.statusCode, 503);
        assert.equal(res.body.available, false);
        assert.equal(res.body.reason, 'service_unavailable');
    } finally {
        if (prevStateDesc) {
            Object.defineProperty(mongoose.connection, 'readyState', prevStateDesc);
        } else {
            delete mongoose.connection.readyState;
        }
    }
});
