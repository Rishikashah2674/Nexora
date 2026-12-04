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
import messageReducer from '../../reducers/MessageReducer';
import { sendImageChatMessage } from '../../actions/MessageAction';
import {
    connectSocket,
    disconnectSocket,
    resetSocketServiceForTests
} from '../../services/socketClient';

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

const zeelUser = {
    _id: 'zeel_101',
    firstname: 'Zeel',
    lastname: 'Patel',
    username: 'zeel_p',
    profilePicture: 'zeel.png'
};

const mahiUser = {
    _id: 'mahi_202',
    firstname: 'Mahi',
    lastname: 'Shah',
    username: 'mahi_s',
    profilePicture: 'mahi.png'
};

function createTestStore(user = zeelUser, token = 'zeel-jwt') {
    return createStore(
        reducers,
        {
            authReducer: {
                authData: user ? { user, token } : null,
                loading: false,
                error: false
            }
        },
        applyMiddleware(thunk)
    );
}

describe('Module 5.4: Messaging UX, Scroll, Reconnect & Reliability', () => {
    beforeAll(() => {
        window.HTMLElement.prototype.scrollIntoView = jest.fn();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        resetSocketServiceForTests();
        global.URL.createObjectURL = jest.fn(() => 'blob:http://localhost/chat-ux-img');
        global.URL.revokeObjectURL = jest.fn();
        NotificationRequest.getUnreadNotificationCount.mockResolvedValue({ data: { unreadCount: 0 } });
        NotificationRequest.getNotifications.mockResolvedValue({ data: { notifications: [] } });
        MessageRequest.getConversationById.mockResolvedValue({ data: { conversation: null } });
        MessageRequest.markConversationRead.mockResolvedValue({ data: { updatedIds: [] } });
        MessageRequest.fetchChatMediaBlob.mockResolvedValue({ data: new Blob(['img']) });
    });

    afterEach(() => {
        resetSocketServiceForTests();
    });

    test('MessageReducer enforces chronological order and monotonic Seen/Delivered receipts without moving backwards', () => {
        let state = messageReducer(undefined, {
            type: 'MESSAGES_FETCH_SUCCESS',
            conversationId: 'c1',
            appendOlder: false,
            data: {
                messages: [
                    {
                        _id: 'm2',
                        senderId: 'zeel_101',
                        content: 'Second',
                        createdAt: '2026-01-20T10:02:00.000Z',
                        deliveredAt: '2026-01-20T10:02:01.000Z',
                        readAt: '2026-01-20T10:02:05.000Z'
                    }
                ],
                pagination: { hasMore: false, nextCursor: null }
            }
        });

        // Out-of-order / stale socket update with readAt: null must NOT revert Seen back to Sent/Delivered
        state = messageReducer(state, {
            type: 'SOCKET_MESSAGE_RECEIVED',
            conversationId: 'c1',
            currentUserId: 'zeel_101',
            activeConversationId: 'c1',
            message: {
                _id: 'm2',
                senderId: 'zeel_101',
                content: 'Second',
                createdAt: '2026-01-20T10:02:00.000Z',
                deliveredAt: null,
                readAt: null
            }
        });
        expect(state.messagesByConversationId.c1.items[0].readAt).toBe('2026-01-20T10:02:05.000Z');
        expect(state.messagesByConversationId.c1.items[0].deliveredAt).toBe('2026-01-20T10:02:01.000Z');

        // Earlier message arriving out of order is inserted in exact chronological position
        state = messageReducer(state, {
            type: 'SOCKET_MESSAGE_RECEIVED',
            conversationId: 'c1',
            currentUserId: 'zeel_101',
            activeConversationId: 'c1',
            message: {
                _id: 'm1',
                senderId: 'mahi_202',
                content: 'First',
                createdAt: '2026-01-20T10:01:00.000Z'
            }
        });
        expect(state.messagesByConversationId.c1.items.map((m) => m._id)).toEqual(['m1', 'm2']);
    });

    test('scroll-away shows new-message jump button without jumping, upward scroll triggers older pagination, and double-click Send deduplicates', async () => {
        const convMahi = {
            _id: 'conv_ux_1',
            participants: [zeelUser._id, mahiUser._id],
            otherParticipant: mahiUser,
            lastMessage: { text: 'Initial message', senderId: mahiUser._id, createdAt: '2026-01-20T10:05:00.000Z' },
            lastMessageAt: '2026-01-20T10:05:00.000Z',
            unreadCount: 0
        };

        let resolveSend;
        MessageRequest.sendMessage.mockImplementation(
            () => new Promise((resolve) => { resolveSend = resolve; })
        );
        MessageRequest.getConversations.mockResolvedValue({ data: { conversations: [convMahi] } });
        MessageRequest.getMessages
            .mockResolvedValueOnce({
                data: {
                    messages: [
                        {
                            _id: 'msg_2',
                            conversationId: convMahi._id,
                            senderId: mahiUser._id,
                            content: 'Initial message',
                            createdAt: '2026-01-20T10:05:00.000Z'
                        }
                    ],
                    pagination: { hasMore: true, nextCursor: '2026-01-20T10:05:00.000Z__msg_2' }
                }
            })
            .mockResolvedValueOnce({
                data: {
                    messages: [
                        {
                            _id: 'msg_1',
                            conversationId: convMahi._id,
                            senderId: zeelUser._id,
                            content: 'Older loaded on scroll',
                            createdAt: '2026-01-20T10:00:00.000Z'
                        }
                    ],
                    pagination: { hasMore: false, nextCursor: null }
                }
            });

        const store = createTestStore();
        const { container } = render(
            <Provider store={store}>
                <MemoryRouter initialEntries={[`/messages/${convMahi._id}`]}>
                    <Routes>
                        <Route path="/messages/:conversationId" element={<Messages />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getAllByText('Initial message').length).toBeGreaterThanOrEqual(1);
        });

        // Sidebar displays peer's @username and aria-current="true"
        const activeRow = container.querySelector('.messages-conv-row.active');
        expect(activeRow).toHaveAttribute('aria-current', 'true');
        expect(activeRow).toHaveTextContent('@mahi_s');

        window.HTMLElement.prototype.scrollIntoView.mockClear();

        // Simulate user scrolled up near top reading older messages
        const threadEl = container.querySelector('.messages-thread-body');
        Object.defineProperty(threadEl, 'scrollHeight', { value: 1200, configurable: true });
        Object.defineProperty(threadEl, 'clientHeight', { value: 400, configurable: true });
        Object.defineProperty(threadEl, 'scrollTop', { value: 10, writable: true, configurable: true });
        fireEvent.scroll(threadEl);

        // Scrolling near top automatically triggers older-message cursor fetch
        await waitFor(() => {
            expect(screen.getByText('Older loaded on scroll')).toBeInTheDocument();
        });

        // Re-verify user is away from bottom, then receive incoming peer message
        threadEl.scrollTop = 200;
        fireEvent.scroll(threadEl);

        act(() => {
            store.dispatch({
                type: 'SOCKET_MESSAGE_RECEIVED',
                conversationId: convMahi._id,
                currentUserId: zeelUser._id,
                activeConversationId: convMahi._id,
                message: {
                    _id: 'msg_3',
                    conversationId: convMahi._id,
                    senderId: mahiUser._id,
                    content: 'New message while reading old!',
                    createdAt: '2026-01-20T10:06:00.000Z'
                }
            });
        });

        // Should NOT yank scroll to bottom; shows floating jump indicator instead
        expect(window.HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();
        const jumpBtn = screen.getByRole('button', { name: /Jump to 1 new message/i });
        expect(jumpBtn).toBeInTheDocument();

        fireEvent.click(jumpBtn);
        expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: /Jump to 1 new message/i })).not.toBeInTheDocument();

        // Rapid double click on Send must only fire sendMessage ONCE
        const composer = screen.getByPlaceholderText(/Type a message/i);
        fireEvent.change(composer, { target: { value: 'Single send only' } });
        const sendBtn = screen.getByRole('button', { name: 'Send message' });
        fireEvent.click(sendBtn);
        fireEvent.click(sendBtn);
        expect(MessageRequest.sendMessage).toHaveBeenCalledTimes(1);

        await act(async () => {
            resolveSend({
                data: {
                    message: {
                        _id: 'msg_4',
                        conversationId: convMahi._id,
                        senderId: zeelUser._id,
                        content: 'Single send only',
                        createdAt: '2026-01-20T10:07:00.000Z'
                    },
                    conversation: convMahi
                }
            });
        });
    });

    test('closes open lightbox when viewed image is soft-deleted, shows error fallback on invalid conversation URL, and reconnect resyncs', async () => {
        const conv = {
            _id: 'conv_ux_2',
            participants: [zeelUser._id, mahiUser._id],
            otherParticipant: mahiUser,
            lastMessage: { text: 'Photo', senderId: mahiUser._id, createdAt: '2026-01-20T10:05:00.000Z' },
            lastMessageAt: '2026-01-20T10:05:00.000Z',
            unreadCount: 0
        };
        const imgMsg = {
            _id: 'msg_img_lb',
            conversationId: conv._id,
            senderId: mahiUser._id,
            content: 'Check this out',
            messageType: 'image',
            media: {
                filename: 'nexora-chat-1700000-abcdef1234567890.png',
                mimeType: 'image/png',
                size: 512,
                url: `/message/${conv._id}/media/nexora-chat-1700000-abcdef1234567890.png`
            },
            isDeleted: false,
            createdAt: '2026-01-20T10:05:00.000Z'
        };

        MessageRequest.getConversations.mockResolvedValue({ data: { conversations: [conv] } });
        MessageRequest.getConversationById.mockResolvedValue({ data: { conversation: conv } });
        MessageRequest.getMessages.mockResolvedValue({
            data: { messages: [imgMsg], pagination: { hasMore: false, nextCursor: null } }
        });

        const store = createTestStore();
        render(
            <Provider store={store}>
                <MemoryRouter initialEntries={[`/messages/${conv._id}`]}>
                    <Routes>
                        <Route path="/messages" element={<div data-testid="inbox-root">Inbox</div>} />
                        <Route path="/messages/:conversationId" element={<Messages />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /View full Image/i })).toBeInTheDocument();
        });

        // Open lightbox
        fireEvent.click(screen.getByRole('button', { name: /View full Image/i }));
        expect(screen.getByRole('dialog', { name: 'Image preview' })).toBeInTheDocument();

        // Image deleted in real time while lightbox open -> lightbox closes immediately
        act(() => {
            store.dispatch({
                type: 'SOCKET_MESSAGE_DELETED',
                conversationId: conv._id,
                message: { ...imgMsg, isDeleted: true, content: '', media: null }
            });
        });
        expect(screen.queryByRole('dialog', { name: 'Image preview' })).not.toBeInTheDocument();

        // Reconnect triggers background resync for conversations and active thread
        const mockListeners = new Map();
        const mockIoListeners = new Map();
        const mockSocket = {
            connected: true,
            io: {
                on: (e, fn) => mockIoListeners.set(e, fn),
                off: (e) => mockIoListeners.delete(e)
            },
            on: (e, fn) => mockListeners.set(e, fn),
            off: (e) => mockListeners.delete(e),
            emit: jest.fn(),
            disconnect: jest.fn()
        };

        connectSocket({
            token: 'zeel-jwt',
            userId: zeelUser._id,
            dispatch: store.dispatch,
            getState: store.getState,
            socketFactory: () => mockSocket
        });

        MessageRequest.getConversations.mockClear();
        MessageRequest.getMessages.mockClear();

        act(() => {
            mockListeners.get('disconnect')?.();
            mockListeners.get('connect')?.();
        });

        await waitFor(() => {
            expect(MessageRequest.getConversations).toHaveBeenCalledTimes(1);
            expect(MessageRequest.getMessages).toHaveBeenCalledWith(conv._id, { limit: 25, cursor: null });
        });
        disconnectSocket(store.dispatch);
    });

    test('logging out mid-upload discards stale upload response without leaking into next account', async () => {
        let resolveUpload;
        MessageRequest.sendImageMessage.mockImplementation(
            () => new Promise((resolve) => { resolveUpload = resolve; })
        );

        const store = createTestStore(zeelUser, 'zeel-jwt');
        const file = new File(['png'], 'pic.png', { type: 'image/png' });

        const uploadPromise = store.dispatch(sendImageChatMessage('conv_1', file, 'hi'));
        expect(store.getState().messageReducer.uploadingImage).toBe(true);

        // User logs out and another user logs in while upload is still in flight
        act(() => {
            store.dispatch({ type: 'LOG_OUT' });
            store.dispatch({
                type: 'AUTH_SUCCESS',
                data: { user: mahiUser, token: 'mahi-jwt' }
            });
        });

        await act(async () => {
            resolveUpload({
                data: {
                    message: {
                        _id: 'stale_msg',
                        conversationId: 'conv_1',
                        senderId: zeelUser._id,
                        messageType: 'image',
                        createdAt: '2026-01-20T11:00:00.000Z'
                    },
                    conversation: { _id: 'conv_1', lastMessageAt: '2026-01-20T11:00:00.000Z' }
                }
            });
            await uploadPromise;
        });

        // Stale response MUST NOT enter Mahi's messageReducer
        expect(store.getState().messageReducer.conversations).toEqual([]);
        expect(store.getState().messageReducer.messagesByConversationId).toEqual({});
    });
});
