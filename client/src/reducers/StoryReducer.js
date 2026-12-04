const initialState = {
    stories: [],
    groups: [],
    loading: false,
    uploading: false,
    error: null
};

const isClientStoryActive = (story, nowMs = Date.now()) => {
    if (!story || !story._id) return false;
    if (story.expiresAt) {
        const expMs = new Date(story.expiresAt).getTime();
        if (!Number.isNaN(expMs) && expMs <= nowMs) {
            return false;
        }
    }
    return true;
};

export const buildStoryGroups = (stories = [], currentUserId = null) => {
    const nowMs = Date.now();
    const active = (stories || []).filter((s) => isClientStoryActive(s, nowMs));
    const currentStr = currentUserId ? String(currentUserId) : '';
    const map = new Map();

    const sorted = [...active].sort(
        (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
    );

    for (const s of sorted) {
        const uid = String(s.userId || s.author?._id || '');
        if (!uid) continue;

        if (!map.has(uid)) {
            map.set(uid, {
                userId: uid,
                owner: s.author || { _id: uid },
                stories: [],
                hasUnviewed: false,
                latestCreatedAt: s.createdAt || null
            });
        }
        const grp = map.get(uid);
        grp.stories.push(s);
        if (!s.hasViewed) {
            grp.hasUnviewed = true;
        }
        if (
            s.createdAt &&
            (!grp.latestCreatedAt || new Date(s.createdAt) > new Date(grp.latestCreatedAt))
        ) {
            grp.latestCreatedAt = s.createdAt;
        }
    }

    return Array.from(map.values()).sort((a, b) => {
        if (currentStr && a.userId === currentStr) return -1;
        if (currentStr && b.userId === currentStr) return 1;
        return new Date(b.latestCreatedAt || 0).getTime() - new Date(a.latestCreatedAt || 0).getTime();
    });
};

const storyReducer = (state = initialState, action) => {
    switch (action.type) {
        case 'STORIES_FETCH_START':
            return { ...state, loading: true, error: null };

        case 'STORIES_FETCH_SUCCESS': {
            const incomingStories = Array.isArray(action.data?.stories) ? action.data.stories : [];
            const activeStories = incomingStories.filter((s) => isClientStoryActive(s));
            const groups = buildStoryGroups(activeStories, action.currentUserId);
            return {
                ...state,
                stories: activeStories,
                groups,
                loading: false,
                error: null
            };
        }

        case 'STORIES_FETCH_FAIL':
            return {
                ...state,
                loading: false,
                error: action.error || 'Failed to load stories'
            };

        case 'STORY_UPLOAD_START':
            return { ...state, uploading: true, error: null };

        case 'STORY_UPLOAD_SUCCESS': {
            const created = action.story;
            if (!created || !created._id) {
                return { ...state, uploading: false };
            }
            const nextStories = [
                ...state.stories.filter((s) => String(s._id) !== String(created._id)),
                created
            ];
            return {
                ...state,
                stories: nextStories,
                groups: buildStoryGroups(nextStories, action.currentUserId || created.userId),
                uploading: false,
                error: null
            };
        }

        case 'STORY_UPLOAD_FAIL':
            return {
                ...state,
                uploading: false,
                error: action.error || 'Failed to publish story'
            };

        case 'STORY_VIEWED': {
            const targetId = String(action.storyId || '');
            if (!targetId) return state;
            const nextStories = state.stories.map((s) =>
                String(s._id) === targetId ? { ...s, hasViewed: true } : s
            );
            return {
                ...state,
                stories: nextStories,
                groups: buildStoryGroups(nextStories, action.currentUserId)
            };
        }

        case 'STORY_UPDATED': {
            const updated = action.story;
            if (!updated || !updated._id) return state;
            const nextStories = state.stories.map((s) =>
                String(s._id) === String(updated._id) ? { ...s, ...updated } : s
            );
            return {
                ...state,
                stories: nextStories,
                groups: buildStoryGroups(nextStories, action.currentUserId)
            };
        }

        case 'STORY_DELETED': {
            const deletedId = String(action.storyId || '');
            if (!deletedId) return state;
            const nextStories = state.stories.filter((s) => String(s._id) !== deletedId);
            return {
                ...state,
                stories: nextStories,
                groups: buildStoryGroups(nextStories, action.currentUserId)
            };
        }

        case 'LOG_OUT':
        case 'AUTH_SUCCESS':
            return { ...initialState };

        default:
            return state;
    }
};

export default storyReducer;
