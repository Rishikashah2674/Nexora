import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import UserModel, { validateUsername, RESERVED_USERNAMES } from '../Models/userModel.js';
import { registerUser, loginUser } from '../Controllers/AuthController.js';
import { checkUsername } from '../Controllers/UserController.js';

function createMockRes() {
    const res = {
        statusCode: 200,
        data: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.data = payload;
            return this;
        }
    };
    return res;
}

describe('Module 1.1: Username Architecture & Authentication Hardening', () => {

    describe('Username Validator & Reserved List (validateUsername)', () => {
        test('Accepts valid 3-20 character alphanumeric and underscore usernames', () => {
            const v1 = validateUsername('alex_dev');
            assert.equal(v1.valid, true);
            assert.equal(v1.username, 'alex_dev');

            const v2 = validateUsername('user123_test');
            assert.equal(v2.valid, true);
            assert.equal(v2.username, 'user123_test');

            const v3 = validateUsername('ABC_99');
            assert.equal(v3.valid, true);
            assert.equal(v3.username, 'abc_99'); // normalized lowercase
        });

        test('Rejects usernames shorter than 3 characters', () => {
            const res = validateUsername('al');
            assert.equal(res.valid, false);
            assert.match(res.message, /between 3 and 20 characters/i);
        });

        test('Rejects usernames longer than 20 characters', () => {
            const res = validateUsername('this_username_is_way_too_long_for_nexora');
            assert.equal(res.valid, false);
            assert.match(res.message, /between 3 and 20 characters/i);
        });

        test('Rejects invalid characters (spaces, hyphens, special chars)', () => {
            const r1 = validateUsername('alex-dev');
            assert.equal(r1.valid, false);
            assert.match(r1.message, /only contain letters, numbers, and underscores/i);

            const r2 = validateUsername('alex dev');
            assert.equal(r2.valid, false);

            const r3 = validateUsername('alex@dev!');
            assert.equal(r3.valid, false);
        });

        test('Rejects reserved system usernames (admin, nexora, root, settings, api, auth, null)', () => {
            const reserved = ['admin', 'ADMIN', 'nexora', 'ROOT', 'settings', 'api', 'auth', 'null'];
            for (const name of reserved) {
                const res = validateUsername(name);
                assert.equal(res.valid, false);
                assert.match(res.message, /reserved by Nexora/i);
            }
        });
    });

    describe('Username Availability Endpoint (checkUsername)', () => {
        test('Returns available: true for an untaken valid username', async () => {
            const req = { params: { username: 'cool_creator_2026' } };
            const res = createMockRes();

            const originalFindOne = UserModel.findOne;
            UserModel.findOne = async () => null; // Not found

            try {
                await checkUsername(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(res.data.available, true);
                assert.equal(res.data.username, 'cool_creator_2026');
            } finally {
                UserModel.findOne = originalFindOne;
            }
        });

        test('Returns available: false with reason "taken" if username already exists in DB', async () => {
            const req = { params: { username: 'already_taken' } };
            const res = createMockRes();

            const originalFindOne = UserModel.findOne;
            UserModel.findOne = async () => ({ _id: '123', username: 'already_taken' });

            try {
                await checkUsername(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(res.data.available, false);
                assert.equal(res.data.reason, 'taken');
                assert.match(res.data.message, /already taken/i);
            } finally {
                UserModel.findOne = originalFindOne;
            }
        });

        test('Returns available: false with reason "reserved" for reserved usernames', async () => {
            const req = { params: { username: 'nexora' } };
            const res = createMockRes();

            await checkUsername(req, res);
            assert.equal(res.statusCode, 200);
            assert.equal(res.data.available, false);
            assert.equal(res.data.reason, 'reserved');
            assert.match(res.data.message, /reserved/i);
        });

        test('Returns available: false with reason "invalid_format" for ill-formed usernames', async () => {
            const req = { params: { username: 'ab' } };
            const res = createMockRes();

            await checkUsername(req, res);
            assert.equal(res.statusCode, 200);
            assert.equal(res.data.available, false);
            assert.equal(res.data.reason, 'invalid_format');
        });
    });

    describe('Registration with Unique Username (registerUser)', () => {
        test('Successfully registers a user with a valid unique username and returns token + sanitized user', async () => {
            const req = {
                body: {
                    firstname: 'Taylor',
                    lastname: 'Swift',
                    username: 'taylor_music',
                    email: 'taylor@nexora.com',
                    password: 'SuperSecretPassword123!'
                }
            };
            const res = createMockRes();

            let savedUserDoc = null;
            const originalFindOne = UserModel.findOne;
            const originalSave = UserModel.prototype.save;

            UserModel.findOne = async () => null; // No duplicate
            UserModel.prototype.save = async function() {
                savedUserDoc = this;
                return {
                    _id: '64a1b2c3d4e5f6a7b8c9d999',
                    ...this.toObject(),
                    _doc: {
                        _id: '64a1b2c3d4e5f6a7b8c9d999',
                        ...this.toObject()
                    }
                };
            };

            try {
                await registerUser(req, res);
                assert.equal(res.statusCode, 200);
                assert.equal(savedUserDoc.username, 'taylor_music');
                assert.equal(savedUserDoc.email, 'taylor@nexora.com');
                assert.equal(savedUserDoc.isAdmin, false);

                // Password must be hashed with bcrypt
                assert.notEqual(savedUserDoc.password, req.body.password);
                const isBcrypt = await bcrypt.compare(req.body.password, savedUserDoc.password);
                assert.equal(isBcrypt, true);

                // Response must contain JWT token and user without password
                assert.ok(res.data.token);
                assert.equal(res.data.user.username, 'taylor_music');
                assert.equal(res.data.user.password, undefined);
            } finally {
                UserModel.findOne = originalFindOne;
                UserModel.prototype.save = originalSave;
            }
        });

        test('Rejects registration if username is already taken (case-insensitive check)', async () => {
            const req = {
                body: {
                    firstname: 'Alex',
                    lastname: 'Doe',
                    username: 'ALEX_DEV', // upper case
                    email: 'alex_new@nexora.com',
                    password: 'password123'
                }
            };
            const res = createMockRes();

            const originalFindOne = UserModel.findOne;
            // Existing user has lowercase 'alex_dev'
            UserModel.findOne = async (query) => {
                if (query.username === 'alex_dev') {
                    return { _id: 'existing_id', username: 'alex_dev' };
                }
                return null;
            };

            try {
                await registerUser(req, res);
                assert.equal(res.statusCode, 400);
                assert.match(res.data.message, /username is already taken/i);
            } finally {
                UserModel.findOne = originalFindOne;
            }
        });

        test('Rejects registration if username is a reserved name', async () => {
            const req = {
                body: {
                    firstname: 'Admin',
                    lastname: 'User',
                    username: 'admin',
                    email: 'admin@nexora.com',
                    password: 'password123'
                }
            };
            const res = createMockRes();

            await registerUser(req, res);
            assert.equal(res.statusCode, 400);
            assert.match(res.data.message, /reserved by Nexora/i);
        });

        test('Rejects registration if username contains invalid characters', async () => {
            const req = {
                body: {
                    firstname: 'Alex',
                    lastname: 'Doe',
                    username: 'alex.doe!',
                    email: 'alex@nexora.com',
                    password: 'password123'
                }
            };
            const res = createMockRes();

            await registerUser(req, res);
            assert.equal(res.statusCode, 400);
            assert.match(res.data.message, /only contain letters, numbers, and underscores/i);
        });
    });

    describe('Backward-Compatible Login (loginUser)', () => {
        test('Allows existing accounts without a username to log in by email', async () => {
            const rawPassword = 'legacyPassword123';
            const salt = await bcrypt.genSalt(10);
            const hashedPassword = await bcrypt.hash(rawPassword, salt);

            // Legacy user in DB without username field
            const legacyUserDoc = {
                _id: 'legacy_user_001',
                email: 'legacy@nexora.com',
                firstname: 'Old',
                lastname: 'User',
                password: hashedPassword,
                isAdmin: false,
                _doc: {
                    _id: 'legacy_user_001',
                    email: 'legacy@nexora.com',
                    firstname: 'Old',
                    lastname: 'User',
                    password: hashedPassword,
                    isAdmin: false
                }
            };

            const req = {
                body: {
                    email: 'legacy@nexora.com',
                    password: rawPassword
                }
            };
            const res = createMockRes();

            const originalFindOne = UserModel.findOne;
            UserModel.findOne = async () => legacyUserDoc;

            try {
                await loginUser(req, res);
                assert.equal(res.statusCode, 200);
                assert.ok(res.data.token);
                assert.equal(res.data.user.email, 'legacy@nexora.com');
                assert.equal(res.data.user.password, undefined);
            } finally {
                UserModel.findOne = originalFindOne;
            }
        });

        test('Allows new accounts to log in using their username instead of email', async () => {
            const rawPassword = 'modernPassword456';
            const salt = await bcrypt.genSalt(10);
            const hashedPassword = await bcrypt.hash(rawPassword, salt);

            const modernUserDoc = {
                _id: 'modern_user_002',
                email: 'creator@nexora.com',
                username: 'modern_creator',
                firstname: 'New',
                lastname: 'Creator',
                password: hashedPassword,
                isAdmin: false,
                _doc: {
                    _id: 'modern_user_002',
                    email: 'creator@nexora.com',
                    username: 'modern_creator',
                    firstname: 'New',
                    lastname: 'Creator',
                    password: hashedPassword,
                    isAdmin: false
                }
            };

            const req = {
                body: {
                    email: 'modern_creator', // Passing username in identifier field
                    password: rawPassword
                }
            };
            const res = createMockRes();

            const originalFindOne = UserModel.findOne;
            UserModel.findOne = async (query) => {
                // Ensure $or matches username
                const matches = query.$or.some(q => q.username === 'modern_creator');
                if (matches) return modernUserDoc;
                return null;
            };

            try {
                await loginUser(req, res);
                assert.equal(res.statusCode, 200);
                assert.ok(res.data.token);
                assert.equal(res.data.user.username, 'modern_creator');
                assert.equal(res.data.user.password, undefined);
            } finally {
                UserModel.findOne = originalFindOne;
            }
        });
    });
});
