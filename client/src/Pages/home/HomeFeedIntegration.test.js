import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { legacy_createStore as createStore, applyMiddleware } from 'redux';
import thunk from 'redux-thunk';
import { MemoryRouter } from 'react-router-dom';
import { reducers } from '../../reducers';
import PostSide from '../../Components/PostSide/PostSide';
import * as PostRequest from '../../api/PostRequest';
import * as StoryRequest from '../../api/StoryRequest';

jest.mock('../../api/ApiClient', () => ({
    __esModule: true,
    default: {
        get: jest.fn(),
        post: jest.fn(),
        put: jest.fn(),
        delete: jest.fn()
    }
}));

jest.mock('../../api/PostRequest', () => ({
    getTimelinePosts: jest.fn(),
    getUserPosts: jest.fn(),
    getPost: jest.fn(),
    updatePost: jest.fn(),
    deletePost: jest.fn(),
    likePost: jest.fn(),
    bookmarkPost: jest.fn(),
    unbookmarkPost: jest.fn(),
    getSavedPosts: jest.fn()
}));

jest.mock('../../api/StoryRequest', () => ({
    uploadStoryImage: jest.fn(),
    uploadStoryVideo: jest.fn(),
    cleanupStoryMedia: jest.fn(),
    createStory: jest.fn(),
    getActiveStories: jest.fn(),
    getStoryById: jest.fn(),
    viewStory: jest.fn(),
    toggleLikeStory: jest.fn(),
    getStoryViewers: jest.fn(),
    deleteStory: jest.fn()
}));

const mahiUser = {
    _id: 'mahi_home_1',
    firstname: 'Mahi',
    lastname: 'Shah',
    username: 'mahi_s',
    profilePicture: 'mahi.png',
    following: ['zeel_home_2'],
    followers: []
};

const zeelUser = {
    _id: 'zeel_home_2',
    firstname: 'Zeel',
    lastname: 'Patel',
    username: 'zeel_p',
    profilePicture: 'zeel.png'
};

function createHomeStore(userOverrides = {}) {
    return createStore(
        reducers,
        {
            authReducer: {
                authData: { user: { ...mahiUser, ...userOverrides }, token: 'home-jwt' },
                loading: false,
                error: false
            }
        },
        applyMiddleware(thunk)
    );
}

describe('Nexora Homepage Following Feed & Stories Integration', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        StoryRequest.viewStory.mockResolvedValue({ data: { hasViewed: true } });
    });

    test('renders Stories bar (following scope) and Posts feed, supports Refresh, deduplicated Load More pagination, and reacts immediately to FOLLOW_USER / UNFOLLOW_USER', async () => {
        const future = new Date(Date.now() + 20 * 3600 * 1000).toISOString();

        StoryRequest.getActiveStories.mockResolvedValue({
            data: {
                stories: [
                    {
                        _id: 'st_zeel_1',
                        userId: zeelUser._id,
                        mediaType: 'image',
                        filename: 'nexora-1700000010001-aaaa1111bbbb2222.png',
                        caption: 'Zeel live story',
                        hasViewed: false,
                        createdAt: new Date().toISOString(),
                        expiresAt: future,
                        author: zeelUser
                    }
                ],
                groups: []
            }
        });

        PostRequest.getTimelinePosts
            .mockResolvedValueOnce({
                data: {
                    posts: [
                        {
                            _id: 'post_1',
                            userId: zeelUser._id,
                            desc: 'Followed post page 1',
                            likes: [],
                            commentsCount: 0,
                            createdAt: new Date().toISOString(),
                            author: zeelUser
                        }
                    ],
                    pagination: { limit: 10, count: 1, hasMore: true, nextCursor: 'cursor_1' }
                }
            })
            .mockResolvedValueOnce({
                data: {
                    // Intentionally returns duplicate post_1 + new post_2 to verify deduplication
                    posts: [
                        {
                            _id: 'post_1',
                            userId: zeelUser._id,
                            desc: 'Followed post page 1',
                            likes: [],
                            commentsCount: 0,
                            createdAt: new Date().toISOString(),
                            author: zeelUser
                        },
                        {
                            _id: 'post_2',
                            userId: mahiUser._id,
                            desc: 'Own post page 2',
                            likes: [],
                            commentsCount: 0,
                            createdAt: new Date(Date.now() - 60000).toISOString(),
                            author: mahiUser
                        }
                    ],
                    pagination: { limit: 10, count: 2, hasMore: false, nextCursor: null }
                }
            })
            .mockResolvedValue({
                data: {
                    posts: [
                        {
                            _id: 'post_refreshed',
                            userId: zeelUser._id,
                            desc: 'Refreshed newest post',
                            likes: [],
                            commentsCount: 0,
                            createdAt: new Date().toISOString(),
                            author: zeelUser
                        }
                    ],
                    pagination: { limit: 10, count: 1, hasMore: false, nextCursor: null }
                }
            });

        const store = createHomeStore();
        render(
            <Provider store={store}>
                <MemoryRouter>
                    <PostSide onOpenCreate={jest.fn()} onOpenSearch={jest.fn()} />
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => expect(StoryRequest.getActiveStories).toHaveBeenCalledWith({ scope: 'following' }));
        await waitFor(() => expect(screen.getByText('Followed post page 1')).toBeInTheDocument());
        expect(screen.getByRole('region', { name: 'Stories' })).toBeInTheDocument();
        expect(screen.getByText('@zeel_p')).toBeInTheDocument();

        // Stories must never render inside posts and posts must never render in Stories
        expect(store.getState().storyReducer.stories).toHaveLength(1);
        expect(store.getState().postReducer.posts).toHaveLength(1);

        // Load More Posts deduplicates post_1 and appends post_2
        fireEvent.click(screen.getByRole('button', { name: 'Load More Posts' }));
        await waitFor(() => expect(screen.getByText('Own post page 2')).toBeInTheDocument());
        expect(screen.getAllByText('Followed post page 1')).toHaveLength(1);

        // Refresh button refreshes both Posts and Stories
        const storyCallsBeforeRefresh = StoryRequest.getActiveStories.mock.calls.length;
        fireEvent.click(screen.getByRole('button', { name: 'Refresh feed' }));
        await waitFor(() => expect(screen.getByText('Refreshed newest post')).toBeInTheDocument());
        expect(StoryRequest.getActiveStories.mock.calls.length).toBeGreaterThan(storyCallsBeforeRefresh);

        // Unfollow dispatches UNFOLLOW_USER -> automatically re-fetches timeline & stories without logout/login
        const timelineCallsBeforeUnfollow = PostRequest.getTimelinePosts.mock.calls.length;
        store.dispatch({ type: 'UNFOLLOW_USER', data: zeelUser._id });
        await waitFor(() =>
            expect(PostRequest.getTimelinePosts.mock.calls.length).toBeGreaterThan(timelineCallsBeforeUnfollow)
        );
    });

    test('renders context-aware empty state when user is not following anyone', async () => {
        StoryRequest.getActiveStories.mockResolvedValue({ data: { stories: [], groups: [] } });
        PostRequest.getTimelinePosts.mockResolvedValue({
            data: { posts: [], pagination: { limit: 10, count: 0, hasMore: false, nextCursor: null } }
        });

        const store = createHomeStore({ following: [] });
        const onOpenSearch = jest.fn();
        render(
            <Provider store={store}>
                <MemoryRouter>
                    <PostSide onOpenCreate={jest.fn()} onOpenSearch={onOpenSearch} />
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => expect(screen.getByText('Your Following Feed is Empty')).toBeInTheDocument());
        fireEvent.click(screen.getByRole('button', { name: /find people/i }));
        expect(onOpenSearch).toHaveBeenCalledTimes(1);
    });
});
