import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { legacy_createStore as createStore, applyMiddleware } from 'redux';
import thunk from 'redux-thunk';
import { MemoryRouter } from 'react-router-dom';
import { reducers } from '../../reducers';
import Stories from './Stories';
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
    _id: 'mahi_222',
    firstname: 'Mahi',
    lastname: 'Shah',
    username: 'mahi_s',
    profilePicture: 'mahi.png'
};

const zeelUser = {
    _id: 'zeel_111',
    firstname: 'Zeel',
    lastname: 'Patel',
    username: 'zeel_p',
    profilePicture: 'zeel.png'
};

function createTestStore(initialPosts = []) {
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
                savedPosts: [],
                currentPost: null,
                loading: false,
                loadingMore: false,
                hasMore: false,
                nextCursor: null,
                feedError: null,
                feedMoreError: null,
                error: false,
                uploading: false
            }
        },
        applyMiddleware(thunk)
    );
}

describe('Nexora Stories UI (Create Story, Feed Isolation, Viewer & Expiration)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        global.URL.createObjectURL = jest.fn(() => 'blob:mock-story-preview');
        global.URL.revokeObjectURL = jest.fn();
        StoryRequest.cleanupStoryMedia.mockResolvedValue({ data: { cleaned: true } });
        StoryRequest.viewStory.mockResolvedValue({ data: { hasViewed: true } });
    });

    test('uploading a story opens Create Story modal, renders preview, publishes via Story API, and NEVER modifies postReducer', async () => {
        const futureIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        const expiredIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();

        StoryRequest.getActiveStories.mockResolvedValue({
            data: {
                stories: [
                    {
                        _id: 'story_expired_hidden',
                        userId: zeelUser._id,
                        mediaType: 'image',
                        filename: 'nexora-1700000000001-aaaa1111bbbb2222.png',
                        caption: 'Expired story',
                        createdAt: new Date(Date.now() - 25 * 3600 * 1000).toISOString(),
                        expiresAt: expiredIso,
                        author: zeelUser
                    }
                ],
                groups: []
            }
        });

        StoryRequest.uploadStoryImage.mockResolvedValue({
            data: {
                filename: 'nexora-1700000000999-1111222233334444.png',
                mimeType: 'image/png',
                size: 2048,
                uploadToken: 'story-upload-jwt'
            }
        });

        StoryRequest.createStory.mockResolvedValue({
            data: {
                story: {
                    _id: 'story_mahi_new',
                    userId: mahiUser._id,
                    mediaType: 'image',
                    filename: 'nexora-1700000000999-1111222233334444.png',
                    caption: 'Golden hour walk',
                    likesCount: 0,
                    isLikedByCurrentUser: false,
                    hasViewed: true,
                    viewersCount: 0,
                    viewers: [],
                    createdAt: new Date().toISOString(),
                    expiresAt: futureIso,
                    author: mahiUser
                }
            }
        });

        const store = createTestStore([]);

        const { container } = render(
            <Provider store={store}>
                <MemoryRouter>
                    <Stories />
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => expect(StoryRequest.getActiveStories).toHaveBeenCalledTimes(1));

        // Expired story must not be displayed
        expect(screen.queryByLabelText(/View Zeel's story/i)).not.toBeInTheDocument();

        // Click Add Story -> opens "Create Story" modal (NOT Create Post)
        fireEvent.click(screen.getByRole('button', { name: 'Create Story' }));
        expect(screen.getByRole('dialog', { name: 'Create Story' })).toBeInTheDocument();
        expect(screen.queryByText('Create Post')).not.toBeInTheDocument();

        // Select an image file and verify preview appears
        const fileInput = container.querySelector('input[type="file"][accept*="image/jpeg"]');
        const mockFile = new File(['fake-png'], 'sunset.png', { type: 'image/png' });
        fireEvent.change(fileInput, { target: { files: [mockFile] } });

        expect(screen.getByAltText('Story preview')).toHaveAttribute('src', 'blob:mock-story-preview');

        // Enter optional caption and publish
        fireEvent.change(screen.getByPlaceholderText(/optional caption/i), {
            target: { value: 'Golden hour walk' }
        });
        fireEvent.click(screen.getAllByRole('button', { name: 'Publish Story' })[0]);

        await waitFor(() => expect(StoryRequest.createStory).toHaveBeenCalledTimes(1));
        expect(StoryRequest.uploadStoryImage).toHaveBeenCalledTimes(1);
        expect(StoryRequest.createStory).toHaveBeenCalledWith(
            expect.objectContaining({
                mediaType: 'image',
                filename: 'nexora-1700000000999-1111222233334444.png',
                caption: 'Golden hour walk'
            })
        );

        // Immediately shown in Stories section with story ring; postReducer remains empty
        expect(screen.getByRole('button', { name: 'View your story' })).toBeInTheDocument();
        expect(store.getState().postReducer.posts).toHaveLength(0);
    });

    test('story viewer displays image & video stories, navigates next/prev, likes, and shows owner-only viewers + delete', async () => {
        const now = Date.now();
        const futureIso = new Date(now + 22 * 3600 * 1000).toISOString();

        const mahiImageStory = {
            _id: 'story_mahi_1',
            userId: mahiUser._id,
            mediaType: 'image',
            filename: 'nexora-1700000001111-aaaa1111bbbb2222.jpg',
            caption: 'Morning coffee',
            likesCount: 0,
            isLikedByCurrentUser: false,
            hasViewed: true,
            viewersCount: 1,
            viewers: [{ userId: zeelUser._id, viewedAt: new Date(now - 60000).toISOString(), user: zeelUser }],
            createdAt: new Date(now - 120000).toISOString(),
            expiresAt: futureIso,
            author: mahiUser
        };

        const zeelVideoStory = {
            _id: 'story_zeel_1',
            userId: zeelUser._id,
            mediaType: 'video',
            filename: 'nexora-1700000002222-cccc3333dddd4444.mp4',
            caption: 'Concert clip',
            likesCount: 2,
            isLikedByCurrentUser: false,
            hasViewed: false,
            createdAt: new Date(now - 300000).toISOString(),
            expiresAt: futureIso,
            author: zeelUser
        };

        StoryRequest.getActiveStories.mockResolvedValue({
            data: {
                stories: [mahiImageStory, zeelVideoStory],
                groups: []
            }
        });
        StoryRequest.getStoryViewers.mockResolvedValue({
            data: {
                storyId: mahiImageStory._id,
                viewersCount: 1,
                viewers: [
                    { userId: zeelUser._id, viewedAt: new Date(now - 60000).toISOString(), user: zeelUser }
                ]
            }
        });
        StoryRequest.toggleLikeStory.mockResolvedValue({
            data: {
                liked: true,
                story: { ...zeelVideoStory, likesCount: 3, isLikedByCurrentUser: true }
            }
        });
        StoryRequest.deleteStory.mockResolvedValue({
            data: { storyId: mahiImageStory._id }
        });

        const store = createTestStore([]);
        const { container } = render(
            <Provider store={store}>
                <MemoryRouter>
                    <Stories />
                </MemoryRouter>
            </Provider>
        );

        await waitFor(() => expect(screen.getByRole('button', { name: 'View your story' })).toBeInTheDocument());

        // Open own story -> owner sees viewers count ("Seen by 1") and viewer identity
        fireEvent.click(screen.getByRole('button', { name: 'View your story' }));
        expect(screen.getByText('Morning coffee')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'View story viewers' }));
        await waitFor(() => expect(screen.getByText('Zeel Patel')).toBeInTheDocument());
        fireEvent.click(screen.getByRole('button', { name: 'Close viewers list' }));

        // Navigate to next story (Zeel's video story)
        fireEvent.click(screen.getByRole('button', { name: 'Next story' }));
        await waitFor(() => expect(StoryRequest.viewStory).toHaveBeenCalledWith(zeelVideoStory._id));
        expect(screen.getByText('Concert clip')).toBeInTheDocument();
        expect(container.querySelector('video.story-viewer-video')).toBeInTheDocument();

        // Non-owner must NOT see viewers button or delete button
        expect(screen.queryByRole('button', { name: 'View story viewers' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Delete story' })).not.toBeInTheDocument();

        // Like Zeel's story
        fireEvent.click(screen.getByRole('button', { name: 'Like story' }));
        await waitFor(() => expect(StoryRequest.toggleLikeStory).toHaveBeenCalledWith(zeelVideoStory._id));
        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Like story' })).toHaveTextContent('3')
        );

        // Navigate back to own story and delete it
        fireEvent.click(screen.getByRole('button', { name: 'Previous story' }));
        fireEvent.click(screen.getByRole('button', { name: 'Delete story' }));
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        await waitFor(() => expect(StoryRequest.deleteStory).toHaveBeenCalledWith(mahiImageStory._id));
    });
});
