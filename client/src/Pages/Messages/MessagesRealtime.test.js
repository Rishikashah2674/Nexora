import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { legacy_createStore as createStore, applyMiddleware } from 'redux';
import thunk from 'redux-thunk';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { reducers } from '../../reducers';
import Messages from './Messages';
import NotificationBell from '../../Components/Notifications/NotificationBell';
import * as MessageRequest from '../../api/MessageRequest';
import * as NotificationRequest from '../../api/NotificationRequest';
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
    getUnreadNotificationCount: jest.fn(),
    markNotificationAsRead: jest.fn()
}));

function createMockSocket() {
    const listeners = new Map();
    const ioListeners = new Map();
    return {
        connected: true,
        emitted: [],
        disconnectedCount: 0,
        io: {
            on: jest.fn((event, fn) => ioListeners.set(event, fn)),
            off: jest.fn((event) => ioListeners.delete(event))
        },
        on: jest.fn((event, fn) => listeners.set(event, fn)),
        off: jest.fn((event) => listeners.delete(event)),
        emit: jest.fn(function (event, payload) {
            this.emitted.push({ event, payload });
        }),
        connect: jest.fn(),
        disconnect: jest.fn(function () {
            this.connected = false;
            this.disconnectedCount += 1;
        }),
        trigger(event, payload) {
            const fn = listeners.get(event);
            if (fn) fn(payload);
        },
        triggerIo(event, payload) {
            const fn = ioListeners.get(event);
            if (fn) fn(payload);
        }
    };
}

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

const aaravUser = {
    _id: 'aarav_303',
    firstname: 'Aarav',
    lastname: 'Joshi',
    username: 'aarav_j',
    profilePicture: 'aarav.png'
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

describe('Module 5.2 Frontend: Socket Client, Real-Time Redux & Chat UI', () => {
    beforeAll(() => {
        window.HTMLElement.prototype.scrollIntoView = jest.fn();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        resetSocketServiceForTests();
        NotificationRequest.getUnreadNotificationCount.mockResolvedValue({ data: { unreadCount: 0 } });
        NotificationRequest.getNotifications.mockResolvedValue({ data: { notifications: [] } });
        MessageRequest.markConversationRead.mockResolvedValue({ data: { updatedIds: [] } });
    });

    afterEach(() => {
        resetSocketServiceForTests();
    });

    test('socketClient reuses active connection, handles reconnect/account switch/logout, and updates Redux without duplicates', () => {
        const store = createTestStore(zeelUser, 'token-zeel');
        const createdSockets = [];
        const socketFactory = jest.fn(() => {
            const s = createMockSocket();
            createdSockets.push(s);
            return s;
        });

        // Initial connect
        const sock1 = connectSocket({
            token: 'token-zeel',
            userId: zeelUser._id,
            dispatch: store.dispatch,
            getState: store.getState,
            socketFactory
        });
        // Calling again with same token/userId must not open a second socket
        const sockSame = connectSocket({
            token: 'token-zeel',
            userId: zeelUser._id,
            dispatch: store.dispatch,
            getState: store.getState,
            socketFactory
        });
        expect(sockSame).toBe(sock1);
        expect(socketFactory).toHaveBeenCalledTimes(1);
        expect(socketFactory).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ auth: { token: 'token-zeel' } })
        );

        // Connection & reconnection lifecycle
        sock1.trigger('connect');
        expect(store.getState().messageReducer.socketStatus).toBe('connected');
        sock1.triggerIo('reconnect_attempt');
        expect(store.getState().messageReducer.socketStatus).toBe('reconnecting');
        sock1.trigger('connect');
        expect(store.getState().messageReducer.socketStatus).toBe('connected');

        // Incoming presence + typing + message + receipt + notification
        sock1.trigger('presence:list', { onlineUserIds: [mahiUser._id] });
        expect(store.getState().messageReducer.onlineUserIds[mahiUser._id]).toBe(true);

        const incomingMsg = {
            _id: 'rt_m1',
            conversationId: 'conv_mahi_zeel',
            senderId: mahiUser._id,
            content: 'Live message',
            messageType: 'text',
            deliveredAt: null,
            readAt: null,
            createdAt: '2026-01-15T10:00:00.000Z'
        };
        const convObj = {
            _id: 'conv_mahi_zeel',
            participants: [zeelUser._id, mahiUser._id],
            otherParticipant: mahiUser,
            lastMessage: { text: 'Live message', senderId: mahiUser._id, createdAt: incomingMsg.createdAt },
            lastMessageAt: incomingMsg.createdAt
        };

        sock1.trigger('message:new', {
            conversationId: 'conv_mahi_zeel',
            message: incomingMsg,
            conversation: convObj
        });
        // Duplicate delivery of the same message ID must not create a second item or double-count unread
        sock1.trigger('message:new', {
            conversationId: 'conv_mahi_zeel',
            message: incomingMsg,
            conversation: convObj
        });

        const bucket = store.getState().messageReducer.messagesByConversationId.conv_mahi_zeel;
        expect(bucket.items).toHaveLength(1);
        expect(store.getState().messageReducer.conversations[0].unreadCount).toBe(1);
        expect(sock1.emitted.some((e) => e.event === 'message:delivered')).toBe(true);

        // Receipt update sets readAt + deliveredAt
        sock1.trigger('message:receipt', {
            conversationId: 'conv_mahi_zeel',
            type: 'read',
            messageIds: ['rt_m1'],
            readAt: '2026-01-15T10:01:00.000Z',
            actorId: zeelUser._id
        });
        expect(store.getState().messageReducer.messagesByConversationId.conv_mahi_zeel.items[0].readAt).toBe(
            '2026-01-15T10:01:00.000Z'
        );
        expect(store.getState().messageReducer.conversations[0].unreadCount).toBe(0);

        // Incoming notification updates notificationReducer without duplicates
        const notifPayload = {
            notification: {
                _id: 'notif_rt_1',
                type: 'message',
                senderId: mahiUser._id,
                conversationId: 'conv_mahi_zeel',
                message: 'sent you a message: "Live message"',
                isRead: false,
                sender: mahiUser
            },
            unreadCount: 1
        };
        sock1.trigger('notification:new', notifPayload);
        sock1.trigger('notification:new', notifPayload);
        expect(store.getState().notificationReducer.items).toHaveLength(1);
        expect(store.getState().notificationReducer.unreadCount).toBe(1);

        // Account switch disconnects old socket cleanly and opens a new one
        connectSocket({
            token: 'token-aarav',
            userId: aaravUser._id,
            dispatch: store.dispatch,
            getState: store.getState,
            socketFactory
        });
        expect(sock1.disconnectedCount).toBe(1);
        expect(socketFactory).toHaveBeenCalledTimes(2);

        // Logout cleans up socket and state
        disconnectSocket(store.dispatch);
        act(() => {
            store.dispatch({ type: 'LOG_OUT' });
        });
        expect(createdSockets[1].disconnectedCount).toBe(1);
        expect(store.getState().messageReducer.socketStatus).toBe('idle');
        expect(store.getState().messageReducer.conversations).toEqual([]);
        expect(store.getState().messageReducer.onlineUserIds).toEqual({});
        expect(store.getState().notificationReducer.items).toEqual([]);
    });

    test('Messages UI & NotificationBell reflect live presence, typing indicator, Sent/Delivered/Seen labels, unread badges, and reconnection banner', async () => {
        const convMahi = {
            _id: 'conv_ui_1',
            participants: [zeelUser._id, mahiUser._id],
            otherParticipant: mahiUser,
            lastMessage: { text: 'Morning!', senderId: mahiUser._id, createdAt: '2026-01-15T09:00:00.000Z' },
            lastMessageAt: '2026-01-15T09:00:00.000Z',
            unreadCount: 0
        };
        const convAarav = {
            _id: 'conv_ui_2',
            participants: [zeelUser._id, aaravUser._id],
            otherParticipant: aaravUser,
            lastMessage: { text: 'Older note', senderId: aaravUser._id, createdAt: '2026-01-15T08:00:00.000Z' },
            lastMessageAt: '2026-01-15T08:00:00.000Z',
            unreadCount: 0
        };

        MessageRequest.getConversations.mockResolvedValue({ data: { conversations: [convMahi, convAarav] } });
        MessageRequest.getMessages.mockResolvedValue({
            data: {
                messages: [
                    {
                        _id: 'msg_mine_1',
                        conversationId: 'conv_ui_1',
                        senderId: zeelUser._id,
                        content: 'Did you get this?',
                        messageType: 'text',
                        deliveredAt: null,
                        readAt: null,
                        createdAt: '2026-01-15T09:05:00.000Z'
                    }
                ],
                pagination: { hasMore: false, nextCursor: null }
            }
        });

        const store = createTestStore(zeelUser, 'zeel-jwt');

        render(
            <Provider store={store}>
                <MemoryRouter initialEntries={['/messages/conv_ui_1']}>
                    <div>
                        <NotificationBell variant="topbar" />
                        <Routes>
                            <Route path="/messages" element={<Messages />} />
                            <Route path="/messages/:conversationId" element={<Messages />} />
                        </Routes>
                    </div>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByText('Did you get this?')).toBeInTheDocument();
        });

        // Initially Sent + Offline
        expect(screen.getByText('Sent')).toBeInTheDocument();
        expect(screen.getByText('Offline')).toBeInTheDocument();

        // Delivered receipt updates label from Sent -> Delivered
        act(() => {
            store.dispatch({
                type: 'MESSAGE_RECEIPT_UPDATE',
                data: {
                    conversationId: 'conv_ui_1',
                    type: 'delivered',
                    messageIds: ['msg_mine_1'],
                    deliveredAt: '2026-01-15T09:05:10.000Z',
                    actorId: mahiUser._id
                }
            });
        });
        expect(screen.getByText('Delivered')).toBeInTheDocument();

        // Read receipt updates label from Delivered -> Seen
        act(() => {
            store.dispatch({
                type: 'MESSAGE_RECEIPT_UPDATE',
                data: {
                    conversationId: 'conv_ui_1',
                    type: 'read',
                    messageIds: ['msg_mine_1'],
                    readAt: '2026-01-15T09:05:20.000Z',
                    actorId: mahiUser._id
                }
            });
        });
        expect(screen.getByText('Seen')).toBeInTheDocument();

        // Presence online updates UI without refresh
        act(() => {
            store.dispatch({
                type: 'PRESENCE_USER_UPDATE',
                userId: mahiUser._id,
                isOnline: true
            });
        });
        expect(screen.getByText('Online')).toBeInTheDocument();

        // Typing indicator appears & clears when typing stops
        act(() => {
            store.dispatch({
                type: 'TYPING_STATUS_UPDATE',
                conversationId: 'conv_ui_1',
                userId: mahiUser._id,
                isTyping: true
            });
        });
        expect(screen.getByText('Mahi is typing...')).toBeInTheDocument();

        act(() => {
            store.dispatch({
                type: 'TYPING_STATUS_UPDATE',
                conversationId: 'conv_ui_1',
                userId: mahiUser._id,
                isTyping: false
            });
        });
        expect(screen.queryByText('Mahi is typing...')).not.toBeInTheDocument();

        // Incoming message in inactive conversation updates preview & unread count
        act(() => {
            store.dispatch({
                type: 'SOCKET_MESSAGE_RECEIVED',
                conversationId: 'conv_ui_2',
                currentUserId: zeelUser._id,
                activeConversationId: 'conv_ui_1',
                message: {
                    _id: 'msg_aarav_new',
                    conversationId: 'conv_ui_2',
                    senderId: aaravUser._id,
                    content: 'Ping from Aarav!',
                    messageType: 'text',
                    createdAt: '2026-01-15T09:10:00.000Z'
                }
            });
        });
        expect(screen.getByText('Ping from Aarav!')).toBeInTheDocument();
        expect(screen.getByLabelText('1 unread messages')).toHaveTextContent('1');

        // Reconnecting banner & real-time notification bell badge update
        act(() => {
            store.dispatch({ type: 'SOCKET_STATUS_CHANGE', status: 'reconnecting' });
            store.dispatch({
                type: 'NOTIFICATION_REALTIME_RECEIVED',
                data: {
                    notification: {
                        _id: 'notif_live_1',
                        type: 'message',
                        senderId: aaravUser._id,
                        conversationId: 'conv_ui_2',
                        message: 'sent you a message: "Ping from Aarav!"',
                        isRead: false,
                        sender: aaravUser
                    },
                    unreadCount: 3
                }
            });
        });
        expect(screen.getByText('Reconnecting...')).toBeInTheDocument();
        expect(screen.getAllByText('3').length).toBeGreaterThanOrEqual(1);
    });
});
