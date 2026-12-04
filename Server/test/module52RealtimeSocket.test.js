import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { io as createSocketClient } from '../../client/node_modules/socket.io-client/build/esm/index.js';

import ConversationModel from '../Models/conversationModel.js';
import MessageModel from '../Models/messageModel.js';
import NotificationModel from '../Models/notificationModel.js';
import UserModel from '../Models/userModel.js';
import { createOrGetConversation } from '../Controllers/ConversationController.js';
import { sendMessage, markConversationMessagesRead } from '../Controllers/MessageController.js';
import { upsertEventNotification } from '../Controllers/NotificationController.js';
import {
    initSocketServer,
    isUserOnline,
    getOnlineUserIds,
    resetSocketStateForTests
} from '../Services/socketService.js';

const JWT_SECRET = process.env.JWT_KEY || 'MERN_SECRET_KEY_2026';

function createMockRes() {
    return {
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
}

function makeObjectId(suffix) {
    const hex = String(suffix).replace(/[^a-f0-9]/gi, 'a').slice(-24);
    return hex.padStart(24, '0');
}

function signUserToken(userId, tokenVersion = 0, expiresIn = '1h') {
    return jwt.sign({ id: userId, tokenVersion }, JWT_SECRET, { expiresIn });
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
                _id: makeObjectId(`c520${conversations.length + 1}`),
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
        return {
            sort: async () => matched.slice()
        };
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
            if (filter.conversationId && String(m.conversationId) !== String(filter.conversationId)) {
                return false;
            }
            if (filter.senderId?.$ne && String(m.senderId) === String(filter.senderId.$ne)) {
                return false;
            }
            if (Object.prototype.hasOwnProperty.call(filter, 'deliveredAt') && filter.deliveredAt === null && m.deliveredAt) {
                return false;
            }
            if (Object.prototype.hasOwnProperty.call(filter, 'readAt') && filter.readAt === null && m.readAt) {
                return false;
            }
            return true;
        });
        return { sort: async () => matched.slice() };
    };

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
            if (Object.prototype.hasOwnProperty.call(filter, 'deliveredAt') && filter.deliveredAt === null && m.deliveredAt) continue;
            if (Object.prototype.hasOwnProperty.call(filter, 'readAt') && filter.readAt === null && m.readAt) continue;
            if (update?.$set) {
                Object.assign(m, update.$set);
                modifiedCount += 1;
            }
        }
        return { modifiedCount };
    };

    MessageModel.prototype.save = async function () {
        const now = new Date(Date.now() + (messages.length + 1) * 10);
        if (!this._id) this._id = makeObjectId(`d520${messages.length + 1}`);
        this.createdAt = this.createdAt || now;
        this.updatedAt = this.updatedAt || now;
        const record = {
            _id: String(this._id),
            conversationId: String(this.conversationId),
            senderId: String(this.senderId),
            content: this.content,
            messageType: this.messageType || 'text',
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
                _id: makeObjectId(`e520${notifications.length + 1}`),
                ...update.$setOnInsert,
                createdAt: now,
                updatedAt: now
            };
            notifications.push(existing);
        }
        return existing;
    };

    NotificationModel.find = async (filter = {}) =>
        notifications.filter((d) => matchNotif(d, filter));

    NotificationModel.countDocuments = async (filter = {}) =>
        notifications.filter((d) => matchNotif(d, filter)).length;

    NotificationModel.prototype.save = async function () {
        const now = new Date();
        if (!this._id) this._id = makeObjectId(`e520${notifications.length + 1}`);
        const record = {
            _id: String(this._id),
            recipientId: String(this.recipientId),
            senderId: String(this.senderId),
            type: this.type,
            postId: this.postId || null,
            commentId: this.commentId || null,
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

function connectTestSocket(url, opts = {}) {
    return new Promise((resolve, reject) => {
        const client = createSocketClient(url, {
            transports: ['websocket'],
            forceNew: true,
            reconnection: false,
            ...opts
        });
        const onConnect = () => {
            cleanup();
            resolve(client);
        };
        const onError = (err) => {
            cleanup();
            client.close();
            reject(err);
        };
        const cleanup = () => {
            client.off('connect', onConnect);
            client.off('connect_error', onError);
        };
        client.on('connect', onConnect);
        client.on('connect_error', onError);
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

function emitWithAck(socket, event, payload) {
    return new Promise((resolve) => {
        socket.emit(event, payload, (ack) => resolve(ack));
    });
}

describe('Module 5.2 Backend: Real Socket.IO Integration (In-Memory Persistence + Live Socket Server)', () => {
    const mahiId = makeObjectId('1111');
    const zeelId = makeObjectId('2222');
    const outsiderId = makeObjectId('3333');
    const bannedId = makeObjectId('4444');
    const deactivatedId = makeObjectId('5555');

    const makeUsers = () => [
        { _id: mahiId, firstname: 'Mahi', lastname: 'Shah', username: 'mahi_s', tokenVersion: 0 },
        { _id: zeelId, firstname: 'Zeel', lastname: 'Patel', username: 'zeel_p', tokenVersion: 1 },
        { _id: outsiderId, firstname: 'Outsider', lastname: 'User', username: 'outsider', tokenVersion: 0 },
        { _id: bannedId, firstname: 'Banned', lastname: 'User', username: 'banned', isBanned: true, tokenVersion: 0 },
        { _id: deactivatedId, firstname: 'Gone', lastname: 'User', username: 'gone', isDeactivated: true, tokenVersion: 0 }
    ];

    test('authenticates valid JWT sockets, ignores spoofed userId, and rejects invalid, expired, banned, deactivated, or stale tokens', async () => {
        const backend = installInMemoryBackend(makeUsers());
        const httpServer = http.createServer();
        const io = initSocketServer(httpServer);
        await new Promise((res) => httpServer.listen(0, '127.0.0.1', res));
        const { port } = httpServer.address();
        const url = `http://127.0.0.1:${port}`;
        const openClients = [];

        try {
            // Valid connection (even with spoofed userId in query/auth, JWT identity wins)
            const mahiSocket = await connectTestSocket(url, {
                auth: { token: signUserToken(mahiId, 0), userId: zeelId },
                query: { userId: zeelId }
            });
            openClients.push(mahiSocket);
            assert.equal(isUserOnline(mahiId), true);
            assert.equal(isUserOnline(zeelId), false);

            // Missing token rejected
            await assert.rejects(() => connectTestSocket(url, { auth: {} }));

            // Invalid token rejected
            await assert.rejects(() => connectTestSocket(url, { auth: { token: 'invalid.jwt.token' } }));

            // Expired token rejected
            const expiredToken = jwt.sign({ id: zeelId, tokenVersion: 1 }, JWT_SECRET, { expiresIn: '-10s' });
            await assert.rejects(() => connectTestSocket(url, { auth: { token: expiredToken } }));

            // Stale tokenVersion rejected
            const staleToken = signUserToken(zeelId, 0);
            await assert.rejects(() => connectTestSocket(url, { auth: { token: staleToken } }));

            // Banned and deactivated accounts rejected
            await assert.rejects(() => connectTestSocket(url, { auth: { token: signUserToken(bannedId, 0) } }));
            await assert.rejects(() => connectTestSocket(url, { auth: { token: signUserToken(deactivatedId, 0) } }));
        } finally {
            for (const c of openClients) c.close();
            await new Promise((res) => io.close(res));
            resetSocketStateForTests();
            backend.restore();
        }
    });

    test('handles multi-tab presence, authorized rooms, typing cleanup on disconnect, real-time delivery, notifications, and receipts', async () => {
        const backend = installInMemoryBackend(makeUsers());
        const httpServer = http.createServer();
        const io = initSocketServer(httpServer);
        await new Promise((res) => httpServer.listen(0, '127.0.0.1', res));
        const { port } = httpServer.address();
        const url = `http://127.0.0.1:${port}`;
        const openClients = [];

        try {
            const convRes = createMockRes();
            await createOrGetConversation({ userId: mahiId, body: { recipientId: zeelId } }, convRes);
            assert.equal(convRes.statusCode, 201);
            const convId = convRes.data.conversation._id;

            const mahiSocket = await connectTestSocket(url, { auth: { token: signUserToken(mahiId, 0) } });
            const outsiderSocket = await connectTestSocket(url, { auth: { token: signUserToken(outsiderId, 0) } });
            openClients.push(mahiSocket, outsiderSocket);

            // Zeel opens Tab 1 -> Mahi sees Zeel come online
            const zeelOnlinePromise = waitForEvent(
                mahiSocket,
                'presence:update',
                (p) => p.userId === zeelId && p.isOnline === true
            );
            const zeelTab1 = await connectTestSocket(url, { auth: { token: signUserToken(zeelId, 1) } });
            openClients.push(zeelTab1);
            await zeelOnlinePromise;
            assert.ok(getOnlineUserIds().includes(zeelId));

            // Zeel opens Tab 2, then Tab 1 closes -> Zeel must stay online
            const zeelTab2 = await connectTestSocket(url, { auth: { token: signUserToken(zeelId, 1) } });
            openClients.push(zeelTab2);

            let sawOfflineWhileTab2Open = false;
            const earlyOfflineHandler = (p) => {
                if (p.userId === zeelId && p.isOnline === false) sawOfflineWhileTab2Open = true;
            };
            mahiSocket.on('presence:update', earlyOfflineHandler);
            zeelTab1.close();
            await new Promise((r) => setTimeout(r, 80));
            mahiSocket.off('presence:update', earlyOfflineHandler);
            assert.equal(sawOfflineWhileTab2Open, false);
            assert.equal(isUserOnline(zeelId), true);

            // Conversation room authorization: participant succeeds, outsider fails
            const joinOk = await emitWithAck(mahiSocket, 'conversation:join', { conversationId: convId });
            assert.equal(joinOk.ok, true);
            const joinDenied = await emitWithAck(outsiderSocket, 'conversation:join', { conversationId: convId });
            assert.equal(joinDenied.ok, false);

            // Typing authorization & cleanup on unexpected disconnect
            const outsiderTypingDenied = await emitWithAck(outsiderSocket, 'typing:start', { conversationId: convId });
            assert.equal(outsiderTypingDenied.ok, false);

            const zeelTypingStart = waitForEvent(
                zeelTab2,
                'typing:update',
                (p) => p.conversationId === convId && p.userId === mahiId && p.isTyping === true
            );
            await emitWithAck(mahiSocket, 'typing:start', { conversationId: convId });
            await zeelTypingStart;

            // If Mahi disconnects abruptly while typing, Zeel receives typing:update isTyping=false
            const zeelTypingCleared = waitForEvent(
                zeelTab2,
                'typing:update',
                (p) => p.conversationId === convId && p.userId === mahiId && p.isTyping === false
            );
            mahiSocket.close();
            await zeelTypingCleared;

            // Reconnect Mahi for messaging + receipt checks
            const mahiSocket2 = await connectTestSocket(url, { auth: { token: signUserToken(mahiId, 0) } });
            openClients.push(mahiSocket2);

            // Failed sendMessage must emit ZERO message:new and ZERO notification:new
            let leakedEvents = 0;
            zeelTab2.on('message:new', () => { leakedEvents += 1; });
            zeelTab2.on('notification:new', () => { leakedEvents += 1; });
            outsiderSocket.on('message:new', () => { leakedEvents += 1; });

            const failSend = createMockRes();
            await sendMessage(
                { userId: mahiId, params: { conversationId: convId }, body: { content: '   ' } },
                failSend
            );
            assert.equal(failSend.statusCode, 400);
            await new Promise((r) => setTimeout(r, 60));
            assert.equal(leakedEvents, 0);

            zeelTab2.removeAllListeners('message:new');
            zeelTab2.removeAllListeners('notification:new');
            outsiderSocket.removeAllListeners('message:new');

            // Successful sendMessage delivers real-time message:new & notification:new to Zeel (never Outsider)
            let outsiderReceived = false;
            outsiderSocket.on('message:new', () => { outsiderReceived = true; });
            outsiderSocket.on('notification:new', () => { outsiderReceived = true; });

            const zeelMsgPromise = waitForEvent(zeelTab2, 'message:new', (p) => p.conversationId === convId);
            const zeelNotifPromise = waitForEvent(zeelTab2, 'notification:new', (p) => p.notification?.type === 'message');

            const sendRes = createMockRes();
            await sendMessage(
                { userId: mahiId, params: { conversationId: convId }, body: { content: 'Real-time hello!' } },
                sendRes
            );
            assert.equal(sendRes.statusCode, 201);
            assert.ok(sendRes.data.message.deliveredAt); // Delivered immediately to connected Zeel

            const [zeelMsgPayload, zeelNotifPayload] = await Promise.all([zeelMsgPromise, zeelNotifPromise]);
            assert.equal(zeelMsgPayload.message._id, sendRes.data.message._id);
            assert.equal(zeelMsgPayload.message.content, 'Real-time hello!');
            assert.equal(zeelNotifPayload.notification.conversationId, convId);
            assert.equal(zeelNotifPayload.unreadCount, 1);
            assert.equal(outsiderReceived, false);

            // Re-running upsertEventNotification with same messageId must NOT emit a duplicate notification
            let dupNotifEmitted = false;
            zeelTab2.once('notification:new', () => { dupNotifEmitted = true; });
            await upsertEventNotification({
                recipientId: zeelId,
                senderId: mahiId,
                type: 'message',
                conversationId: convId,
                messageId: sendRes.data.message._id,
                message: 'dup'
            });
            await new Promise((r) => setTimeout(r, 50));
            assert.equal(dupNotifEmitted, false);
            assert.equal(backend.notifications.length, 1);

            // Sender CANNOT mark own message as read
            const senderSelfReadAck = await emitWithAck(mahiSocket2, 'message:read', { conversationId: convId });
            assert.equal(senderSelfReadAck.ok, true);
            assert.deepEqual(senderSelfReadAck.updatedIds, []);
            assert.equal(backend.messages[0].readAt, null);

            // Outsider CANNOT mark conversation read
            const outsiderReadAck = await emitWithAck(outsiderSocket, 'message:read', { conversationId: convId });
            assert.equal(outsiderReadAck.ok, false);
            const outsiderRestRead = createMockRes();
            await markConversationMessagesRead({ userId: outsiderId, params: { conversationId: convId } }, outsiderRestRead);
            assert.equal(outsiderRestRead.statusCode, 403);

            // Recipient Zeel marks conversation read -> Mahi receives Seen receipt in real time
            const mahiReceiptPromise = waitForEvent(
                mahiSocket2,
                'message:receipt',
                (p) => p.conversationId === convId && p.type === 'read'
            );
            const zeelReadAck = await emitWithAck(zeelTab2, 'message:read', { conversationId: convId });
            assert.equal(zeelReadAck.ok, true);
            assert.deepEqual(zeelReadAck.updatedIds, [sendRes.data.message._id]);

            const mahiReceipt = await mahiReceiptPromise;
            assert.ok(mahiReceipt.readAt);
            assert.ok(backend.messages[0].readAt);

            // Zeel's last tab closes -> Mahi sees Zeel go offline
            const zeelOfflinePromise = waitForEvent(
                mahiSocket2,
                'presence:update',
                (p) => p.userId === zeelId && p.isOnline === false
            );
            zeelTab2.close();
            await zeelOfflinePromise;
            assert.equal(isUserOnline(zeelId), false);
        } finally {
            for (const c of openClients) {
                try { c.close(); } catch (_e) {}
            }
            await new Promise((res) => io.close(res));
            resetSocketStateForTests();
            backend.restore();
        }
    });
});
