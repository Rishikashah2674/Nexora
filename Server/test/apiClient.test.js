import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import axios from '../../client/node_modules/axios/index.js';
import { getAuthToken } from '../../client/src/api/ApiClient.js';

import * as AuthRequest from '../../client/src/api/AuthRequest.js';
import * as UserRequest from '../../client/src/api/UserRequest.js';
import * as PostRequest from '../../client/src/api/PostRequest.js';
import * as UploadRequest from '../../client/src/api/UploadRequest.js';
import API from '../../client/src/api/ApiClient.js';

// Setup Mock localStorage and window
class MockLocalStorage {
    constructor() {
        this.store = {};
    }
    getItem(key) {
        return this.store[key] || null;
    }
    setItem(key, value) {
        this.store[key] = String(value);
    }
    removeItem(key) {
        delete this.store[key];
    }
    clear() {
        this.store = {};
    }
}

globalThis.localStorage = new MockLocalStorage();
globalThis.window = {
    location: {
        pathname: '/home',
        href: 'http://localhost:3000/home'
    }
};

describe('Client ApiClient & API Layer Verification (Step 2)', () => {

    beforeEach(() => {
        globalThis.localStorage.clear();
        globalThis.window.location.pathname = '/home';
        globalThis.window.location.href = 'http://localhost:3000/home';
    });

    describe('Token Extraction & Management (getAuthToken)', () => {
        test('Returns null when no token is in storage', () => {
            assert.equal(getAuthToken(), null);
        });

        test('Extracts token from localStorage.profile correctly', () => {
            const mockToken = 'mock_jwt_token_from_profile_12345';
            globalThis.localStorage.setItem('profile', JSON.stringify({
                user: { _id: 'user1', email: 'u1@test.com' },
                token: mockToken
            }));
            assert.equal(getAuthToken(), mockToken);
        });

        test('Extracts token from localStorage.store (Redux persisted state) as fallback', () => {
            const mockToken = 'mock_jwt_token_from_redux_store_67890';
            globalThis.localStorage.setItem('store', JSON.stringify({
                authReducer: {
                    authData: {
                        user: { _id: 'user2', email: 'u2@test.com' },
                        token: mockToken
                    }
                }
            }));
            assert.equal(getAuthToken(), mockToken);
        });

        test('Handles malformed JSON in localStorage gracefully without throwing', () => {
            globalThis.localStorage.setItem('profile', 'invalid-json{{');
            assert.equal(getAuthToken(), null);
        });
    });

    describe('Request Interceptor: JWT Header Attachment', () => {
        test('Attaches Authorization: Bearer <token> when token is in storage', async () => {
            const mockToken = 'valid_bearer_token_xyz';
            globalThis.localStorage.setItem('profile', JSON.stringify({ token: mockToken }));

            const interceptor = API.interceptors.request.handlers[0];
            const config = { headers: {} };
            const modifiedConfig = await interceptor.fulfilled(config);

            assert.equal(modifiedConfig.headers.Authorization, `Bearer ${mockToken}`);
        });

        test('Does NOT attach Authorization header when user is unauthenticated', async () => {
            const interceptor = API.interceptors.request.handlers[0];
            const config = { headers: {} };
            const modifiedConfig = await interceptor.fulfilled(config);

            assert.equal(modifiedConfig.headers.Authorization, undefined);
        });

        test('Preserves FormData headers without overriding multipart boundary', async () => {
            const mockToken = 'token_for_upload';
            globalThis.localStorage.setItem('profile', JSON.stringify({ token: mockToken }));

            const interceptor = API.interceptors.request.handlers[0];
            const config = {
                headers: {},
                data: { append: () => {} } // simulates FormData
            };
            const modifiedConfig = await interceptor.fulfilled(config);

            assert.equal(modifiedConfig.headers.Authorization, `Bearer ${mockToken}`);
            // Verify Content-Type was NOT forcibly overwritten with application/json
            assert.notEqual(modifiedConfig.headers['Content-Type'], 'application/json');
        });
    });

    describe('Response Interceptor: 401 Session Expiration & Loop Prevention', () => {
        test('Clears storage and redirects to /auth when protected route returns 401', async () => {
            globalThis.localStorage.setItem('profile', JSON.stringify({ token: 'expired_token' }));
            globalThis.localStorage.setItem('store', JSON.stringify({ state: 'sample' }));
            globalThis.window.location.pathname = '/home';

            const responseInterceptor = API.interceptors.response.handlers[0];
            const error = {
                config: { url: '/post/123/timeline' },
                response: { status: 401 }
            };

            await assert.rejects(async () => {
                await responseInterceptor.rejected(error);
            });

            // Storage should be cleared
            assert.equal(globalThis.localStorage.getItem('profile'), null);
            assert.equal(globalThis.localStorage.getItem('store'), null);
            // Redirection to /auth should have been triggered
            assert.equal(globalThis.window.location.href, '/auth');
        });

        test('Does NOT redirect or clear storage when 401 occurs on /auth/login (bad credentials)', async () => {
            globalThis.localStorage.setItem('keep_item', 'value');
            globalThis.window.location.pathname = '/auth';
            globalThis.window.location.href = 'http://localhost:3000/auth';

            const responseInterceptor = API.interceptors.response.handlers[0];
            const error = {
                config: { url: '/auth/login' },
                response: { status: 401 }
            };

            await assert.rejects(async () => {
                await responseInterceptor.rejected(error);
            });

            // Storage should NOT be wiped
            assert.equal(globalThis.localStorage.getItem('keep_item'), 'value');
            // href should not have been mutated to an infinite loop
            assert.equal(globalThis.window.location.href, 'http://localhost:3000/auth');
        });

        test('Does NOT create infinite redirect loop if user is already on /auth', async () => {
            globalThis.window.location.pathname = '/auth';
            globalThis.window.location.href = 'http://localhost:3000/auth';

            const responseInterceptor = API.interceptors.response.handlers[0];
            const error = {
                config: { url: '/user/some_check' },
                response: { status: 401 }
            };

            await assert.rejects(async () => {
                await responseInterceptor.rejected(error);
            });

            // href remains untouched, preventing browser redirect loop
            assert.equal(globalThis.window.location.href, 'http://localhost:3000/auth');
        });
    });

    describe('API Modules Contract & Function Signature Preservation', () => {
        test('AuthRequest preserves logIn and signUp signatures', () => {
            assert.equal(typeof AuthRequest.logIn, 'function');
            assert.equal(typeof AuthRequest.signUp, 'function');
        });

        test('UserRequest preserves all 5 user method signatures', () => {
            assert.equal(typeof UserRequest.getUser, 'function');
            assert.equal(typeof UserRequest.updateUser, 'function');
            assert.equal(typeof UserRequest.getAllUser, 'function');
            assert.equal(typeof UserRequest.followUser, 'function');
            assert.equal(typeof UserRequest.unFollowUser, 'function');
        });

        test('PostRequest preserves getTimelinePosts and likePost signatures', () => {
            assert.equal(typeof PostRequest.getTimelinePosts, 'function');
            assert.equal(typeof PostRequest.likePost, 'function');
        });

        test('UploadRequest preserves uploadImage and uploadPost signatures', () => {
            assert.equal(typeof UploadRequest.uploadImage, 'function');
            assert.equal(typeof UploadRequest.uploadPost, 'function');
        });
    });
});
