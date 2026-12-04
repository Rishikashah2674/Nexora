import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { legacy_createStore as createStore, applyMiddleware } from 'redux';
import thunk from 'redux-thunk';
import { MemoryRouter } from 'react-router-dom';
import { reducers } from './reducers';
import App from './App';
import * as socketClient from './services/socketClient';
import * as MessageRequest from './api/MessageRequest';
import * as NotificationRequest from './api/NotificationRequest';

jest.mock('./api/ApiClient', () => ({
    __esModule: true,
    default: {
        get: jest.fn(),
        post: jest.fn(),
        put: jest.fn(),
        delete: jest.fn()
    }
}));

jest.mock('./services/socketClient', () => ({
    connectSocket: jest.fn(),
    disconnectSocket: jest.fn(),
    joinConversationRoom: jest.fn(),
    leaveConversationRoom: jest.fn(),
    emitTypingStart: jest.fn(),
    emitTypingStop: jest.fn(),
    emitMessageRead: jest.fn()
}));

jest.mock('./api/MessageRequest', () => ({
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

jest.mock('./api/NotificationRequest', () => ({
    getNotifications: jest.fn(),
    getUnreadNotificationCount: jest.fn()
}));

describe('Nexora App Smoke & Socket Auth Lifecycle', () => {
    beforeAll(() => {
        window.HTMLElement.prototype.scrollIntoView = jest.fn();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        MessageRequest.getConversations.mockResolvedValue({ data: { conversations: [] } });
        NotificationRequest.getUnreadNotificationCount.mockResolvedValue({ data: { unreadCount: 0 } });
        NotificationRequest.getNotifications.mockResolvedValue({ data: { notifications: [] } });
    });

    test('redirects unauthenticated users from protected /messages route to /auth and disconnects socket', () => {
        const guestStore = createStore(
            reducers,
            { authReducer: { authData: null, loading: false, error: false } },
            applyMiddleware(thunk)
        );

        render(
            <Provider store={guestStore}>
                <MemoryRouter initialEntries={['/messages']}>
                    <App />
                </MemoryRouter>
            </Provider>
        );

        expect(socketClient.disconnectSocket).toHaveBeenCalled();
        expect(socketClient.connectSocket).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
    });

    test('connects Socket.IO with verified JWT and renders Messages route when authenticated', async () => {
        const authStore = createStore(
            reducers,
            {
                authReducer: {
                    authData: {
                        user: {
                            _id: 'zeel_101',
                            firstname: 'Zeel',
                            lastname: 'Patel',
                            username: 'zeel_p'
                        },
                        token: 'zeel-jwt-token'
                    },
                    loading: false,
                    error: false
                }
            },
            applyMiddleware(thunk)
        );

        render(
            <Provider store={authStore}>
                <MemoryRouter initialEntries={['/messages']}>
                    <App />
                </MemoryRouter>
            </Provider>
        );

        expect(socketClient.connectSocket).toHaveBeenCalledWith(
            expect.objectContaining({
                token: 'zeel-jwt-token',
                userId: 'zeel_101'
            })
        );

        await waitFor(() => {
            expect(screen.getByText('Your Nexora Messages')).toBeInTheDocument();
        });
    });
});
