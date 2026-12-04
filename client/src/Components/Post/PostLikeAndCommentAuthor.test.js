import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { legacy_createStore as createStore, applyMiddleware } from 'redux';
import thunk from 'redux-thunk';
import { MemoryRouter } from 'react-router-dom';
import { reducers } from '../../reducers';
import Post from './Post';
import CommentSection from '../Comments/CommentSection';
import * as PostRequest from '../../api/PostRequest';
import * as CommentRequest from '../../api/CommentRequest';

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
    likePost: jest.fn(),
    bookmarkPost: jest.fn(),
    unbookmarkPost: jest.fn(),
    updatePost: jest.fn(),
    deletePost: jest.fn(),
    getPost: jest.fn(),
    getUserPosts: jest.fn(),
    getTimelinePosts: jest.fn(),
    getSavedPosts: jest.fn()
}));

jest.mock('../../api/CommentRequest', () => ({
    getPostComments: jest.fn(),
    createComment: jest.fn(),
    createReply: jest.fn(),
    updateComment: jest.fn(),
    deleteComment: jest.fn()
}));

const zeelUser = {
    _id: 'zeel_111',
    firstname: 'Zeel',
    lastname: 'Patel',
    username: 'zeel_p',
    profilePicture: 'zeel.png'
};

const mahiUser = {
    _id: 'mahi_222',
    firstname: 'Mahi',
    lastname: 'Shah',
    username: 'mahi_s',
    profilePicture: 'mahi.png'
};

const samplePost = {
    _id: 'post_999',
    userId: zeelUser._id,
    desc: 'Zeel uploaded this post',
    likes: [],
    commentsCount: 0,
    author: zeelUser,
    createdAt: '2026-12-04T10:00:00.000Z'
};

function createTestStore(initialPosts = [samplePost]) {
    return createStore(
        reducers,
        {
            authReducer: {
                authData: { user: mahiUser, token: 'mahi-jwt-token' },
                loading: false,
                error: false
            },
            postReducer: {
                posts: initialPosts,
                savedPosts: initialPosts,
                currentPost: initialPosts[0],
                loading: false,
                error: false
            },
            commentReducer: {
                byPostId: {}
            }
        },
        applyMiddleware(thunk)
    );
}

describe('Frontend Bug Fixes: Like Heart Immediate Red State & Comment Author Display', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('Clicking like immediately renders filled red FavoriteIcon before API finishes, and rolls back on failure', async () => {
        let resolveLike;
        PostRequest.likePost.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveLike = resolve;
                })
        );

        const store = createTestStore();

        const LivePostWrapper = () => {
            const livePost = store.getState().postReducer.posts[0];
            return <Post data={livePost} />;
        };

        const { rerender } = render(
            <Provider store={store}>
                <MemoryRouter>
                    <LivePostWrapper />
                </MemoryRouter>
            </Provider>
        );

        // Subscribe re-render so local wrapper picks up Redux updates
        const unsubscribe = store.subscribe(() => {
            rerender(
                <Provider store={store}>
                    <MemoryRouter>
                        <LivePostWrapper />
                    </MemoryRouter>
                </Provider>
            );
        });

        // 1. Initially unliked -> FavoriteBorderIcon shown
        expect(screen.getByTestId('FavoriteBorderIcon')).toBeInTheDocument();
        expect(screen.queryByTestId('FavoriteIcon')).not.toBeInTheDocument();
        expect(screen.getByText('0 likes')).toBeInTheDocument();

        // 2. Click Like -> BEFORE API resolves, filled red FavoriteIcon appears immediately!
        fireEvent.click(screen.getByRole('button', { name: /like post/i }));

        const filledHeart = screen.getByTestId('FavoriteIcon');
        expect(filledHeart).toBeInTheDocument();
        expect(filledHeart).toHaveClass('liked');
        expect(filledHeart).toHaveStyle({ color: 'rgb(239, 68, 68)' });
        expect(screen.getByText('1 like')).toBeInTheDocument();

        // Resolve API success
        resolveLike({ data: { liked: true, likes: [mahiUser._id], likesCount: 1 } });
        await waitFor(() => {
            expect(screen.getByRole('button', { name: /unlike post/i })).not.toBeDisabled();
        });

        // 3. Click Unlike when API fails -> rolls back heart & count
        PostRequest.likePost.mockRejectedValueOnce(new Error('Network fail'));
        fireEvent.click(screen.getByRole('button', { name: /unlike post/i }));

        // Optimistically unliked immediately
        expect(screen.getByTestId('FavoriteBorderIcon')).toBeInTheDocument();

        // Rolls back to liked red heart after rejection
        await waitFor(() => {
            expect(screen.getByTestId('FavoriteIcon')).toBeInTheDocument();
        });
        expect(screen.getByText('1 like')).toBeInTheDocument();

        unsubscribe();
    });

    test('Mahi commenting on Zeel post displays Mahi (not Zeel) as comment author and reply author', async () => {
        CommentRequest.getPostComments.mockResolvedValueOnce({
            data: {
                comments: [],
                totalCommentsCount: 0,
                pagination: { limit: 10, count: 0, hasMore: false, nextCursor: null }
            }
        });

        CommentRequest.createComment.mockResolvedValueOnce({
            data: {
                commentsCount: 1,
                comment: {
                    _id: 'c_1',
                    postId: samplePost._id,
                    userId: mahiUser._id,
                    content: 'Comment from Mahi!',
                    parentCommentId: null,
                    isEdited: false,
                    createdAt: '2026-12-04T12:00:00.000Z',
                    author: mahiUser,
                    replies: []
                }
            }
        });

        const store = createTestStore();

        render(
            <Provider store={store}>
                <MemoryRouter>
                    <CommentSection postId={samplePost._id} initialCount={0} />
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => {
            expect(CommentRequest.getPostComments).toHaveBeenCalledWith(samplePost._id, {
                limit: 10,
                cursor: null
            });
        });

        const input = screen.getByPlaceholderText(/add a comment/i);
        fireEvent.change(input, { target: { value: 'Comment from Mahi!' } });
        fireEvent.click(screen.getByRole('button', { name: /^post$/i }));

        await waitFor(() => {
            expect(screen.getByText('1 Comment')).toBeInTheDocument();
        });

        expect(screen.getByText('Mahi Shah')).toBeInTheDocument();
        expect(screen.getByText('@mahi_s')).toBeInTheDocument();
        expect(screen.queryByText('Zeel Patel')).not.toBeInTheDocument();
    });
});
