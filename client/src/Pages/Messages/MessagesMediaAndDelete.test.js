import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { legacy_createStore as createStore, applyMiddleware } from 'redux';
import thunk from 'redux-thunk';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { reducers } from '../../reducers';
import Messages from './Messages';
import * as MessageRequest from '../../api/MessageRequest';
import * as NotificationRequest from '../../api/NotificationRequest';

jest.mock('../../api/ApiClient', () => ({
    __esModule: true,
    default: {
        get: jest.fn(),
        post: jest.fn(),
        put: jest.fn(),
        delete: jest.fn()
    }
}));

jest.mock('../../api/MessageRequest', () => ({
    createOrGetConversation: jest.fn(),
    getConversations: jest.fn(),
    getConversationById: jest.fn(),
    getMessages: jest.fn(),
    sendMessage: jest.fn(),
    sendImageMessage: jest.fn(),
    markConversationRead: jest.fn(),
    deleteMessage: jest.fn(),
    fetchChatMediaBlob: jest.fn()
}));

jest.mock('../../api/NotificationRequest', () => ({
    getNotifications: jest.fn(),
    getUnreadNotificationCount: jest.fn()
}));

const mahiUser = {
    _id: 'mahi_202',
    firstname: 'Mahi',
    lastname: 'Shah',
    username: 'mahi_s',
    profilePicture: 'mahi.png'
};

const zeelUser = {
    _id: 'zeel_101',
    firstname: 'Zeel',
    lastname: 'Patel',
    username: 'zeel_p',
    profilePicture: 'zeel.png'
};

function createTestStore() {
    return createStore(
        reducers,
        {
            authReducer: {
                authData: { user: mahiUser, token: 'mahi-jwt' },
                loading: false,
                error: false
            }
        },
        applyMiddleware(thunk)
    );
}

describe('Module 5.3 Frontend: Image Sharing & Delete for Everyone', () => {
    const origCreateObjectURL = global.URL.createObjectURL;
    const origRevokeObjectURL = global.URL.revokeObjectURL;

    beforeAll(() => {
        window.HTMLElement.prototype.scrollIntoView = jest.fn();
        global.URL.createObjectURL = jest.fn(() => 'blob:http://localhost/chat-preview-1');
        global.URL.revokeObjectURL = jest.fn();
    });

    afterAll(() => {
        global.URL.createObjectURL = origCreateObjectURL;
        global.URL.revokeObjectURL = origRevokeObjectURL;
    });

    beforeEach(() => {
        jest.clearAllMocks();
        global.URL.createObjectURL = jest.fn(() => 'blob:http://localhost/chat-preview-1');
        global.URL.revokeObjectURL = jest.fn();
        NotificationRequest.getUnreadNotificationCount.mockResolvedValue({ data: { unreadCount: 0 } });
        NotificationRequest.getNotifications.mockResolvedValue({ data: { notifications: [] } });
        MessageRequest.markConversationRead.mockResolvedValue({ data: { updatedIds: [] } });
        MessageRequest.fetchChatMediaBlob.mockResolvedValue({ data: new Blob(['img']) });
    });

    test('validates file format and size, previews & cancels image, and sends image message with lightbox view', async () => {
        const conv = {
            _id: 'conv_53_img',
            participants: [mahiUser._id, zeelUser._id],
            otherParticipant: zeelUser,
            lastMessage: { text: '', senderId: null, createdAt: null, messageType: 'text', isDeleted: false },
            lastMessageAt: '2026-01-20T10:00:00.000Z',
            unreadCount: 0
        };

        MessageRequest.getConversations.mockResolvedValue({ data: { conversations: [conv] } });
        MessageRequest.getConversationById.mockResolvedValue({ data: { conversation: conv } });
        MessageRequest.getMessages.mockResolvedValue({
            data: { messages: [], pagination: { hasMore: false, nextCursor: null } }
        });
        MessageRequest.sendImageMessage.mockImplementation((_convId, _fd, configOrProgress) => {
            const onProgress =
                typeof configOrProgress === 'function'
                    ? configOrProgress
                    : configOrProgress?.onUploadProgress;
            if (onProgress) onProgress({ loaded: 50, total: 100 });
            return Promise.resolve({
                data: {
                    message: {
                        _id: 'img_msg_1',
                        conversationId: conv._id,
                        senderId: mahiUser._id,
                        content: 'Beach pic',
                        messageType: 'image',
                        media: {
                            filename: 'nexora-chat-1700000-abcdef1234567890.png',
                            mimeType: 'image/png',
                            size: 1024,
                            url: `/message/${conv._id}/media/nexora-chat-1700000-abcdef1234567890.png`
                        },
                        isDeleted: false,
                        createdAt: '2026-01-20T10:05:00.000Z'
                    },
                    conversation: {
                        ...conv,
                        lastMessage: {
                            text: 'Photo: Beach pic',
                            senderId: mahiUser._id,
                            createdAt: '2026-01-20T10:05:00.000Z',
                            messageType: 'image',
                            isDeleted: false
                        },
                        lastMessageAt: '2026-01-20T10:05:00.000Z'
                    }
                }
            });
        });

        const store = createTestStore();
        render(
            <Provider store={store}>
                <MemoryRouter initialEntries={[`/messages/${conv._id}`]}>
                    <Routes>
                        <Route path="/messages/:conversationId" element={<Messages />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByLabelText('Attach image')).toBeInTheDocument();
        });

        const fileInput = screen.getByLabelText('Choose image file');

        // 1. Unsupported format blocked
        const badFile = new File(['hello'], 'doc.txt', { type: 'text/plain' });
        fireEvent.change(fileInput, { target: { files: [badFile] } });
        expect(screen.getByRole('alert')).toHaveTextContent(/Unsupported image format/i);

        // 2. Oversized image (> 5 MB) blocked
        const bigFile = new File(['x'], 'huge.png', { type: 'image/png' });
        Object.defineProperty(bigFile, 'size', { value: 5 * 1024 * 1024 + 50 });
        fireEvent.change(fileInput, { target: { files: [bigFile] } });
        expect(screen.getByRole('alert')).toHaveTextContent(/exceeds the 5 MB/i);

        // 3. Valid PNG shows preview and can be canceled
        const goodFile = new File(['png-bytes'], 'sunset.png', { type: 'image/png' });
        fireEvent.change(fileInput, { target: { files: [goodFile] } });
        expect(screen.getByAltText('Selected attachment preview')).toBeInTheDocument();
        expect(screen.getByText('sunset.png')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Remove selected image' }));
        expect(screen.queryByAltText('Selected attachment preview')).not.toBeInTheDocument();

        // 4. Select again, add caption, and send image message
        fireEvent.change(fileInput, { target: { files: [goodFile] } });
        const captionInput = screen.getByPlaceholderText(/Add a caption/i);
        fireEvent.change(captionInput, { target: { value: 'Beach pic' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

        await waitFor(() => {
            expect(MessageRequest.sendImageMessage).toHaveBeenCalledTimes(1);
            expect(MessageRequest.fetchChatMediaBlob).toHaveBeenCalledWith(
                `/message/${conv._id}/media/nexora-chat-1700000-abcdef1234567890.png`
            );
            expect(screen.getByRole('button', { name: /View full Image/i })).toBeInTheDocument();
        });
        expect(screen.getAllByText('Beach pic').length).toBeGreaterThanOrEqual(1);

        // 5. Clicking chat image opens full-size lightbox and Escape/Close dismisses it
        fireEvent.click(screen.getByRole('button', { name: /View full Image/i }));
        expect(screen.getByRole('dialog', { name: 'Image preview' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Close image preview' }));
        expect(screen.queryByRole('dialog', { name: 'Image preview' })).not.toBeInTheDocument();
    });

    test('supports Delete for Everyone, handles failed deletion cleanly, and updates on real-time SOCKET_MESSAGE_DELETED', async () => {
        const conv = {
            _id: 'conv_53_del',
            participants: [mahiUser._id, zeelUser._id],
            otherParticipant: zeelUser,
            lastMessage: { text: 'Message from Zeel', senderId: zeelUser._id, createdAt: '2026-01-20T10:02:00.000Z', messageType: 'text', isDeleted: false },
            lastMessageAt: '2026-01-20T10:02:00.000Z',
            unreadCount: 0
        };

        const myTextMsg = {
            _id: 'my_txt_1',
            conversationId: conv._id,
            senderId: mahiUser._id,
            content: 'Typo here',
            messageType: 'text',
            media: null,
            isDeleted: false,
            createdAt: '2026-01-20T10:01:00.000Z'
        };
        const peerTextMsg = {
            _id: 'peer_txt_2',
            conversationId: conv._id,
            senderId: zeelUser._id,
            content: 'Message from Zeel',
            messageType: 'text',
            media: null,
            isDeleted: false,
            createdAt: '2026-01-20T10:02:00.000Z'
        };

        MessageRequest.getConversations.mockResolvedValue({ data: { conversations: [conv] } });
        MessageRequest.getConversationById.mockResolvedValue({ data: { conversation: conv } });
        MessageRequest.getMessages.mockResolvedValue({
            data: { messages: [myTextMsg, peerTextMsg], pagination: { hasMore: false, nextCursor: null } }
        });
        MessageRequest.deleteMessage
            .mockRejectedValueOnce({ response: { data: { message: 'Temporary server error' } } })
            .mockResolvedValueOnce({
                data: {
                    message: { ...myTextMsg, isDeleted: true, deletedAt: '2026-01-20T10:03:00.000Z', content: '', media: null },
                    conversation: conv
                }
            });

        const store = createTestStore();
        render(
            <Provider store={store}>
                <MemoryRouter initialEntries={[`/messages/${conv._id}`]}>
                    <Routes>
                        <Route path="/messages/:conversationId" element={<Messages />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByText('Typo here')).toBeInTheDocument();
        });

        // Only sender's message has the Delete button (Zeel's message has none)
        const deleteButtons = screen.getAllByRole('button', { name: 'Delete message' });
        expect(deleteButtons).toHaveLength(1);

        // Failed delete preserves original message and surfaces error alert
        fireEvent.click(deleteButtons[0]);
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        await waitFor(() => {
            expect(screen.getByRole('alert')).toHaveTextContent('Temporary server error');
        });
        expect(screen.getByText('Typo here')).toBeInTheDocument();

        // Successful Delete for Everyone replaces message with placeholder and scrubs text
        const retryDeleteBtn = await screen.findByRole('button', { name: 'Delete message' });
        fireEvent.click(retryDeleteBtn);
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        await waitFor(() => {
            expect(screen.queryByText('Typo here')).not.toBeInTheDocument();
            expect(screen.getByText('This message was deleted')).toBeInTheDocument();
        });

        // Real-time deletion from peer updates UI immediately
        act(() => {
            store.dispatch({
                type: 'SOCKET_MESSAGE_DELETED',
                conversationId: conv._id,
                message: {
                    ...peerTextMsg,
                    isDeleted: true,
                    deletedAt: '2026-01-20T10:04:00.000Z',
                    content: '',
                    media: null
                },
                conversation: {
                    ...conv,
                    lastMessage: {
                        text: 'This message was deleted',
                        senderId: zeelUser._id,
                        createdAt: peerTextMsg.createdAt,
                        messageType: 'text',
                        isDeleted: true
                    }
                }
            });
        });

        expect(screen.getAllByText('This message was deleted').length).toBeGreaterThanOrEqual(2);
    });
});
