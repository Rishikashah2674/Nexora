import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import ConversationModel from '../Models/conversationModel.js';
import MessageModel from '../Models/messageModel.js';
import NotificationModel from '../Models/notificationModel.js';
import UserModel from '../Models/userModel.js';
import {
    deleteMessage,
    messageRateLimiter,
    resetMessageRateLimitsForTests
} from '../Controllers/MessageController.js';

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

describe('Module 5.5: Concurrency, Notification Scrubbing & Rate Limiting', () => {
    const mahiId = makeObjectId('8111');
    const zeelId = makeObjectId('8222');
    const convId = makeObjectId('c801');

    test('concurrent deleteMessage executes atomically once, scrubs notification preview, and never overwrites newer lastMessage', async () => {
        const origUserFind = UserModel.find;
        const origConvFindById = ConversationModel.findById;
        const origConvFindByIdAndUpdate = ConversationModel.findByIdAndUpdate;
        const origMsgFindById = MessageModel.findById;
        const origMsgFind = MessageModel.find;
        const origMsgFindOneAndUpdate = MessageModel.findOneAndUpdate;
        const origNotifUpdateMany = NotificationModel.updateMany;

        const msg1Time = new Date('2026-01-20T10:00:00.000Z');
        const msg2Time = new Date('2026-01-20T10:05:00.000Z');
        const msg1Id = makeObjectId('d801');
        const msg2Id = makeObjectId('d802');

        const messages = [
            {
                _id: msg1Id,
                conversationId: convId,
                senderId: mahiId,
                content: 'Secret msg',
                messageType: 'text',
                isDeleted: false,
                deletedAt: null,
                createdAt: msg1Time
            },
            {
                _id: msg2Id,
                conversationId: convId,
                senderId: zeelId,
                content: 'Newer reply from Zeel',
                messageType: 'text',
                isDeleted: false,
                deletedAt: null,
                createdAt: msg2Time
            }
        ];

        const conversation = {
            _id: convId,
            participants: [mahiId, zeelId],
            lastMessage: {
                text: 'Newer reply from Zeel',
                senderId: zeelId,
                createdAt: msg2Time,
                messageType: 'text',
                isDeleted: false
            },
            lastMessageAt: msg2Time
        };

        const notifications = [
            {
                _id: makeObjectId('e801'),
                recipientId: zeelId,
                senderId: mahiId,
                type: 'message',
                conversationId: convId,
                messageId: msg1Id,
                message: 'sent you a message: "Secret msg"'
            }
        ];

        let atomicDeletesCount = 0;

        UserModel.find = async () => [
            { _id: mahiId, firstname: 'Mahi', lastname: 'Shah', username: 'mahi_s' },
            { _id: zeelId, firstname: 'Zeel', lastname: 'Patel', username: 'zeel_p' }
        ];
        ConversationModel.findById = async (id) => (String(id) === convId ? conversation : null);
        ConversationModel.findByIdAndUpdate = async (_id, update) => {
            Object.assign(conversation, update.$set);
            return conversation;
        };
        MessageModel.findById = async (id) => messages.find((m) => String(m._id) === String(id)) || null;
        MessageModel.find = () => ({ sort: async () => messages.slice() });
        MessageModel.findOneAndUpdate = async (filter, update) => {
            const target = messages.find(
                (m) =>
                    String(m._id) === String(filter._id) &&
                    String(m.senderId) === String(filter.senderId) &&
                    !m.isDeleted
            );
            if (!target) return null;
            atomicDeletesCount += 1;
            Object.assign(target, update.$set);
            return target;
        };
        NotificationModel.updateMany = async (filter, update) => {
            let count = 0;
            for (const n of notifications) {
                if (String(n.messageId) === String(filter.messageId) && n.type === filter.type) {
                    Object.assign(n, update.$set);
                    count += 1;
                }
            }
            return { modifiedCount: count };
        };

        try {
            // Fire two concurrent deletes for msg1
            const res1 = createMockRes();
            const res2 = createMockRes();
            await Promise.all([
                deleteMessage({ userId: mahiId, params: { messageId: msg1Id } }, res1),
                deleteMessage({ userId: mahiId, params: { messageId: msg1Id } }, res2)
            ]);

            assert.equal(res1.statusCode, 200);
            assert.equal(res2.statusCode, 200);
            assert.equal(atomicDeletesCount, 1); // Executed atomically once
            assert.equal(messages[0].isDeleted, true);
            assert.equal(messages[0].content, '');
            // Deleted msg1's notification preview was scrubbed
            assert.equal(notifications[0].message, 'deleted a message');
            // Newer conversation lastMessage MUST remain intact
            assert.equal(conversation.lastMessage.text, 'Newer reply from Zeel');
        } finally {
            UserModel.find = origUserFind;
            ConversationModel.findById = origConvFindById;
            ConversationModel.findByIdAndUpdate = origConvFindByIdAndUpdate;
            MessageModel.findById = origMsgFindById;
            MessageModel.find = origMsgFind;
            MessageModel.findOneAndUpdate = origMsgFindOneAndUpdate;
            NotificationModel.updateMany = origNotifUpdateMany;
        }
    });

    test('messageRateLimiter allows normal traffic and blocks excessive flood with 429', () => {
        resetMessageRateLimitsForTests();
        try {
            let nextCalls = 0;
            for (let i = 0; i < 30; i += 1) {
                const res = createMockRes();
                messageRateLimiter({ userId: mahiId }, res, () => {
                    nextCalls += 1;
                });
            }
            assert.equal(nextCalls, 30);

            const blockedRes = createMockRes();
            let blockedNextCalled = false;
            messageRateLimiter({ userId: mahiId }, blockedRes, () => {
                blockedNextCalled = true;
            });
            assert.equal(blockedNextCalled, false);
            assert.equal(blockedRes.statusCode, 429);
        } finally {
            resetMessageRateLimitsForTests();
        }
    });
});
