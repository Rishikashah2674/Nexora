import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import ConversationModel, { buildParticipantsKey } from '../Models/conversationModel.js';
import MessageModel, { MAX_MESSAGE_LENGTH, MESSAGE_TYPES } from '../Models/messageModel.js';
import NotificationModel, { NOTIFICATION_TYPES } from '../Models/notificationModel.js';
import UserModel from '../Models/userModel.js';
import {
    createOrGetConversation,
    getUserConversations,
    getConversationById
} from '../Controllers/ConversationController.js';
import {
    getMessages,
    sendMessage,
    parseMessageCursor,
    encodeMessageCursor
} from '../Controllers/MessageController.js';
import {
    upsertEventNotification,
    getNotifications,
    getUnreadCount,
    markNotificationRead
} from '../Controllers/NotificationController.js';
import messageReducer from '../../client/src/reducers/MessageReducer.js';
import * as MessageRequest from '../../client/src/api/MessageRequest.js';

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

function installInMemoryMessaging({ users = [] } = {}) {
    const conversations = [];
    const messages = [];

    const origUserFindById = UserModel.findById;
    const origUserFind = UserModel.find;
    const origConvFindOne = ConversationModel.findOne;
    const origConvFindOneAndUpdate = ConversationModel.findOneAndUpdate;
    const origConvFind = ConversationModel.find;
    const origConvFindById = ConversationModel.findById;
    const origConvFindByIdAndUpdate = ConversationModel.findByIdAndUpdate;
    const origConvSave = ConversationModel.prototype.save;
    const origMsgFind = MessageModel.find;
    const origMsgSave = MessageModel.prototype.save;

    const userMap = new Map(users.map((u) => [u._id.toString(), u]));

    UserModel.findById = async (id) => userMap.get(String(id)) || null;
    UserModel.find = async (filter = {}) => {
        if (filter?._id?.$in) {
            const wanted = new Set(filter._id.$in.map(String));
            return users.filter((u) => wanted.has(u._id.toString()));
        }
        return users;
    };

    ConversationModel.findOne = async (filter = {}) => {
        if (filter?.participantsKey) {
            return conversations.find((c) => c.participantsKey === filter.participantsKey) || null;
        }
        return null;
    };

    ConversationModel.findOneAndUpdate = async (filter = {}, update = {}) => {
        let existing = conversations.find((c) => c.participantsKey === filter.participantsKey);
        if (!existing && update?.$setOnInsert) {
            const now = new Date(1700000000000 + conversations.length * 1000);
            existing = {
                _id: makeObjectId(`c000${conversations.length + 1}`),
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
            sort: async () =>
                matched.slice().sort(
                    (a, b) =>
                        new Date(b.lastMessageAt || 0).getTime() -
                        new Date(a.lastMessageAt || 0).getTime()
                )
        };
    };

    ConversationModel.findById = async (id) =>
        conversations.find((c) => c._id.toString() === String(id)) || null;

    ConversationModel.findByIdAndUpdate = async (id, update = {}) => {
        const conv = conversations.find((c) => c._id.toString() === String(id));
        if (!conv) return null;
        if (update?.$set) {
            Object.assign(conv, update.$set);
            conv.updatedAt = new Date();
        }
        return conv;
    };

    ConversationModel.prototype.save = async function () {
        const now = new Date(1700000000000 + conversations.length * 1000);
        if (!this._id) this._id = makeObjectId(`c000${conversations.length + 1}`);
        const record = {
            _id: this._id,
            participants: (this.participants || []).map(String),
            participantsKey: this.participantsKey,
            lastMessage: this.lastMessage,
            lastMessageAt: this.lastMessageAt || now,
            createdAt: this.createdAt || now,
            updatedAt: now
        };
        conversations.push(record);
        return record;
    };

    MessageModel.find = (filter = {}) => {
        const convId = filter?.conversationId ? String(filter.conversationId) : null;
        const matched = convId
            ? messages.filter((m) => String(m.conversationId) === convId)
            : [...messages];
        return {
            sort: async () => matched.slice()
        };
    };

    MessageModel.prototype.save = async function () {
        const now = new Date(Date.now() + (messages.length + 1) * 1000);
        if (!this._id) this._id = makeObjectId(`d000${messages.length + 1}`);
        this.createdAt = this.createdAt || now;
        this.updatedAt = this.updatedAt || now;
        const record = {
            _id: this._id,
            conversationId: String(this.conversationId),
            senderId: String(this.senderId),
            content: this.content,
            messageType: this.messageType || 'text',
            createdAt: this.createdAt,
            updatedAt: this.updatedAt
        };
        messages.push(record);
        return record;
    };

    return {
        conversations,
        messages,
        restore() {
            UserModel.findById = origUserFindById;
            UserModel.find = origUserFind;
            ConversationModel.findOne = origConvFindOne;
            ConversationModel.findOneAndUpdate = origConvFindOneAndUpdate;
            ConversationModel.find = origConvFind;
            ConversationModel.findById = origConvFindById;
            ConversationModel.findByIdAndUpdate = origConvFindByIdAndUpdate;
            ConversationModel.prototype.save = origConvSave;
            MessageModel.find = origMsgFind;
            MessageModel.prototype.save = origMsgSave;
        }
    };
}

describe('Module 5.1 Backend: Conversation & Message Models', () => {
    test('buildParticipantsKey generates canonical order-independent keys and schema validates participants', () => {
        const userA = makeObjectId('a1');
        const userB = makeObjectId('b2');

        assert.equal(buildParticipantsKey(userA, userB), buildParticipantsKey(userB, userA));

        const validConv = new ConversationModel({
            participants: [userA, userB],
            participantsKey: buildParticipantsKey(userA, userB)
        });
        assert.equal(validConv.validateSync(), undefined);

        const selfConv = new ConversationModel({
            participants: [userA, userA],
            participantsKey: `${userA}:${userA}`
        });
        assert.ok(selfConv.validateSync()?.errors?.participants);

        const singleConv = new ConversationModel({
            participants: [userA],
            participantsKey: userA
        });
        assert.ok(singleConv.validateSync()?.errors?.participants);

        const convIndexes = ConversationModel.schema.indexes().map((i) => i[0]);
        assert.ok(convIndexes.some((idx) => idx.participantsKey === 1));
        assert.ok(convIndexes.some((idx) => idx.participants === 1 && idx.lastMessageAt === -1));
    });

    test('MessageModel validates trimmed text (1..5000 chars), supported messageType enum, and indexes', () => {
        assert.equal(MAX_MESSAGE_LENGTH, 5000);
        assert.deepEqual(MESSAGE_TYPES, ['text', 'image']);

        const convId = makeObjectId('c1');
        const senderId = makeObjectId('a1');

        const validMsg = new MessageModel({
            conversationId: convId,
            senderId,
            content: '   Hello Nexora!   ',
            messageType: 'text'
        });
        assert.equal(validMsg.validateSync(), undefined);
        assert.equal(validMsg.content, 'Hello Nexora!');

        const emptyMsg = new MessageModel({
            conversationId: convId,
            senderId,
            content: '    ',
            messageType: 'text'
        });
        assert.ok(emptyMsg.validateSync()?.errors?.content);

        const tooLongMsg = new MessageModel({
            conversationId: convId,
            senderId,
            content: 'x'.repeat(MAX_MESSAGE_LENGTH + 1),
            messageType: 'text'
        });
        assert.ok(tooLongMsg.validateSync()?.errors?.content);

        const badTypeMsg = new MessageModel({
            conversationId: convId,
            senderId,
            content: 'hello',
            messageType: 'audio'
        });
        assert.ok(badTypeMsg.validateSync()?.errors?.messageType);

        const msgIndexes = MessageModel.schema.indexes().map((i) => i[0]);
        assert.ok(msgIndexes.some((idx) => idx.conversationId === 1 && idx.createdAt === -1));
    });
});

describe('Module 5.1 Backend: Conversation & Message Controllers', () => {
    const userAId = makeObjectId('101');
    const userBId = makeObjectId('202');
    const privateUnfollowedId = makeObjectId('303');
    const privateFollowedId = makeObjectId('404');
    const bannedUserId = makeObjectId('505');
    const deactivatedUserId = makeObjectId('606');
    const outsiderId = makeObjectId('707');

    const baseUsers = () => [
        {
            _id: userAId,
            firstname: 'Zeel',
            lastname: 'Patel',
            username: 'zeel_p',
            profilePicture: 'zeel.png',
            email: 'zeel@secret.test',
            password: 'hashed_password',
            tokenVersion: 2,
            followers: [],
            following: [privateFollowedId]
        },
        {
            _id: userBId,
            firstname: 'Mahi',
            lastname: 'Shah',
            username: 'mahi_s',
            profilePicture: 'mahi.png',
            email: 'mahi@secret.test',
            password: 'hashed_password_2',
            followers: [],
            following: []
        },
        {
            _id: privateUnfollowedId,
            firstname: 'Riya',
            lastname: 'Mehta',
            username: 'riya_priv',
            isPrivate: true,
            followers: [],
            following: []
        },
        {
            _id: privateFollowedId,
            firstname: 'Aarav',
            lastname: 'Joshi',
            username: 'aarav_priv',
            isPrivate: true,
            followers: [userAId],
            following: []
        },
        {
            _id: bannedUserId,
            firstname: 'Banned',
            lastname: 'User',
            username: 'banned_u',
            isBanned: true
        },
        {
            _id: deactivatedUserId,
            firstname: 'Gone',
            lastname: 'User',
            username: 'gone_u',
            isDeactivated: true
        },
        {
            _id: outsiderId,
            firstname: 'Outsider',
            lastname: 'Person',
            username: 'outsider_p'
        }
    ];

    test('createOrGetConversation prevents duplicates across (A,B) and (B,A), blocks self-chat, private unfollowed, and banned/deactivated targets', async () => {
        const harness = installInMemoryMessaging({ users: baseUsers() });
        try {
            // Unauthenticated
            const res401 = createMockRes();
            await createOrGetConversation({ body: { recipientId: userBId } }, res401);
            assert.equal(res401.statusCode, 401);

            // Invalid ID
            const res400Bad = createMockRes();
            await createOrGetConversation({ userId: userAId, body: { recipientId: 'not-an-id' } }, res400Bad);
            assert.equal(res400Bad.statusCode, 400);

            // Self-conversation blocked
            const res400Self = createMockRes();
            await createOrGetConversation({ userId: userAId, body: { recipientId: userAId } }, res400Self);
            assert.equal(res400Self.statusCode, 400);

            // Private account unfollowed -> 403
            const resPrivateDeny = createMockRes();
            await createOrGetConversation({ userId: userAId, body: { recipientId: privateUnfollowedId } }, resPrivateDeny);
            assert.equal(resPrivateDeny.statusCode, 403);

            // Private account followed -> 201
            const resPrivateAllow = createMockRes();
            await createOrGetConversation({ userId: userAId, body: { recipientId: privateFollowedId } }, resPrivateAllow);
            assert.equal(resPrivateAllow.statusCode, 201);

            // Banned / deactivated -> 404
            const resBanned = createMockRes();
            await createOrGetConversation({ userId: userAId, body: { recipientId: bannedUserId } }, resBanned);
            assert.equal(resBanned.statusCode, 404);

            const resDeactivated = createMockRes();
            await createOrGetConversation({ userId: userAId, body: { recipientId: deactivatedUserId } }, resDeactivated);
            assert.equal(resDeactivated.statusCode, 404);

            // Create A -> B
            const resCreate = createMockRes();
            await createOrGetConversation({ userId: userAId, body: { recipientId: userBId } }, resCreate);
            assert.equal(resCreate.statusCode, 201);
            const convId = resCreate.data.conversation._id;
            assert.equal(resCreate.data.conversation.otherParticipant.username, 'mahi_s');
            assert.equal(resCreate.data.conversation.otherParticipant.email, undefined);
            assert.equal(resCreate.data.conversation.otherParticipant.password, undefined);

            // Reverse B -> A returns the exact same conversation (200), no duplicate
            const resExisting = createMockRes();
            await createOrGetConversation({ userId: userBId, body: { recipientId: userAId } }, resExisting);
            assert.equal(resExisting.statusCode, 200);
            assert.equal(resExisting.data.conversation._id, convId);
            assert.equal(resExisting.data.conversation.otherParticipant.username, 'zeel_p');
            assert.equal(harness.conversations.length, 2); // 1 private + 1 A-B
        } finally {
            harness.restore();
        }
    });

    test('getUserConversations & getConversationById enforce participant scoping and newest-activity sort', async () => {
        const harness = installInMemoryMessaging({ users: baseUsers() });
        try {
            const res1 = createMockRes();
            await createOrGetConversation({ userId: userAId, body: { recipientId: userBId } }, res1);
            const convAB = res1.data.conversation._id;

            const res2 = createMockRes();
            await createOrGetConversation({ userId: userAId, body: { recipientId: privateFollowedId } }, res2);
            const convAPriv = res2.data.conversation._id;

            // Uninvolved conversation (outsider <-> userB)
            const res3 = createMockRes();
            await createOrGetConversation({ userId: outsiderId, body: { recipientId: userBId } }, res3);
            const convOutsider = res3.data.conversation._id;

            // Send message on convAB so it becomes most recently active
            const sendRes = createMockRes();
            await sendMessage(
                { userId: userAId, params: { conversationId: convAB }, body: { content: 'Hey Mahi!' } },
                sendRes
            );
            assert.equal(sendRes.statusCode, 201);

            // Inbox for userA: strictly 2 conversations, convAB first
            const inboxRes = createMockRes();
            await getUserConversations({ userId: userAId }, inboxRes);
            assert.equal(inboxRes.statusCode, 200);
            assert.equal(inboxRes.data.conversations.length, 2);
            assert.equal(inboxRes.data.conversations[0]._id, convAB);
            assert.equal(inboxRes.data.conversations[0].lastMessage.text, 'Hey Mahi!');
            assert.equal(inboxRes.data.conversations[1]._id, convAPriv);
            assert.ok(!inboxRes.data.conversations.some((c) => c._id === convOutsider));

            // Participant can fetch single conversation
            const detailOk = createMockRes();
            await getConversationById({ userId: userAId, params: { conversationId: convAB } }, detailOk);
            assert.equal(detailOk.statusCode, 200);
            assert.equal(detailOk.data.conversation.otherParticipant.username, 'mahi_s');

            // Non-participant blocked -> 403
            const detailDeny = createMockRes();
            await getConversationById({ userId: outsiderId, params: { conversationId: convAB } }, detailDeny);
            assert.equal(detailDeny.statusCode, 403);

            // Invalid conversation ID -> 400
            const detailBad = createMockRes();
            await getConversationById({ userId: userAId, params: { conversationId: 'invalid-id' } }, detailBad);
            assert.equal(detailBad.statusCode, 400);
        } finally {
            harness.restore();
        }
    });

    test('sendMessage enforces JWT senderId, trims text, rejects invalid inputs / unavailable peer, and updates conversation preview', async () => {
        const harness = installInMemoryMessaging({ users: baseUsers() });
        try {
            const resConv = createMockRes();
            await createOrGetConversation({ userId: userAId, body: { recipientId: userBId } }, resConv);
            const convId = resConv.data.conversation._id;

            // Spoofed senderId in body must be ignored; senderId must come from req.userId
            const resSend = createMockRes();
            await sendMessage(
                {
                    userId: userAId,
                    params: { conversationId: convId },
                    body: { senderId: outsiderId, content: '  Real sender check  ', messageType: 'text' }
                },
                resSend
            );
            assert.equal(resSend.statusCode, 201);
            assert.equal(resSend.data.message.senderId, userAId);
            assert.equal(resSend.data.message.sender.username, 'zeel_p');
            assert.equal(resSend.data.message.content, 'Real sender check');
            assert.equal(resSend.data.conversation.lastMessage.text, 'Real sender check');
            assert.equal(resSend.data.conversation.lastMessage.senderId, userAId);

            // Empty / whitespace message rejected -> 400
            const resEmpty = createMockRes();
            await sendMessage(
                { userId: userAId, params: { conversationId: convId }, body: { content: '   ' } },
                resEmpty
            );
            assert.equal(resEmpty.statusCode, 400);

            // Oversized message rejected -> 400
            const resTooLong = createMockRes();
            await sendMessage(
                { userId: userAId, params: { conversationId: convId }, body: { content: 'a'.repeat(5001) } },
                resTooLong
            );
            assert.equal(resTooLong.statusCode, 400);

            // Non-text messageType rejected -> 400
            const resBadType = createMockRes();
            await sendMessage(
                { userId: userAId, params: { conversationId: convId }, body: { content: 'hi', messageType: 'image' } },
                resBadType
            );
            assert.equal(resBadType.statusCode, 400);

            // Non-participant blocked -> 403
            const resOutsider = createMockRes();
            await sendMessage(
                { userId: outsiderId, params: { conversationId: convId }, body: { content: 'hijack' } },
                resOutsider
            );
            assert.equal(resOutsider.statusCode, 403);

            // If recipient becomes banned/deactivated later, sending is blocked -> 403
            const userB = baseUsers().find((u) => u._id === userBId);
            // Update the live in-memory user record via UserModel.findById
            const liveUsers = await UserModel.find({});
            const liveB = liveUsers.find((u) => u._id === userBId);
            liveB.isDeactivated = true;

            const resPeerGone = createMockRes();
            await sendMessage(
                { userId: userAId, params: { conversationId: convId }, body: { content: 'still there?' } },
                resPeerGone
            );
            assert.equal(resPeerGone.statusCode, 403);
            assert.equal(userB.isDeactivated, undefined);
        } finally {
            harness.restore();
        }
    });

    test('getMessages returns chronological messages with cursor pagination and blocks non-participants', async () => {
        const harness = installInMemoryMessaging({ users: baseUsers() });
        try {
            const resConv = createMockRes();
            await createOrGetConversation({ userId: userAId, body: { recipientId: userBId } }, resConv);
            const convId = resConv.data.conversation._id;

            for (let i = 1; i <= 5; i++) {
                const sender = i % 2 === 1 ? userAId : userBId;
                const r = createMockRes();
                await sendMessage(
                    { userId: sender, params: { conversationId: convId }, body: { content: `Message ${i}` } },
                    r
                );
                assert.equal(r.statusCode, 201);
            }

            // First page (limit 3) -> Message 3, 4, 5 in chronological order
            const page1 = createMockRes();
            await getMessages(
                { userId: userAId, params: { conversationId: convId }, query: { limit: '3' } },
                page1
            );
            assert.equal(page1.statusCode, 200);
            assert.deepEqual(
                page1.data.messages.map((m) => m.content),
                ['Message 3', 'Message 4', 'Message 5']
            );
            assert.equal(page1.data.pagination.hasMore, true);
            assert.ok(parseMessageCursor(page1.data.pagination.nextCursor).valid);
            assert.equal(
                page1.data.pagination.nextCursor,
                encodeMessageCursor(page1.data.messages[0])
            );

            // Older page using nextCursor -> Message 1, 2 chronologically, no overlap
            const page2 = createMockRes();
            await getMessages(
                {
                    userId: userBId,
                    params: { conversationId: convId },
                    query: { limit: '3', cursor: page1.data.pagination.nextCursor }
                },
                page2
            );
            assert.equal(page2.statusCode, 200);
            assert.deepEqual(
                page2.data.messages.map((m) => m.content),
                ['Message 1', 'Message 2']
            );
            assert.equal(page2.data.pagination.hasMore, false);

            // Invalid cursor rejected -> 400
            const badCursorRes = createMockRes();
            await getMessages(
                { userId: userAId, params: { conversationId: convId }, query: { cursor: 'bad-cursor' } },
                badCursorRes
            );
            assert.equal(badCursorRes.statusCode, 400);

            // Outsider blocked -> 403
            const outsiderRes = createMockRes();
            await getMessages(
                { userId: outsiderId, params: { conversationId: convId }, query: {} },
                outsiderRes
            );
            assert.equal(outsiderRes.statusCode, 403);
        } finally {
            harness.restore();
        }
    });
});

describe('Module 5.1 Redux & API Client Exports', () => {
    test('MessageRequest exports expected endpoint helpers', () => {
        assert.equal(typeof MessageRequest.createOrGetConversation, 'function');
        assert.equal(typeof MessageRequest.getConversations, 'function');
        assert.equal(typeof MessageRequest.getConversationById, 'function');
        assert.equal(typeof MessageRequest.getMessages, 'function');
        assert.equal(typeof MessageRequest.sendMessage, 'function');
    });

    test('messageReducer deduplicates older/newer messages, updates conversation order, and clears on LOG_OUT / AUTH_SUCCESS', () => {
        const conv1 = { _id: 'c1', lastMessageAt: '2026-01-01T10:00:00.000Z', lastMessage: { text: 'old' } };
        const conv2 = { _id: 'c2', lastMessageAt: '2026-01-01T11:00:00.000Z', lastMessage: { text: 'newer' } };

        let state = messageReducer(undefined, {
            type: 'CONVERSATIONS_FETCH_SUCCESS',
            data: { conversations: [conv1, conv2] }
        });
        assert.deepEqual(state.conversations.map((c) => c._id), ['c2', 'c1']);

        state = messageReducer(state, {
            type: 'MESSAGES_FETCH_SUCCESS',
            conversationId: 'c1',
            appendOlder: false,
            data: {
                messages: [
                    { _id: 'm2', content: 'second' },
                    { _id: 'm3', content: 'third' }
                ],
                pagination: { hasMore: true, nextCursor: 'cur_2' }
            }
        });

        // Append older with overlapping m2 -> deduplicated and prepended in chronological order
        state = messageReducer(state, {
            type: 'MESSAGES_FETCH_SUCCESS',
            conversationId: 'c1',
            appendOlder: true,
            data: {
                messages: [
                    { _id: 'm1', content: 'first' },
                    { _id: 'm2', content: 'second' }
                ],
                pagination: { hasMore: false, nextCursor: null }
            }
        });
        assert.deepEqual(
            state.messagesByConversationId.c1.items.map((m) => m._id),
            ['m1', 'm2', 'm3']
        );

        // Sending message updates bucket and promotes c1 above c2
        state = messageReducer(state, {
            type: 'MESSAGE_SEND_SUCCESS',
            conversationId: 'c1',
            data: {
                message: { _id: 'm4', content: 'fourth' },
                conversation: {
                    _id: 'c1',
                    lastMessageAt: '2026-01-01T12:00:00.000Z',
                    lastMessage: { text: 'fourth' }
                }
            }
        });
        assert.deepEqual(
            state.messagesByConversationId.c1.items.map((m) => m._id),
            ['m1', 'm2', 'm3', 'm4']
        );
        assert.deepEqual(state.conversations.map((c) => c._id), ['c1', 'c2']);

        // LOG_OUT resets state
        const afterLogout = messageReducer(state, { type: 'LOG_OUT' });
        assert.deepEqual(afterLogout.conversations, []);
        assert.deepEqual(afterLogout.messagesByConversationId, {});
        assert.equal(afterLogout.selectedConversationId, null);

        // AUTH_SUCCESS (user switch) resets state
        const afterSwitch = messageReducer(state, { type: 'AUTH_SUCCESS', data: { user: { _id: 'u2' } } });
        assert.deepEqual(afterSwitch.conversations, []);
        assert.deepEqual(afterSwitch.messagesByConversationId, {});
    });
});

function installInMemoryNotificationsStore() {
    const store = [];
    const origFindOneAndUpdate = NotificationModel.findOneAndUpdate;
    const origFindOne = NotificationModel.findOne;
    const origFind = NotificationModel.find;
    const origFindById = NotificationModel.findById;
    const origCountDocuments = NotificationModel.countDocuments;
    const origSave = NotificationModel.prototype.save;

    const matches = (doc, filter = {}) => {
        for (const [k, v] of Object.entries(filter)) {
            if (String(doc[k] ?? '') !== String(v ?? '')) return false;
        }
        return true;
    };

    NotificationModel.findOneAndUpdate = async (filter, update) => {
        let existing = store.find((d) => matches(d, filter));
        if (!existing && update?.$setOnInsert) {
            const now = new Date(Date.now() + (store.length + 1) * 10);
            existing = {
                _id: makeObjectId(`e000${store.length + 1}`),
                ...update.$setOnInsert,
                createdAt: now,
                updatedAt: now,
                async updateOne(u) {
                    if (u?.$set) Object.assign(this, u.$set);
                }
            };
            store.push(existing);
        }
        return existing;
    };

    NotificationModel.findOne = async (filter) => store.find((d) => matches(d, filter)) || null;
    NotificationModel.find = async (filter) => store.filter((d) => matches(d, filter));
    NotificationModel.findById = async (id) =>
        store.find((d) => String(d._id) === String(id)) || null;
    NotificationModel.countDocuments = async (filter) =>
        store.filter((d) => matches(d, filter)).length;
    NotificationModel.prototype.save = async function () {
        const now = new Date(Date.now() + (store.length + 1) * 10);
        if (!this._id) this._id = makeObjectId(`e000${store.length + 1}`);
        const record = {
            _id: this._id,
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
        store.push(record);
        return record;
    };

    return {
        store,
        restore() {
            NotificationModel.findOneAndUpdate = origFindOneAndUpdate;
            NotificationModel.findOne = origFindOne;
            NotificationModel.find = origFind;
            NotificationModel.findById = origFindById;
            NotificationModel.countDocuments = origCountDocuments;
            NotificationModel.prototype.save = origSave;
        }
    };
}

describe('Module 5.1 + Module 4 Integration: Message Notifications', () => {
    const zeelId = makeObjectId('9101');
    const mahiId = makeObjectId('9202');
    const outsiderId = makeObjectId('9303');

    const notifUsers = () => [
        {
            _id: zeelId,
            firstname: 'Zeel',
            lastname: 'Patel',
            username: 'zeel_p',
            profilePicture: 'zeel.png',
            email: 'zeel@private.test',
            password: 'secret'
        },
        {
            _id: mahiId,
            firstname: 'Mahi',
            lastname: 'Shah',
            username: 'mahi_s',
            profilePicture: 'mahi.png',
            email: 'mahi@private.test',
            password: 'secret2'
        },
        {
            _id: outsiderId,
            firstname: 'Other',
            lastname: 'Person',
            username: 'other_p'
        }
    ];

    test('NotificationModel schema supports message type + conversationId + messageId alongside like/comment/reply/follow', () => {
        assert.ok(NOTIFICATION_TYPES.includes('message'));
        const doc = new NotificationModel({
            recipientId: zeelId,
            senderId: mahiId,
            type: 'message',
            conversationId: makeObjectId('c91'),
            messageId: makeObjectId('d91'),
            message: 'sent you a message: "Hello!"'
        });
        assert.equal(doc.validateSync(), undefined);
    });

    test('sendMessage notifies Zeel once per message, never notifies Mahi or failed requests, deduplicates retries, updates unread count, and marks read', async () => {
        const msgHarness = installInMemoryMessaging({ users: notifUsers() });
        const notifHarness = installInMemoryNotificationsStore();
        try {
            const convRes = createMockRes();
            await createOrGetConversation({ userId: mahiId, body: { recipientId: zeelId } }, convRes);
            assert.equal(convRes.statusCode, 201);
            const convId = convRes.data.conversation._id;

            // 1. Failed send (empty content / non-participant) must NOT create any notification
            const failEmpty = createMockRes();
            await sendMessage(
                { userId: mahiId, params: { conversationId: convId }, body: { content: '   ' } },
                failEmpty
            );
            assert.equal(failEmpty.statusCode, 400);

            const failOutsider = createMockRes();
            await sendMessage(
                { userId: outsiderId, params: { conversationId: convId }, body: { content: 'intrude' } },
                failOutsider
            );
            assert.equal(failOutsider.statusCode, 403);
            assert.equal(notifHarness.store.length, 0);

            // 2. Mahi sends first message -> Zeel receives 1 notification, Mahi receives 0
            const send1 = createMockRes();
            await sendMessage(
                {
                    userId: mahiId,
                    params: { conversationId: convId },
                    body: { content: 'Hey Zeel, are you free for coffee later?' }
                },
                send1
            );
            assert.equal(send1.statusCode, 201);
            const msg1Id = String(send1.data.message._id);
            assert.equal(notifHarness.store.length, 1);
            assert.equal(notifHarness.store[0].recipientId, zeelId);
            assert.equal(notifHarness.store[0].senderId, mahiId);
            assert.equal(notifHarness.store[0].type, 'message');
            assert.equal(notifHarness.store[0].conversationId, convId);
            assert.equal(notifHarness.store[0].messageId, msg1Id);
            assert.equal(notifHarness.store[0].isRead, false);

            // Mahi's unread count remains 0
            const mahiUnread = createMockRes();
            await getUnreadCount({ userId: mahiId }, mahiUnread);
            assert.equal(mahiUnread.data.unreadCount, 0);

            // Zeel's unread count is 1 and notification payload has Mahi's public info without sensitive fields
            const zeelUnread1 = createMockRes();
            await getUnreadCount({ userId: zeelId }, zeelUnread1);
            assert.equal(zeelUnread1.data.unreadCount, 1);

            // 3. Re-running notification creation for exact same messageId is idempotent (no duplicate)
            await upsertEventNotification({
                recipientId: zeelId,
                senderId: mahiId,
                type: 'message',
                conversationId: convId,
                messageId: msg1Id,
                message: 'duplicate retry'
            });
            assert.equal(notifHarness.store.length, 1);

            // 4. Mahi sends a second, long (>60 chars) message -> distinct 2nd notification with truncated preview
            const longText = 'A'.repeat(120);
            const send2 = createMockRes();
            await sendMessage(
                { userId: mahiId, params: { conversationId: convId }, body: { content: longText } },
                send2
            );
            assert.equal(send2.statusCode, 201);
            assert.equal(notifHarness.store.length, 2);

            const zeelList = createMockRes();
            await getNotifications({ userId: zeelId, query: { limit: '10' } }, zeelList);
            assert.equal(zeelList.statusCode, 200);
            assert.equal(zeelList.data.unreadCount, 2);
            const [latestNotif] = zeelList.data.notifications;
            assert.equal(latestNotif.type, 'message');
            assert.equal(latestNotif.conversationId, convId);
            assert.equal(latestNotif.sender.username, 'mahi_s');
            assert.equal(latestNotif.sender.password, undefined);
            assert.equal(latestNotif.sender.email, undefined);
            assert.ok(!latestNotif.message.includes(longText)); // Full long message not exposed
            assert.ok(latestNotif.message.startsWith('sent you a message:'));

            // 5. Mark one notification as read -> unread count decrements to 1
            const readRes = createMockRes();
            await markNotificationRead(
                { userId: zeelId, params: { id: latestNotif._id } },
                readRes
            );
            assert.equal(readRes.statusCode, 200);
            assert.equal(readRes.data.notification.isRead, true);
            assert.equal(readRes.data.unreadCount, 1);
        } finally {
            notifHarness.restore();
            msgHarness.restore();
        }
    });
});
