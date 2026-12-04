import React from 'react';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { legacy_createStore as createStore, applyMiddleware } from 'redux';
import thunk from 'redux-thunk';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { reducers } from '../../reducers';
import Messages from './Messages';
import * as MessageRequest from '../../api/MessageRequest';
import * as UserRequest from '../../api/UserRequest';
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

jest.mock('../../api/UserRequest', () => ({
    getAllUser: jest.fn()
}));

jest.mock('../../api/NotificationRequest', () => ({
    getNotifications: jest.fn(),
    getUnreadNotificationCount: jest.fn()
}));

const ProfileRouteSpy = () => {
    const { id } = useParams();
    return <div data-testid="profile-route-page">Profile Page: {id}</div>;
};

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

function createTestStore(messageOverrides = {}) {
    return createStore(
        reducers,
        {
            authReducer: {
                authData: { user: zeelUser, token: 'zeel-token' },
                loading: false,
                error: false
            },
            messageReducer: {
                conversations: [],
                conversationsLoading: false,
                conversationsError: null,
                selectedConversationId: null,
                openingConversation: false,
                openError: null,
                messagesByConversationId: {},
                sending: false,
                sendError: null,
                ...messageOverrides
            }
        },
        applyMiddleware(thunk)
    );
}

describe('Module 5.1 Frontend: Messages Page & Messaging State', () => {
    beforeAll(() => {
        window.HTMLElement.prototype.scrollIntoView = jest.fn();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        NotificationRequest.getUnreadNotificationCount.mockResolvedValue({ data: { unreadCount: 0 } });
        NotificationRequest.getNotifications.mockResolvedValue({ data: { notifications: [] } });
        MessageRequest.markConversationRead.mockResolvedValue({ data: { updatedIds: [] } });
    });

    test('renders empty inbox state cleanly when user has no conversations and handles inbox error retry', async () => {
        MessageRequest.getConversations.mockRejectedValueOnce({
            response: { data: { message: 'Network error fetching inbox' } }
        });
        MessageRequest.getConversations.mockResolvedValueOnce({
            data: { conversations: [] }
        });

        const store = createTestStore();
        render(
            <Provider store={store}>
                <MemoryRouter initialEntries={['/messages']}>
                    <Routes>
                        <Route path="/messages" element={<Messages />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByText('Network error fetching inbox')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

        await waitFor(() => {
            expect(screen.getByText('No conversations yet.')).toBeInTheDocument();
        });
        expect(screen.getByText('Your Nexora Messages')).toBeInTheDocument();
    });

    test('renders inbox list, filters locally, opens thread, loads older messages, and sends a new message', async () => {
        const convMahi = {
            _id: 'conv_mahi',
            participants: [zeelUser._id, mahiUser._id],
            otherParticipant: mahiUser,
            lastMessage: {
                text: 'See you soon!',
                senderId: mahiUser._id,
                createdAt: '2026-01-10T10:05:00.000Z',
                messageType: 'text'
            },
            lastMessageAt: '2026-01-10T10:05:00.000Z'
        };
        const convAarav = {
            _id: 'conv_aarav',
            participants: [zeelUser._id, aaravUser._id],
            otherParticipant: aaravUser,
            lastMessage: {
                text: 'Draft looks good',
                senderId: zeelUser._id,
                createdAt: '2026-01-10T09:00:00.000Z',
                messageType: 'text'
            },
            lastMessageAt: '2026-01-10T09:00:00.000Z'
        };

        MessageRequest.getConversations.mockResolvedValue({
            data: { conversations: [convMahi, convAarav] }
        });
        MessageRequest.getMessages
            .mockResolvedValueOnce({
                data: {
                    messages: [
                        {
                            _id: 'm2',
                            conversationId: 'conv_mahi',
                            senderId: zeelUser._id,
                            content: 'Hi Mahi!',
                            messageType: 'text',
                            createdAt: '2026-01-10T10:02:00.000Z'
                        },
                        {
                            _id: 'm3',
                            conversationId: 'conv_mahi',
                            senderId: mahiUser._id,
                            content: 'See you soon!',
                            messageType: 'text',
                            createdAt: '2026-01-10T10:05:00.000Z'
                        }
                    ],
                    pagination: { hasMore: true, nextCursor: 'cursor_m2' }
                }
            })
            .mockResolvedValueOnce({
                data: {
                    messages: [
                        {
                            _id: 'm1',
                            conversationId: 'conv_mahi',
                            senderId: mahiUser._id,
                            content: 'Older greeting',
                            messageType: 'text',
                            createdAt: '2026-01-10T09:50:00.000Z'
                        }
                    ],
                    pagination: { hasMore: false, nextCursor: null }
                }
            });

        MessageRequest.sendMessage.mockResolvedValue({
            data: {
                message: {
                    _id: 'm4',
                    conversationId: 'conv_mahi',
                    senderId: zeelUser._id,
                    content: 'On my way!',
                    messageType: 'text',
                    createdAt: '2026-01-10T10:06:00.000Z'
                },
                conversation: {
                    ...convMahi,
                    lastMessage: {
                        text: 'On my way!',
                        senderId: zeelUser._id,
                        createdAt: '2026-01-10T10:06:00.000Z',
                        messageType: 'text'
                    },
                    lastMessageAt: '2026-01-10T10:06:00.000Z'
                }
            }
        });

        const store = createTestStore();
        render(
            <Provider store={store}>
                <MemoryRouter initialEntries={['/messages']}>
                    <Routes>
                        <Route path="/messages" element={<Messages />} />
                        <Route path="/messages/:conversationId" element={<Messages />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByText('Mahi Shah')).toBeInTheDocument();
            expect(screen.getByText('Aarav Joshi')).toBeInTheDocument();
        });

        // Filter inbox locally
        const filterInput = screen.getByLabelText('Filter conversations');
        fireEvent.change(filterInput, { target: { value: 'Mahi' } });
        expect(screen.getByText('Mahi Shah')).toBeInTheDocument();
        expect(screen.queryByText('Aarav Joshi')).not.toBeInTheDocument();
        fireEvent.change(filterInput, { target: { value: '' } });

        // Select Mahi's conversation
        fireEvent.click(screen.getByRole('button', { name: /Mahi Shah/i }));

        await waitFor(() => {
            expect(screen.getByText('Hi Mahi!')).toBeInTheDocument();
        });
        expect(screen.getByRole('button', { name: 'Load Older Messages' })).toBeInTheDocument();

        // Load older messages
        fireEvent.click(screen.getByRole('button', { name: 'Load Older Messages' }));
        await waitFor(() => {
            expect(screen.getByText('Older greeting')).toBeInTheDocument();
        });

        // Send a new message via Enter key
        const composer = screen.getByPlaceholderText(/Type a message/i);
        fireEvent.change(composer, { target: { value: '  On my way!  ' } });
        fireEvent.keyDown(composer, { key: 'Enter', shiftKey: false });

        await waitFor(() => {
            expect(MessageRequest.sendMessage).toHaveBeenCalledWith('conv_mahi', 'On my way!');
            expect(screen.getByText('On my way!')).toBeInTheDocument();
            expect(composer.value).toBe('');
        });
    });

    test('preserves draft on send error and clears cached messaging state on LOG_OUT', async () => {
        const convMahi = {
            _id: 'conv_mahi',
            participants: [zeelUser._id, mahiUser._id],
            otherParticipant: mahiUser,
            lastMessage: { text: '', senderId: null, createdAt: null, messageType: 'text' },
            lastMessageAt: '2026-01-10T10:00:00.000Z'
        };

        MessageRequest.getConversations.mockResolvedValue({ data: { conversations: [convMahi] } });
        MessageRequest.getMessages.mockResolvedValue({
            data: { messages: [], pagination: { hasMore: false, nextCursor: null } }
        });
        MessageRequest.sendMessage.mockRejectedValueOnce({
            response: { data: { message: 'Cannot send messages to an unavailable account' } }
        });

        const store = createTestStore();
        render(
            <Provider store={store}>
                <MemoryRouter initialEntries={['/messages/conv_mahi']}>
                    <Routes>
                        <Route path="/messages/:conversationId" element={<Messages />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByText(/No messages yet/i)).toBeInTheDocument();
        });

        const composer = screen.getByPlaceholderText(/Type a message/i);
        fireEvent.change(composer, { target: { value: 'Hello?' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

        await waitFor(() => {
            expect(screen.getByRole('alert')).toHaveTextContent('Cannot send messages to an unavailable account');
        });
        expect(composer.value).toBe('Hello?');

        // Logging out resets messaging state so next account cannot inspect previous threads
        act(() => {
            store.dispatch({ type: 'LOG_OUT' });
        });
        expect(store.getState().messageReducer.conversations).toEqual([]);
        expect(store.getState().messageReducer.messagesByConversationId).toEqual({});
    });

    test('Messages search opens existing conversation for Zeel without opening profile and loads history + mobile back nav', async () => {
        const existingConv = {
            _id: 'conv_mahi_zeel',
            participants: [mahiUser._id, zeelUser._id],
            otherParticipant: zeelUser,
            lastMessage: {
                text: 'Hey Mahi!',
                senderId: zeelUser._id,
                createdAt: '2026-01-12T10:00:00.000Z',
                messageType: 'text'
            },
            lastMessageAt: '2026-01-12T10:00:00.000Z'
        };

        UserRequest.getAllUser.mockResolvedValue({ data: [mahiUser, zeelUser, aaravUser] });
        MessageRequest.getConversations.mockResolvedValue({ data: { conversations: [] } });
        MessageRequest.createOrGetConversation.mockResolvedValue({ data: { conversation: existingConv } });
        MessageRequest.getMessages.mockResolvedValue({
            data: {
                messages: [
                    {
                        _id: 'msg_10',
                        conversationId: existingConv._id,
                        senderId: zeelUser._id,
                        content: 'Hey Mahi!',
                        messageType: 'text',
                        createdAt: '2026-01-12T10:00:00.000Z'
                    }
                ],
                pagination: { hasMore: false, nextCursor: null }
            }
        });

        const mahiStore = createStore(
            reducers,
            {
                authReducer: {
                    authData: { user: mahiUser, token: 'mahi-token' },
                    loading: false,
                    error: false
                }
            },
            applyMiddleware(thunk)
        );

        const { container } = render(
            <Provider store={mahiStore}>
                <MemoryRouter initialEntries={['/messages']}>
                    <Routes>
                        <Route path="/messages" element={<Messages />} />
                        <Route path="/messages/:conversationId" element={<Messages />} />
                        <Route path="/profile/:id" element={<ProfileRouteSpy />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByText('No conversations yet.')).toBeInTheDocument();
        });

        // Open Messages-section search via "New" button
        fireEvent.click(screen.getByTitle('Start a new conversation'));

        await waitFor(() => {
            expect(screen.getByPlaceholderText('Search people to message...')).toBeInTheDocument();
        });

        // Logged-in Mahi should not be listed as a target in message search
        expect(screen.queryByText('Mahi Shah')).not.toBeInTheDocument();

        // Filter for Zeel and click the search result row directly
        fireEvent.change(screen.getByPlaceholderText('Search people to message...'), {
            target: { value: 'Zeel' }
        });
        fireEvent.click(screen.getByText('Zeel Patel'));

        // Calls createOrGetConversation with Zeel's real _id, navigates to /messages/:id (not profile), and closes modal
        await waitFor(() => {
            expect(MessageRequest.createOrGetConversation).toHaveBeenCalledTimes(1);
            expect(MessageRequest.createOrGetConversation).toHaveBeenCalledWith('zeel_101');
            expect(screen.queryByPlaceholderText('Search people to message...')).not.toBeInTheDocument();
            expect(container.querySelector('.messages-shell')).toHaveClass('chat-active-mobile');
            expect(MessageRequest.getMessages).toHaveBeenCalledWith('conv_mahi_zeel', { limit: 25, cursor: null });
            expect(screen.getAllByText('Hey Mahi!').length).toBeGreaterThanOrEqual(1);
        });

        expect(screen.queryByTestId('profile-route-page')).not.toBeInTheDocument();

        // Mobile back-to-inbox button returns cleanly to inbox view
        fireEvent.click(screen.getByRole('button', { name: 'Back to inbox' }));
        expect(container.querySelector('.messages-shell')).not.toHaveClass('chat-active-mobile');
    });

    test('Messages search creates new conversation with empty chat interface, prevents rapid duplicate clicks, and shows API errors', async () => {
        let resolveCreate;
        const deferredCreate = new Promise((resolve) => {
            resolveCreate = resolve;
        });

        const newConv = {
            _id: 'conv_new_zeel',
            participants: [mahiUser._id, zeelUser._id],
            otherParticipant: zeelUser,
            lastMessage: { text: '', senderId: null, createdAt: null, messageType: 'text' },
            lastMessageAt: '2026-01-12T12:00:00.000Z'
        };

        UserRequest.getAllUser.mockResolvedValue({ data: [mahiUser, zeelUser] });
        MessageRequest.getConversations.mockResolvedValue({ data: { conversations: [] } });
        MessageRequest.createOrGetConversation
            .mockRejectedValueOnce({
                response: { data: { message: 'This account is private. Follow this user to start a conversation.' } }
            })
            .mockImplementationOnce(() => deferredCreate);
        MessageRequest.getMessages.mockResolvedValue({
            data: { messages: [], pagination: { hasMore: false, nextCursor: null } }
        });

        const mahiStore = createStore(
            reducers,
            {
                authReducer: {
                    authData: { user: mahiUser, token: 'mahi-token' },
                    loading: false,
                    error: false
                }
            },
            applyMiddleware(thunk)
        );

        render(
            <Provider store={mahiStore}>
                <MemoryRouter initialEntries={['/messages']}>
                    <Routes>
                        <Route path="/messages" element={<Messages />} />
                        <Route path="/messages/:conversationId" element={<Messages />} />
                        <Route path="/profile/:id" element={<ProfileRouteSpy />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Start New Conversation' })).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: 'Start New Conversation' }));
        await waitFor(() => {
            expect(screen.getByText('Zeel Patel')).toBeInTheDocument();
        });

        // First click fails cleanly with inline error alert without crashing Messages page
        fireEvent.click(screen.getByText('Zeel Patel'));
        await waitFor(() => {
            expect(screen.getByRole('alert')).toHaveTextContent(
                'This account is private. Follow this user to start a conversation.'
            );
        });

        // Rapid repeated clicks while in-flight only trigger createOrGetConversation ONCE
        fireEvent.click(screen.getByText('Zeel Patel'));
        fireEvent.click(screen.getByText('Zeel Patel'));
        fireEvent.click(screen.getByText('Zeel Patel'));
        expect(MessageRequest.createOrGetConversation).toHaveBeenCalledTimes(2); // 1 failed + 1 in-flight

        await act(async () => {
            resolveCreate({ data: { conversation: newConv } });
        });

        await waitFor(() => {
            expect(screen.getByText('No messages yet. Say hello to start the conversation!')).toBeInTheDocument();
        });
        expect(screen.queryByTestId('profile-route-page')).not.toBeInTheDocument();
    });

    test('refreshing /messages/:conversationId loads conversation details and global Sidebar Search still opens profile', async () => {
        const refreshedConv = {
            _id: 'conv_refresh_1',
            participants: [mahiUser._id, zeelUser._id],
            otherParticipant: zeelUser,
            lastMessage: { text: 'Persisted hello', senderId: zeelUser._id, createdAt: '2026-01-12T10:00:00.000Z', messageType: 'text' },
            lastMessageAt: '2026-01-12T10:00:00.000Z'
        };

        UserRequest.getAllUser.mockResolvedValue({ data: [mahiUser, zeelUser] });
        MessageRequest.getConversations.mockResolvedValue({ data: { conversations: [refreshedConv] } });
        MessageRequest.getConversationById.mockResolvedValue({ data: { conversation: refreshedConv } });
        MessageRequest.getMessages.mockResolvedValue({
            data: {
                messages: [
                    {
                        _id: 'msg_ref_1',
                        conversationId: refreshedConv._id,
                        senderId: zeelUser._id,
                        content: 'Persisted hello',
                        messageType: 'text',
                        createdAt: '2026-01-12T10:00:00.000Z'
                    }
                ],
                pagination: { hasMore: false, nextCursor: null }
            }
        });

        const mahiStore = createStore(
            reducers,
            {
                authReducer: {
                    authData: { user: mahiUser, token: 'mahi-token' },
                    loading: false,
                    error: false
                }
            },
            applyMiddleware(thunk)
        );

        render(
            <Provider store={mahiStore}>
                <MemoryRouter initialEntries={['/messages/conv_refresh_1']}>
                    <Routes>
                        <Route path="/messages" element={<Messages />} />
                        <Route path="/messages/:conversationId" element={<Messages />} />
                        <Route path="/profile/:id" element={<ProfileRouteSpy />} />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(MessageRequest.getConversationById).toHaveBeenCalledWith('conv_refresh_1');
            expect(MessageRequest.getMessages).toHaveBeenCalledWith('conv_refresh_1', { limit: 25, cursor: null });
            expect(screen.getAllByText('Persisted hello').length).toBeGreaterThanOrEqual(1);
        });

        // Global Sidebar Search still opens SearchModal in profile mode and navigates to /profile/:id
        const sidebarSearchBtns = screen.getAllByRole('button', { name: 'Search' });
        fireEvent.click(sidebarSearchBtns[0]);

        await waitFor(() => {
            expect(screen.getByPlaceholderText('Search users on Nexora...')).toBeInTheDocument();
        });

        const modalEl = document.querySelector('.search-modal');
        const zeelInModal = await within(modalEl).findByText('Zeel Patel');
        fireEvent.click(zeelInModal);

        await waitFor(() => {
            expect(screen.getByTestId('profile-route-page')).toHaveTextContent('Profile Page: zeel_101');
        });
    });
});
