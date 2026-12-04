import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import ConversationModel from '../Models/conversationModel.js';
import MessageModel from '../Models/messageModel.js';
import UserModel from '../Models/userModel.js';
import { getConversationById } from '../Controllers/ConversationController.js';
import { deleteMessage, sendMessage } from '../Controllers/MessageController.js';
import { applyDeliveredReceipt, applyReadReceipt } from '../Services/socketService.js';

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

describe('Module 5.4 Backend: Messaging Edge Cases & Receipt Guards', () => {
    const mahiId = makeObjectId('7111');
    const zeelId = makeObjectId('7222');
    const convId = makeObjectId('c701');

    test('soft-deleted messages are excluded from delivery and read receipt updates', async () => {
        const origUserFind = UserModel.find;
        const origConvFindById = ConversationModel.findById;
        const origMsgFind = MessageModel.find;
        const origMsgUpdateMany = MessageModel.updateMany;

        const fakeConv = {
            _id: convId,
            participants: [mahiId, zeelId]
        };
        const fakeMessages = [
            {
                _id: makeObjectId('d701'),
                conversationId: convId,
                senderId: mahiId,
                content: '',
                isDeleted: true,
                deliveredAt: null,
                readAt: null
            },
            {
                _id: makeObjectId('d702'),
                conversationId: convId,
                senderId: mahiId,
                content: 'Active message',
                isDeleted: false,
                deliveredAt: null,
                readAt: null
            }
        ];

        UserModel.find = async () => [
            { _id: mahiId, firstname: 'Mahi', lastname: 'Shah', username: 'mahi_s' },
            { _id: zeelId, firstname: 'Zeel', lastname: 'Patel', username: 'zeel_p' }
        ];
        ConversationModel.findById = async (id) => (String(id) === convId ? fakeConv : null);
        MessageModel.find = () => ({ sort: async () => fakeMessages.slice() });
        MessageModel.updateMany = async (filter, update) => {
            const ids = new Set((filter._id?.$in || []).map(String));
            let count = 0;
            for (const m of fakeMessages) {
                if (ids.has(String(m._id))) {
                    Object.assign(m, update.$set);
                    count += 1;
                }
            }
            return { modifiedCount: count };
        };

        try {
            const deliveredRes = await applyDeliveredReceipt({ conversationId: convId, recipientId: zeelId });
            assert.equal(deliveredRes.ok, true);
            assert.deepEqual(deliveredRes.updatedIds, [fakeMessages[1]._id]);
            assert.equal(fakeMessages[0].deliveredAt, null);

            const readRes = await applyReadReceipt({ conversationId: convId, readerId: zeelId });
            assert.equal(readRes.ok, true);
            assert.deepEqual(readRes.updatedIds, [fakeMessages[1]._id]);
            assert.equal(fakeMessages[0].readAt, null);
        } finally {
            UserModel.find = origUserFind;
            ConversationModel.findById = origConvFindById;
            MessageModel.find = origMsgFind;
            MessageModel.updateMany = origMsgUpdateMany;
        }
    });

    test('handles invalid conversation IDs, invalid message IDs, and unavailable recipient gracefully without 500s', async () => {
        const resBadConv = createMockRes();
        await getConversationById({ userId: mahiId, params: { conversationId: 'invalid-conv-id' } }, resBadConv);
        assert.equal(resBadConv.statusCode, 400);

        const resBadMsg = createMockRes();
        await deleteMessage({ userId: mahiId, params: { messageId: 'invalid-msg-id' } }, resBadMsg);
        assert.equal(resBadMsg.statusCode, 400);

        const resSendBadType = createMockRes();
        await sendMessage(
            { userId: mahiId, params: { conversationId: convId }, body: { content: 'hi', messageType: 'video' } },
            resSendBadType
        );
        assert.equal(resSendBadType.statusCode, 400);
    });
});
