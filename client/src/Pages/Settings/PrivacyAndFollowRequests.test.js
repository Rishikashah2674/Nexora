import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { legacy_createStore as createStore, applyMiddleware } from 'redux';
import thunk from 'redux-thunk';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { reducers } from '../../reducers';
import Settings from './Settings';
import Profile from '../profile/Profile';
import Notifications from '../Notifications/Notifications';
import * as UserRequest from '../../api/UserRequest';
import * as PostRequest from '../../api/PostRequest';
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

jest.mock('../../api/UserRequest', () => ({
    getUser: jest.fn(),
    updateUser: jest.fn(),
    getAllUser: jest.fn(),
    followUser: jest.fn(),
    unFollowUser: jest.fn(),
    getFollowRequests: jest.fn(),
    acceptFollowRequest: jest.fn(),
    rejectFollowRequest: jest.fn(),
    changePassword: jest.fn(),
    deactivateAccount: jest.fn()
}));

jest.mock('../../api/PostRequest', () => ({
    getUserPosts: jest.fn(),
    getSavedPosts: jest.fn()
}));

jest.mock('../../api/NotificationRequest', () => ({
    getNotifications: jest.fn(),
    getUnreadNotificationCount: jest.fn(),
    markNotificationAsRead: jest.fn(),
    markAllNotificationsAsRead: jest.fn(),
    deleteNotification: jest.fn(),
    clearAllNotifications: jest.fn()
}));

const mahiUser = {
    _id: 'mahi_u1',
    firstname: 'Mahi',
    lastname: 'Shah',
    username: 'mahi_s',
    profilePicture: 'mahi.png',
    isPrivate: false,
    followers: [],
    following: [],
    savedPosts: []
};

const zeelPrivateProfile = {
    _id: 'zeel_u2',
    firstname: 'Zeel',
    lastname: 'Patel',
    username: 'zeel_p',
    profilePicture: 'zeel.png',
    about: 'Product designer & photographer',
    isPrivate: true,
    isPrivateRestricted: true,
    followersCount: 12,
    followingCount: 9,
    hasRequestedFollow: false
};

const zeelPublicProfile = {
    _id: 'zeel_pub',
    firstname: 'Aarav',
    lastname: 'Mehta',
    username: 'aarav_m',
    profilePicture: 'aarav.png',
    about: 'Open community updates',
    worksAt: 'Nexora Labs',
    isPrivate: false,
    isPrivateRestricted: false,
    followers: [],
    following: []
};

function makeStore(userOverride = mahiUser) {
    return createStore(
        reducers,
        {
            authReducer: {
                authData: { user: userOverride, token: 'test-jwt' },
                loading: false,
                error: false
            }
        },
        applyMiddleware(thunk)
    );
}

describe('Nexora Public & Private Account Frontend Integration', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        NotificationRequest.getUnreadNotificationCount.mockResolvedValue({ data: { unreadCount: 0 } });
        NotificationRequest.getNotifications.mockResolvedValue({
            data: { notifications: [], unreadCount: 0, pagination: { limit: 15, count: 0, hasMore: false, nextCursor: null } }
        });
        PostRequest.getUserPosts.mockResolvedValue({ data: [] });
        PostRequest.getSavedPosts.mockResolvedValue({ data: [] });
        UserRequest.getAllUser.mockResolvedValue({ data: [] });
    });

    test('Settings displays Public & Private account options, status, switching explanations, and follow requests Accept/Reject', async () => {
        const pendingRequester = {
            _id: 'req_1',
            firstname: 'Riya',
            lastname: 'Kulkarni',
            username: 'riya_k',
            profilePicture: 'riya.png'
        };

        UserRequest.getUser.mockResolvedValue({ data: { ...mahiUser, isPrivate: false } });
        UserRequest.getFollowRequests.mockResolvedValue({ data: [pendingRequester] });
        UserRequest.updateUser.mockImplementation(async (_id, payload) => ({
            data: { user: { ...mahiUser, ...payload }, token: 'next-jwt' }
        }));
        UserRequest.acceptFollowRequest.mockResolvedValue({ data: { requesterId: 'req_1' } });

        const store = makeStore();
        render(
            <Provider store={store}>
                <MemoryRouter>
                    <Settings />
                </MemoryRouter>
            </Provider>
        );

        // Accept pending follow request shown in Settings while Private
        await waitFor(() => expect(screen.getByText(/Riya Kulkarni/i)).toBeInTheDocument());
        fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
        await waitFor(() =>
            expect(UserRequest.acceptFollowRequest).toHaveBeenCalledWith(mahiUser._id, 'req_1')
        );

        const publicRadio = screen.getByRole('radio', { name: /public account/i });
        const privateRadio = screen.getByRole('radio', { name: /private account/i });

        expect(publicRadio).toHaveAttribute('aria-checked', 'true');
        expect(privateRadio).toHaveAttribute('aria-checked', 'false');

        // Switch to Private Account
        fireEvent.click(privateRadio);
        await waitFor(() =>
            expect(UserRequest.updateUser).toHaveBeenCalledWith(mahiUser._id, { isPrivate: true })
        );
        await waitFor(() =>
            expect(screen.getByText(/Switched to Private Account/i)).toBeInTheDocument()
        );
        await waitFor(() =>
            expect(screen.getByRole('radio', { name: /public account/i })).not.toBeDisabled()
        );

        // Switch back to Public Account
        fireEvent.click(screen.getByRole('radio', { name: /public account/i }));
        await waitFor(() =>
            expect(UserRequest.updateUser).toHaveBeenCalledWith(mahiUser._id, { isPrivate: false })
        );
        await waitFor(() =>
            expect(screen.getByText(/Switched to Public Account/i)).toBeInTheDocument()
        );
    });

    test('Profile handles Follow/Requested/Following/Edit Profile states and shows basic bio + This Account is Private for non-followers', async () => {
        // 1. Private restricted profile: shows bio & "This Account is Private", button reads "Follow" -> "Requested" -> "Follow"
        UserRequest.getUser.mockResolvedValueOnce({ data: zeelPrivateProfile });
        UserRequest.followUser.mockResolvedValueOnce({ data: { status: 'requested' } });
        UserRequest.unFollowUser.mockResolvedValueOnce({ data: { status: 'cancelled' } });

        const store = makeStore();
        render(
            <Provider store={store}>
                <MemoryRouter initialEntries={[`/profile/${zeelPrivateProfile._id}`]}>
                    <Routes>
                        <Route path="/profile/:id" element={<Profile />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => expect(screen.getByText('This Account is Private')).toBeInTheDocument());
        expect(screen.getByText(zeelPrivateProfile.about)).toBeInTheDocument();
        expect(screen.getByText(`@${zeelPrivateProfile.username}`)).toBeInTheDocument();

        const followBtn = screen.getByRole('button', { name: 'Follow' });
        fireEvent.click(followBtn);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Requested' })).toBeInTheDocument());

        // Cancel pending request
        fireEvent.click(screen.getByRole('button', { name: 'Requested' }));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Follow' })).toBeInTheDocument());
    });

    test('Public Profile Follow establishes immediate Following state and Own Profile renders Edit Profile', async () => {
        UserRequest.getUser.mockResolvedValueOnce({ data: zeelPublicProfile });
        UserRequest.followUser.mockResolvedValueOnce({ data: { status: 'following' } });

        const store = makeStore();
        const { unmount } = render(
            <Provider store={store}>
                <MemoryRouter initialEntries={[`/profile/${zeelPublicProfile._id}`]}>
                    <Routes>
                        <Route path="/profile/:id" element={<Profile />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => expect(screen.getByText('Aarav Mehta')).toBeInTheDocument());
        fireEvent.click(screen.getByRole('button', { name: 'Follow' }));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Following' })).toBeInTheDocument());
        unmount();

        // Own profile shows Edit Profile
        UserRequest.getUser.mockResolvedValueOnce({ data: mahiUser });
        UserRequest.getFollowRequests.mockResolvedValueOnce({ data: [] });
        render(
            <Provider store={store}>
                <MemoryRouter initialEntries={[`/profile/${mahiUser._id}`]}>
                    <Routes>
                        <Route path="/profile/:id" element={<Profile />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );
        expect(screen.getByRole('button', { name: 'Edit Profile' })).toBeInTheDocument();
    });

    test('Notifications page shows dedicated Follow Requests section with individual Accept and Reject actions', async () => {
        const pendingUser = {
            _id: 'requester_99',
            firstname: 'Kabir',
            lastname: 'Verma',
            username: 'kabir_v',
            profilePicture: 'kabir.png'
        };
        UserRequest.getFollowRequests.mockResolvedValue({ data: [pendingUser] });
        UserRequest.rejectFollowRequest.mockResolvedValue({ data: { requesterId: 'requester_99' } });

        const store = makeStore({ ...mahiUser, isPrivate: true });
        render(
            <Provider store={store}>
                <MemoryRouter>
                    <Notifications />
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => expect(screen.getByText(/Follow Requests \(1\)/i)).toBeInTheDocument());
        expect(screen.getByText(/Kabir Verma/i)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
        await waitFor(() =>
            expect(UserRequest.rejectFollowRequest).toHaveBeenCalledWith(mahiUser._id, 'requester_99')
        );
        await waitFor(() => expect(screen.queryByText(/Kabir Verma/i)).not.toBeInTheDocument());
    });
});
