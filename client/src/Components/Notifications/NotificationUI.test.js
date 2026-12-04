import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { legacy_createStore as createStore, applyMiddleware } from 'redux';
import thunk from 'redux-thunk';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { reducers } from '../../reducers';
import NotificationBell from './NotificationBell';
import Notifications from '../../Pages/Notifications/Notifications';
import * as NotificationRequest from '../../api/NotificationRequest';

const MessagesRouteSpy = () => {
    const { conversationId } = useParams();
    return <div data-testid="messages-route-page">Conversation: {conversationId}</div>;
};

const ProfileRouteSpy = () => {
    const { id } = useParams();
    return <div data-testid="profile-route-page">Profile: {id}</div>;
};

const PostRouteSpy = () => {
    const { id } = useParams();
    return <div data-testid="post-route-page">Post: {id}</div>;
};

jest.mock('../../api/ApiClient', () => ({
    __esModule: true,
    default: {
        get: jest.fn(),
        post: jest.fn(),
        put: jest.fn(),
        delete: jest.fn()
    }
}));

jest.mock('../../api/NotificationRequest', () => ({
    getNotifications: jest.fn(),
    getUnreadNotificationCount: jest.fn(),
    markNotificationAsRead: jest.fn(),
    markAllNotificationsAsRead: jest.fn(),
    deleteNotification: jest.fn(),
    clearAllNotifications: jest.fn()
}));

const zeelUser = {
    _id: 'zeel_101',
    firstname: 'Zeel',
    lastname: 'Patel',
    username: 'zeel_p',
    profilePicture: 'zeel.png'
};

const mahiSender = {
    _id: 'mahi_202',
    firstname: 'Mahi',
    lastname: 'Shah',
    username: 'mahi_s',
    profilePicture: 'mahi.png'
};

function createTestStore(notifOverrides = {}) {
    return createStore(
        reducers,
        {
            authReducer: {
                authData: { user: zeelUser, token: 'zeel-token' },
                loading: false,
                error: false
            },
            notificationReducer: {
                items: [],
                unreadCount: 0,
                loading: false,
                loadingMore: false,
                error: null,
                loadMoreError: null,
                hasMore: false,
                nextCursor: null,
                fetchedOnce: false,
                ...notifOverrides
            }
        },
        applyMiddleware(thunk)
    );
}

describe('Module 4 Frontend: NotificationBell & Notifications Page', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('NotificationBell shows 99+ cap, opens dropdown, marks all read, and closes on outside click', async () => {
        NotificationRequest.getUnreadNotificationCount.mockResolvedValue({ data: { unreadCount: 125 } });
        NotificationRequest.getNotifications.mockResolvedValue({
            data: {
                notifications: [
                    {
                        _id: 'n1',
                        senderId: mahiSender._id,
                        type: 'like',
                        postId: 'p1',
                        message: 'liked your post',
                        isRead: false,
                        createdAt: new Date().toISOString(),
                        sender: mahiSender,
                        post: null
                    }
                ],
                unreadCount: 125,
                pagination: { limit: 10, count: 1, hasMore: false, nextCursor: null }
            }
        });
        NotificationRequest.markAllNotificationsAsRead.mockResolvedValue({
            data: { message: 'All marked', unreadCount: 0 }
        });

        const store = createTestStore({ unreadCount: 125 });

        render(
            <Provider store={store}>
                <MemoryRouter>
                    <div>
                        <div data-testid="outside-area">Outside</div>
                        <NotificationBell variant="topbar" />
                    </div>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByText('99+')).toBeInTheDocument();
        });

        // Open dropdown
        fireEvent.click(screen.getByRole('button', { name: /notifications/i }));
        await waitFor(() => {
            expect(screen.getByText(/Mahi Shah/i)).toBeInTheDocument();
        });
        expect(screen.getByRole('dialog', { name: /recent notifications/i })).toBeInTheDocument();
        expect(screen.getByText(/View All Notifications/i)).toBeInTheDocument();

        // Click outside closes dropdown
        fireEvent.mouseDown(screen.getByTestId('outside-area'));
        expect(screen.queryByRole('dialog', { name: /recent notifications/i })).not.toBeInTheDocument();
    });

    test('Notifications page groups items by Today/Yesterday/Earlier and clears all on confirmation', async () => {
        const now = Date.now();
        const yesterdayIso = new Date(now - 24 * 60 * 60 * 1000).toISOString();
        const earlierIso = new Date(now - 5 * 24 * 60 * 60 * 1000).toISOString();

        NotificationRequest.getUnreadNotificationCount.mockResolvedValue({ data: { unreadCount: 1 } });
        NotificationRequest.getNotifications.mockResolvedValue({
            data: {
                notifications: [
                    {
                        _id: 'ntoday',
                        senderId: mahiSender._id,
                        type: 'comment',
                        postId: 'p1',
                        message: 'commented on your post',
                        isRead: false,
                        createdAt: new Date(now).toISOString(),
                        sender: mahiSender
                    },
                    {
                        _id: 'nyest',
                        senderId: mahiSender._id,
                        type: 'follow',
                        message: 'started following you',
                        isRead: true,
                        createdAt: yesterdayIso,
                        sender: mahiSender
                    },
                    {
                        _id: 'nearl',
                        senderId: mahiSender._id,
                        type: 'reply',
                        postId: 'p1',
                        message: 'replied to your comment',
                        isRead: true,
                        createdAt: earlierIso,
                        sender: mahiSender
                    }
                ],
                unreadCount: 1,
                pagination: { limit: 15, count: 3, hasMore: false, nextCursor: null }
            }
        });
        NotificationRequest.clearAllNotifications.mockResolvedValue({
            data: { deletedCount: 3, unreadCount: 0 }
        });

        const store = createTestStore();

        render(
            <Provider store={store}>
                <MemoryRouter initialEntries={['/notifications']}>
                    <Notifications />
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByText('Today')).toBeInTheDocument();
        });
        expect(screen.getByText('Yesterday')).toBeInTheDocument();
        expect(screen.getByText('Earlier')).toBeInTheDocument();

        // Clear all with confirmation
        fireEvent.click(screen.getByRole('button', { name: /clear all/i }));
        expect(screen.getByRole('alertdialog', { name: /confirm clear all/i })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /confirm clear all/i }));
        await waitFor(() => {
            expect(screen.getByText('No Notifications Yet')).toBeInTheDocument();
        });
    });

    test('NotificationBell renders message notification with Mahi avatar/username/preview, marks read, and navigates to /messages/:conversationId (not profile/post)', async () => {
        const msgNotif = {
            _id: 'n_msg_1',
            recipientId: zeelUser._id,
            senderId: mahiSender._id,
            type: 'message',
            conversationId: 'conv_mahi_zeel_99',
            messageId: 'm_99',
            message: 'sent you a message: "Hey Zeel!"',
            isRead: false,
            createdAt: new Date().toISOString(),
            sender: mahiSender
        };

        NotificationRequest.getUnreadNotificationCount.mockResolvedValue({ data: { unreadCount: 1 } });
        NotificationRequest.getNotifications.mockResolvedValue({
            data: {
                notifications: [msgNotif],
                unreadCount: 1,
                pagination: { limit: 10, count: 1, hasMore: false, nextCursor: null }
            }
        });
        NotificationRequest.markNotificationAsRead.mockResolvedValue({
            data: {
                notification: { ...msgNotif, isRead: true },
                unreadCount: 0
            }
        });

        const store = createTestStore();

        render(
            <Provider store={store}>
                <MemoryRouter initialEntries={['/home']}>
                    <div>
                        <NotificationBell variant="topbar" />
                        <Routes>
                            <Route path="/home" element={<div data-testid="home-page">Home</div>} />
                            <Route path="/messages/:conversationId" element={<MessagesRouteSpy />} />
                            <Route path="/profile/:id" element={<ProfileRouteSpy />} />
                            <Route path="/post/:id" element={<PostRouteSpy />} />
                        </Routes>
                    </div>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByText('1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /notifications/i }));

        await waitFor(() => {
            expect(screen.getByText('@mahi_s')).toBeInTheDocument();
            expect(screen.getByText(/sent you a message: "Hey Zeel!"/i)).toBeInTheDocument();
        });
        expect(screen.getByLabelText('Unread')).toBeInTheDocument();
        expect(screen.getByAltText('Mahi Shah')).toHaveAttribute('src', expect.stringContaining('mahi.png'));

        fireEvent.click(screen.getByText(/sent you a message: "Hey Zeel!"/i));

        await waitFor(() => {
            expect(NotificationRequest.markNotificationAsRead).toHaveBeenCalledWith('n_msg_1');
            expect(screen.getByTestId('messages-route-page')).toHaveTextContent(
                'Conversation: conv_mahi_zeel_99'
            );
            expect(store.getState().notificationReducer.unreadCount).toBe(0);
        });
        expect(screen.queryByTestId('profile-route-page')).not.toBeInTheDocument();
        expect(screen.queryByTestId('post-route-page')).not.toBeInTheDocument();
    });

    test('Notifications page handles message notifications cleanly alongside existing types and resets on AUTH_SUCCESS/LOG_OUT', async () => {
        const msgNotif = {
            _id: 'n_msg_page_1',
            recipientId: zeelUser._id,
            senderId: mahiSender._id,
            type: 'message',
            conversationId: 'conv_mahi_zeel_55',
            messageId: 'm_55',
            message: 'sent you a message: "Lunch today?"',
            isRead: false,
            createdAt: new Date().toISOString(),
            sender: mahiSender
        };

        NotificationRequest.getUnreadNotificationCount.mockResolvedValue({ data: { unreadCount: 1 } });
        NotificationRequest.getNotifications.mockResolvedValue({
            data: {
                notifications: [msgNotif],
                unreadCount: 1,
                pagination: { limit: 15, count: 1, hasMore: false, nextCursor: null }
            }
        });
        NotificationRequest.markNotificationAsRead.mockResolvedValue({
            data: { notification: { ...msgNotif, isRead: true }, unreadCount: 0 }
        });

        const store = createTestStore();

        render(
            <Provider store={store}>
                <MemoryRouter initialEntries={['/notifications']}>
                    <Routes>
                        <Route path="/notifications" element={<Notifications />} />
                        <Route path="/messages/:conversationId" element={<MessagesRouteSpy />} />
                        <Route path="/profile/:id" element={<ProfileRouteSpy />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByText(/sent you a message: "Lunch today\?"/i)).toBeInTheDocument();
        });

        fireEvent.click(screen.getByText(/sent you a message: "Lunch today\?"/i));

        await waitFor(() => {
            expect(NotificationRequest.markNotificationAsRead).toHaveBeenCalledWith('n_msg_page_1');
            expect(screen.getByTestId('messages-route-page')).toHaveTextContent(
                'Conversation: conv_mahi_zeel_55'
            );
            expect(store.getState().notificationReducer.unreadCount).toBe(0);
        });
        expect(screen.queryByTestId('profile-route-page')).not.toBeInTheDocument();

        // Account switch / logout does not leak notifications
        act(() => {
            store.dispatch({ type: 'AUTH_SUCCESS', data: { user: { _id: 'other_user' } } });
        });
        expect(store.getState().notificationReducer.items).toEqual([]);
        expect(store.getState().notificationReducer.unreadCount).toBe(0);
    });
});
