import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import jwt from 'jsonwebtoken';
import { io as createSocketClient } from '../../client/node_modules/socket.io-client/build/esm/index.js';

import ConversationModel from '../Models/conversationModel.js';
import MessageModel from '../Models/messageModel.js';
import NotificationModel from '../Models/notificationModel.js';
import UserModel from '../Models/userModel.js';
import MessageRoute from '../Routes/MessageRoute.js';
import {
    CHAT_MEDIA_DIR,
    validateImageMagicBytes,
    resolveSafeChatMediaPath
} from '../Routes/UploadRoute.js';
import {
    initSocketServer,
    resetSocketStateForTests
} from '../Services/socketService.js';

const JWT_SECRET = process.env.JWT_KEY || 'MERN_SECRET_KEY_2026';

// Minimal valid binary headers for JPEG, PNG, and WebP
const VALID_JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const VALID_PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const VALID_WEBP_BYTES = Buffer.from([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20
]);

function makeObjectId(suffix) {
    const hex = String(suffix).replace(/[^a-f0-9]/gi, 'a').slice(-24);
    return hex.padStart(24, '0');
}

function signUserToken(userId, tokenVersion = 0) {
    return jwt.sign({ id: userId, tokenVersion }, JWT_SECRET, { expiresIn: '1h' });
}

function installInMemoryBackend(users = []) {
    const conversations = [];
    const messages = [];
    const notifications = [];

    const origUserFindById = UserModel.findById;
    const origUserFind = UserModel.find;
    const origConvFindOne = ConversationModel.findOne;
    const origConvFindOneAndUpdate = ConversationModel.findOneAndUpdate;
    const origConvFind = ConversationModel.find;
    const origConvFindById = ConversationModel.findById;
    const origConvFindByIdAndUpdate = ConversationModel.findByIdAndUpdate;
    const origMsgFind = MessageModel.find;
    const origMsgFindById = MessageModel.findById;
    const origMsgFindByIdAndUpdate = MessageModel.findByIdAndUpdate;
    const origMsgUpdateMany = MessageModel.updateMany;
    const origMsgSave = MessageModel.prototype.save;
    const origNotifFindOne = NotificationModel.findOne;
    const origNotifFindOneAndUpdate = NotificationModel.findOneAndUpdate;
    const origNotifFind = NotificationModel.find;
    const origNotifCount = NotificationModel.countDocuments;
    const origNotifSave = NotificationModel.prototype.save;

    const userMap = new Map(users.map((u) => [u._id.toString(), u]));

    UserModel.findById = async (id) => userMap.get(String(id)) || null;
    UserModel.find = async (filter = {}) => {
        if (filter?._id?.$in) {
            const wanted = new Set(filter._id.$in.map(String));
            return users.filter((u) => wanted.has(u._id.toString()));
        }
        return users;
    };

    ConversationModel.findOne = async (filter = {}) =>
        conversations.find((c) => c.participantsKey === filter.participantsKey) || null;

    ConversationModel.findOneAndUpdate = async (filter = {}, update = {}) => {
        let existing = conversations.find((c) => c.participantsKey === filter.participantsKey);
        if (!existing && update?.$setOnInsert) {
            const now = new Date();
            existing = {
                _id: makeObjectId(`c530${conversations.length + 1}`),
                ...update.$setOnInsert,
                lastMessageAt: update.$setOnInsert.lastMessageAt || now,
                createdAt: now,
                updatedAt: now
            };
            conversations.push(existing);
        }
        return existing;
    };

    ConversationModel.find = (filter = {}) => {
        const pId = filter?.participants ? String(filter.participants) : null;
        const matched = pId
            ? conversations.filter((c) => (c.participants || []).map(String).includes(pId))
            : [...conversations];
        return { sort: async () => matched.slice() };
    };

    ConversationModel.findById = async (id) =>
        conversations.find((c) => c._id.toString() === String(id)) || null;

    ConversationModel.findByIdAndUpdate = async (id, update = {}) => {
        const conv = conversations.find((c) => c._id.toString() === String(id));
        if (!conv) return null;
        if (update?.$set) Object.assign(conv, update.$set);
        return conv;
    };

    MessageModel.find = (filter = {}) => {
        const matched = messages.filter((m) => {
            if (filter.conversationId && String(m.conversationId) !== String(filter.conversationId)) return false;
            if (filter['media.filename'] && m.media?.filename !== filter['media.filename']) return false;
            if (filter.senderId?.$ne && String(m.senderId) === String(filter.senderId.$ne)) return false;
            if (Object.prototype.hasOwnProperty.call(filter, 'deliveredAt') && filter.deliveredAt === null && m.deliveredAt) return false;
            if (Object.prototype.hasOwnProperty.call(filter, 'readAt') && filter.readAt === null && m.readAt) return false;
            return true;
        });
        return { sort: async () => matched.slice() };
    };

    MessageModel.findById = async (id) =>
        messages.find((m) => String(m._id) === String(id)) || null;

    MessageModel.findByIdAndUpdate = async (id, update = {}) => {
        const msg = messages.find((m) => String(m._id) === String(id));
        if (!msg) return null;
        if (update?.$set) Object.assign(msg, update.$set);
        return msg;
    };

    MessageModel.updateMany = async (filter = {}, update = {}) => {
        let modifiedCount = 0;
        const idList = filter?._id?.$in ? new Set(filter._id.$in.map(String)) : null;
        for (const m of messages) {
            if (idList && !idList.has(String(m._id))) continue;
            if (filter.conversationId && String(m.conversationId) !== String(filter.conversationId)) continue;
            if (filter.senderId?.$ne && String(m.senderId) === String(filter.senderId.$ne)) continue;
            if (update?.$set) {
                Object.assign(m, update.$set);
                modifiedCount += 1;
            }
        }
        return { modifiedCount };
    };

    MessageModel.prototype.save = async function () {
        const now = new Date(Date.now() + (messages.length + 1) * 20);
        if (!this._id) this._id = makeObjectId(`d530${messages.length + 1}`);
        this.createdAt = this.createdAt || now;
        this.updatedAt = this.updatedAt || now;
        const record = {
            _id: String(this._id),
            conversationId: String(this.conversationId),
            senderId: String(this.senderId),
            content: this.content || '',
            messageType: this.messageType || 'text',
            media: this.media || null,
            isDeleted: Boolean(this.isDeleted),
            deletedAt: this.deletedAt || null,
            deliveredAt: this.deliveredAt || null,
            readAt: this.readAt || null,
            createdAt: this.createdAt,
            updatedAt: this.updatedAt
        };
        messages.push(record);
        return record;
    };

    const matchNotif = (d, filter = {}) => {
        for (const [k, v] of Object.entries(filter)) {
            if (String(d[k] ?? '') !== String(v ?? '')) return false;
        }
        return true;
    };

    NotificationModel.findOne = async (filter = {}) =>
        notifications.find((d) => matchNotif(d, filter)) || null;

    NotificationModel.findOneAndUpdate = async (filter = {}, update = {}) => {
        let existing = notifications.find((d) => matchNotif(d, filter));
        if (!existing && update?.$setOnInsert) {
            const now = new Date();
            existing = {
                _id: makeObjectId(`e530${notifications.length + 1}`),
                ...update.$setOnInsert,
                createdAt: now,
                updatedAt: now
            };
            notifications.push(existing);
        }
        return existing;
    };

    NotificationModel.find = async (filter = {}) => notifications.filter((d) => matchNotif(d, filter));
    NotificationModel.countDocuments = async (filter = {}) => notifications.filter((d) => matchNotif(d, filter)).length;
    NotificationModel.prototype.save = async function () {
        const now = new Date();
        if (!this._id) this._id = makeObjectId(`e530${notifications.length + 1}`);
        const record = {
            _id: String(this._id),
            recipientId: String(this.recipientId),
            senderId: String(this.senderId),
            type: this.type,
            conversationId: this.conversationId || null,
            messageId: this.messageId || null,
            message: this.message,
            isRead: Boolean(this.isRead),
            createdAt: now,
            updatedAt: now
        };
        notifications.push(record);
        return record;
    };

    return {
        conversations,
        messages,
        notifications,
        restore() {
            UserModel.findById = origUserFindById;
            UserModel.find = origUserFind;
            ConversationModel.findOne = origConvFindOne;
            ConversationModel.findOneAndUpdate = origConvFindOneAndUpdate;
            ConversationModel.find = origConvFind;
            ConversationModel.findById = origConvFindById;
            ConversationModel.findByIdAndUpdate = origConvFindByIdAndUpdate;
            MessageModel.find = origMsgFind;
            MessageModel.findById = origMsgFindById;
            MessageModel.findByIdAndUpdate = origMsgFindByIdAndUpdate;
            MessageModel.updateMany = origMsgUpdateMany;
            MessageModel.prototype.save = origMsgSave;
            NotificationModel.findOne = origNotifFindOne;
            NotificationModel.findOneAndUpdate = origNotifFindOneAndUpdate;
            NotificationModel.find = origNotifFind;
            NotificationModel.countDocuments = origNotifCount;
            NotificationModel.prototype.save = origNotifSave;
        }
    };
}

function connectTestSocket(url, token) {
    return new Promise((resolve, reject) => {
        const client = createSocketClient(url, {
            transports: ['websocket'],
            forceNew: true,
            reconnection: false,
            auth: { token }
        });
        client.on('connect', () => resolve(client));
        client.on('connect_error', (err) => {
            client.close();
            reject(err);
        });
    });
}

function waitForEvent(emitter, eventName, predicate = () => true, timeoutMs = 2000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            emitter.off(eventName, handler);
            reject(new Error(`Timed out waiting for event "${eventName}"`));
        }, timeoutMs);
        const handler = (payload) => {
            if (predicate(payload)) {
                clearTimeout(timer);
                emitter.off(eventName, handler);
                resolve(payload);
            }
        };
        emitter.on(eventName, handler);
    });
}

function listChatMediaFiles() {
    if (!fs.existsSync(CHAT_MEDIA_DIR)) return [];
    return fs.readdirSync(CHAT_MEDIA_DIR);
}

describe('Module 5.3 Backend: Media Validation, Private Image Sharing & Message Deletion', () => {
    const mahiId = makeObjectId('6111');
    const zeelId = makeObjectId('6222');
    const outsiderId = makeObjectId('6333');

    const makeUsers = () => [
        { _id: mahiId, firstname: 'Mahi', lastname: 'Shah', username: 'mahi_s', tokenVersion: 0 },
        { _id: zeelId, firstname: 'Zeel', lastname: 'Patel', username: 'zeel_p', tokenVersion: 0 },
        { _id: outsiderId, firstname: 'Outsider', lastname: 'Person', username: 'outsider', tokenVersion: 0 }
    ];

    test('validateImageMagicBytes verifies JPEG/PNG/WebP content and rejects spoofed or mismatched payloads', async () => {
        assert.equal((await validateImageMagicBytes(VALID_JPEG_BYTES, 'image/jpeg')).valid, true);
        assert.equal((await validateImageMagicBytes(VALID_PNG_BYTES, 'image/png')).valid, true);
        assert.equal((await validateImageMagicBytes(VALID_WEBP_BYTES, 'image/webp')).valid, true);

        // PNG bytes masquerading as JPEG
        assert.equal((await validateImageMagicBytes(VALID_PNG_BYTES, 'image/jpeg')).valid, false);
        // Plain text script disguised as JPEG
        assert.equal((await validateImageMagicBytes(Buffer.from('<script>alert(1)</script>'), 'image/jpeg')).valid, false);
        // Unsafe filename path check
        assert.equal(resolveSafeChatMediaPath('../etc/passwd'), null);
        assert.equal(resolveSafeChatMediaPath('user_photo.jpg'), null);
    });

    test('MessageModel schema supports image messages, optional captions, soft deletion, and legacy text messages', () => {
        const convId = makeObjectId('c9');
        const imgMsg = new MessageModel({
            conversationId: convId,
            senderId: mahiId,
            messageType: 'image',
            content: '',
            media: {
                filename: 'nexora-chat-1700000000000-0123456789abcdef.png',
                mimeType: 'image/png',
                size: 128,
                url: `/message/${convId}/media/nexora-chat-1700000000000-0123456789abcdef.png`
            }
        });
        assert.equal(imgMsg.validateSync(), undefined);

        const emptyTextMsg = new MessageModel({
            conversationId: convId,
            senderId: mahiId,
            messageType: 'text',
            content: '   '
        });
        assert.ok(emptyTextMsg.validateSync()?.errors?.content);

        const deletedMsg = new MessageModel({
            conversationId: convId,
            senderId: mahiId,
            messageType: 'text',
            content: '',
            isDeleted: true,
            deletedAt: new Date()
        });
        assert.equal(deletedMsg.validateSync(), undefined);
    });

    test('full HTTP + Socket.IO lifecycle: image upload, security checks, private media access, cleanup on failure, soft-delete, and pagination', async () => {
        const filesBefore = new Set(listChatMediaFiles());
        const createdFilesToClean = [];

        const backend = installInMemoryBackend(makeUsers());
        const app = express();
        app.use(express.json());
        app.use('/message', MessageRoute);

        const httpServer = http.createServer(app);
        const io = initSocketServer(httpServer);
        await new Promise((res) => httpServer.listen(0, '127.0.0.1', res));
        const { port } = httpServer.address();
        const baseUrl = `http://127.0.0.1:${port}`;
        const openClients = [];

        try {
            const conv = await ConversationModel.findOneAndUpdate(
                { participantsKey: [mahiId, zeelId].sort().join('__') },
                {
                    $setOnInsert: {
                        participants: [mahiId, zeelId].sort(),
                        participantsKey: [mahiId, zeelId].sort().join('__'),
                        lastMessage: { text: '', senderId: null, createdAt: null, messageType: 'text', isDeleted: false },
                        lastMessageAt: new Date()
                    }
                }
            );
            const convId = conv._id;
            const mahiToken = signUserToken(mahiId);
            const zeelToken = signUserToken(zeelId);
            const outsiderToken = signUserToken(outsiderId);

            const mahiSock = await connectTestSocket(baseUrl, mahiToken);
            const zeelSock = await connectTestSocket(baseUrl, zeelToken);
            const outsiderSock = await connectTestSocket(baseUrl, outsiderToken);
            openClients.push(mahiSock, zeelSock, outsiderSock);

            // 1. Unauthenticated image upload -> 401
            const fdUnauth = new FormData();
            fdUnauth.append('image', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), 'photo.png');
            const resUnauth = await fetch(`${baseUrl}/message/${convId}`, { method: 'POST', body: fdUnauth });
            assert.equal(resUnauth.status, 401);

            // 2. Non-participant upload -> 403 and zero files stored
            const fdOutsider = new FormData();
            fdOutsider.append('image', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), 'photo.png');
            const resOutsider = await fetch(`${baseUrl}/message/${convId}`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${outsiderToken}` },
                body: fdOutsider
            });
            assert.equal(resOutsider.status, 403);

            // 3. Invalid image format (.txt) -> 400
            const fdBadExt = new FormData();
            fdBadExt.append('image', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
            const resBadExt = await fetch(`${baseUrl}/message/${convId}`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${mahiToken}` },
                body: fdBadExt
            });
            assert.equal(resBadExt.status, 400);

            // 4. Spoofed magic bytes (text payload declared as image/jpeg + .jpg) -> 400 and unlinked
            const fdSpoof = new FormData();
            fdSpoof.append('image', new Blob(['not-really-a-jpeg'], { type: 'image/jpeg' }), 'fake.jpg');
            const resSpoof = await fetch(`${baseUrl}/message/${convId}`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${mahiToken}` },
                body: fdSpoof
            });
            assert.equal(resSpoof.status, 400);

            // 5. Oversized image (> 5 MB) -> 400 and unlinked
            const bigBuf = Buffer.concat([VALID_JPEG_BYTES, Buffer.alloc(5 * 1024 * 1024 + 100)]);
            const fdBig = new FormData();
            fdBig.append('image', new Blob([bigBuf], { type: 'image/jpeg' }), 'huge.jpg');
            const resBig = await fetch(`${baseUrl}/message/${convId}`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${mahiToken}` },
                body: fdBig
            });
            assert.equal(resBig.status, 400);
            assert.equal(backend.messages.length, 0);
            assert.equal(backend.notifications.length, 0);

            // 6. Failed DB persistence must clean up the uploaded file on disk and emit no socket event
            const origSave = MessageModel.prototype.save;
            MessageModel.prototype.save = async function () {
                throw new Error('Simulated DB failure');
            };
            let leakedSocketCount = 0;
            zeelSock.on('message:new', () => { leakedSocketCount += 1; });

            const fdDbFail = new FormData();
            fdDbFail.append('image', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), 'fail.png');
            const resDbFail = await fetch(`${baseUrl}/message/${convId}`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${mahiToken}` },
                body: fdDbFail
            });
            assert.equal(resDbFail.status, 500);
            MessageModel.prototype.save = origSave;
            zeelSock.removeAllListeners('message:new');
            assert.equal(leakedSocketCount, 0);
            assert.deepEqual(
                listChatMediaFiles().filter((f) => !filesBefore.has(f)),
                []
            );

            // 7. Valid image message creation -> saved, notification created, conversation updated, Socket emitted
            const zeelImgMsgPromise = waitForEvent(zeelSock, 'message:new', (p) => p.conversationId === convId);
            const zeelNotifPromise = waitForEvent(zeelSock, 'notification:new', (p) => p.notification?.type === 'message');

            const fdValid = new FormData();
            fdValid.append('image', new Blob([VALID_WEBP_BYTES], { type: 'image/webp' }), 'snap.webp');
            fdValid.append('content', 'Sunset view');

            const resValid = await fetch(`${baseUrl}/message/${convId}`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${mahiToken}` },
                body: fdValid
            });
            assert.equal(resValid.status, 201);
            const bodyValid = await resValid.json();
            const imgMsg = bodyValid.message;
            assert.equal(imgMsg.messageType, 'image');
            assert.equal(imgMsg.content, 'Sunset view');
            assert.ok(imgMsg.media.filename.startsWith('nexora-chat-'));
            assert.equal(imgMsg.media.mimeType, 'image/webp');
            assert.equal(bodyValid.conversation.lastMessage.text, 'Photo: Sunset view');
            createdFilesToClean.push(imgMsg.media.filename);

            const [zeelMsgEvt, zeelNotifEvt] = await Promise.all([zeelImgMsgPromise, zeelNotifPromise]);
            assert.equal(zeelMsgEvt.message._id, imgMsg._id);
            assert.equal(zeelNotifEvt.notification.type, 'message');
            assert.ok(zeelNotifEvt.notification.message.includes('sent you an image'));

            // 8. Private media endpoint: participant succeeds (200), outsider denied (403), traversal denied (400)
            const mediaResOk = await fetch(`${baseUrl}${imgMsg.media.url}`, {
                headers: { Authorization: `Bearer ${zeelToken}` }
            });
            assert.equal(mediaResOk.status, 200);
            const mediaBytes = Buffer.from(await mediaResOk.arrayBuffer());
            assert.deepEqual(mediaBytes, VALID_WEBP_BYTES);

            const mediaResOutsider = await fetch(`${baseUrl}${imgMsg.media.url}`, {
                headers: { Authorization: `Bearer ${outsiderToken}` }
            });
            assert.equal(mediaResOutsider.status, 403);

            const mediaResTraversal = await fetch(`${baseUrl}/message/${convId}/media/..%2F..%2Fpackage.json`, {
                headers: { Authorization: `Bearer ${zeelToken}` }
            });
            assert.equal(mediaResTraversal.status, 400);

            // Send an earlier-or-later text message to verify pagination & reference safety
            const resText2 = await fetch(`${baseUrl}/message/${convId}`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${zeelToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ content: 'Looks awesome!' })
            });
            assert.equal(resText2.status, 201);
            const text2Msg = (await resText2.json()).message;

            // 9. Unauthorized deletion attempts:
            // Zeel cannot delete Mahi's image message -> 403
            const delByOther = await fetch(`${baseUrl}/message/${imgMsg._id}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${zeelToken}` }
            });
            assert.equal(delByOther.status, 403);
            assert.equal(backend.messages[0].isDeleted, false);

            // Outsider cannot delete -> 403
            const delByOutsider = await fetch(`${baseUrl}/message/${imgMsg._id}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${outsiderToken}` }
            });
            assert.equal(delByOutsider.status, 403);

            // 10. Media reference safety: if another active message shares same filename, deleting one does NOT remove file
            const sharedFile = imgMsg.media.filename;
            await new MessageModel({
                conversationId: convId,
                senderId: mahiId,
                messageType: 'image',
                content: 'Shared ref copy',
                media: { ...imgMsg.media }
            }).save();

            const delFirstImg = await fetch(`${baseUrl}/message/${imgMsg._id}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${mahiToken}` }
            });
            assert.equal(delFirstImg.status, 200);
            const firstImgFilePath = resolveSafeChatMediaPath(sharedFile).resolvedFile;
            assert.equal(fs.existsSync(firstImgFilePath), true); // Still referenced!

            // Verify deleted message has scrubbed content & media and lastMessage wasn't overwritten because it wasn't latest
            const delFirstBody = await delFirstImg.json();
            assert.equal(delFirstBody.message.isDeleted, true);
            assert.equal(delFirstBody.message.content, '');
            assert.equal(delFirstBody.message.media, null);

            // Deleting the shared copy removes the unreferenced file from disk + updates lastMessage (since it's now newest!)
            const secondCopyId = backend.messages[2]._id;
            const zeelDeletedPromise = waitForEvent(
                zeelSock,
                'message:deleted',
                (p) => p.conversationId === convId && p.message?._id === secondCopyId
            );

            const delSecondImg = await fetch(`${baseUrl}/message/${secondCopyId}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${mahiToken}` }
            });
            assert.equal(delSecondImg.status, 200);
            const delSecondBody = await delSecondImg.json();
            assert.equal(delSecondBody.conversation.lastMessage.isDeleted, true);
            assert.equal(delSecondBody.conversation.lastMessage.text, 'This message was deleted');
            assert.equal(fs.existsSync(firstImgFilePath), false); // Cleaned up safely!

            const zeelDelEvt = await zeelDeletedPromise;
            assert.equal(zeelDelEvt.message.isDeleted, true);
            assert.equal(zeelDelEvt.message.content, '');
            assert.equal(zeelDelEvt.message.media, null);

            // Fetching deleted media now returns 404
            const mediaAfterDelete = await fetch(`${baseUrl}${imgMsg.media.url}`, {
                headers: { Authorization: `Bearer ${zeelToken}` }
            });
            assert.equal(mediaAfterDelete.status, 404);

            // Pagination keeps chronological deleted placeholders without leaking original content/media
            const pageRes = await fetch(`${baseUrl}/message/${convId}?limit=2`, {
                headers: { Authorization: `Bearer ${zeelToken}` }
            });
            assert.equal(pageRes.status, 200);
            const pageBody = await pageRes.json();
            assert.equal(pageBody.messages.length, 2);
            assert.equal(pageBody.messages[0]._id, text2Msg._id);
            assert.equal(pageBody.messages[1].isDeleted, true);
            assert.equal(pageBody.messages[1].content, '');
            assert.equal(pageBody.messages[1].media, null);
            assert.equal(pageBody.pagination.hasMore, true);
        } finally {
            for (const f of createdFilesToClean) {
                const p = resolveSafeChatMediaPath(f)?.resolvedFile;
                if (p && fs.existsSync(p)) {
                    try { fs.unlinkSync(p); } catch (_e) {}
                }
            }
            for (const c of openClients) {
                try { c.close(); } catch (_e) {}
            }
            await new Promise((res) => io.close(res));
            resetSocketStateForTests();
            backend.restore();
        }
    });
});
