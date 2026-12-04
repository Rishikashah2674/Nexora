import React, { useState, useEffect, useCallback } from 'react';
import './Stories.css';
import { useDispatch, useSelector } from 'react-redux';
import {
  fetchActiveStories,
  markStoryViewed,
  likeUnlikeStory,
  removeStory
} from '../../actions/StoryAction';
import { getStoryViewers } from '../../api/StoryRequest';
import { resolveMediaUrl } from '../../utils/mediaUtils';
import CreateStoryModal from './CreateStoryModal';

import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import FavoriteIcon from '@mui/icons-material/Favorite';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';

const IMAGE_STORY_DURATION_MS = 5000;

const formatStoryTime = (isoDate) => {
  if (!isoDate) return 'Just now';
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return 'Just now';
  const diffMins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  return `${diffHours}h ago`;
};

const Stories = () => {
  const dispatch = useDispatch();
  const { user } = useSelector((state) => state.authReducer.authData || {});
  const storyState = useSelector((state) => state.storyReducer || {});
  const rawGroups = Array.isArray(storyState.groups) ? storyState.groups : [];
  const serverPublic = process.env.REACT_APP_PUBLIC_FOLDER || 'http://localhost:5000/images/';

  const [createStoryOpen, setCreateStoryOpen] = useState(false);
  const [viewerPos, setViewerPos] = useState(null); // { groupIndex, storyIndex }
  const [viewersOpen, setViewersOpen] = useState(false);
  const [viewersList, setViewersList] = useState([]);
  const [viewersLoading, setViewersLoading] = useState(false);
  const [likePending, setLikePending] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [viewerError, setViewerError] = useState('');

  const followingKey = Array.isArray(user?.following)
    ? user.following.map(String).join(',')
    : '';

  useEffect(() => {
    if (user?._id) {
      dispatch(fetchActiveStories({ scope: 'following' })).catch(() => {
        // Non-blocking error captured in storyReducer
      });
    }
  }, [user?._id, followingKey, dispatch]);

  // Prune any client-expired stories at render time
  const activeGroups = rawGroups
    .map((group) => ({
      ...group,
      stories: (group.stories || []).filter(
        (s) => !s.expiresAt || new Date(s.expiresAt).getTime() > Date.now()
      )
    }))
    .filter((group) => group.stories.length > 0);

  const currentUserId = user?._id ? String(user._id) : '';
  const myGroupIndex = activeGroups.findIndex((g) => String(g.userId) === currentUserId);
  const myGroup = myGroupIndex >= 0 ? activeGroups[myGroupIndex] : null;
  const otherGroups = activeGroups.filter((g) => String(g.userId) !== currentUserId);

  const activeGroup = viewerPos ? activeGroups[viewerPos.groupIndex] || null : null;
  const activeStory = activeGroup ? activeGroup.stories?.[viewerPos.storyIndex] || null : null;
  const isOwnActiveStory = Boolean(activeStory && String(activeStory.userId) === currentUserId);

  const closeViewer = useCallback(() => {
    setViewerPos(null);
    setViewersOpen(false);
    setViewersList([]);
    setDeleteConfirm(false);
    setViewerError('');
  }, []);

  const handleNextStory = useCallback(() => {
    if (!viewerPos || !activeGroup) return;
    setViewersOpen(false);
    setDeleteConfirm(false);
    setViewerError('');

    if (viewerPos.storyIndex + 1 < activeGroup.stories.length) {
      setViewerPos({
        groupIndex: viewerPos.groupIndex,
        storyIndex: viewerPos.storyIndex + 1
      });
    } else if (viewerPos.groupIndex + 1 < activeGroups.length) {
      setViewerPos({
        groupIndex: viewerPos.groupIndex + 1,
        storyIndex: 0
      });
    } else {
      closeViewer();
    }
  }, [viewerPos, activeGroup, activeGroups.length, closeViewer]);

  const handlePrevStory = useCallback(() => {
    if (!viewerPos) return;
    setViewersOpen(false);
    setDeleteConfirm(false);
    setViewerError('');

    if (viewerPos.storyIndex > 0) {
      setViewerPos({
        groupIndex: viewerPos.groupIndex,
        storyIndex: viewerPos.storyIndex - 1
      });
    } else if (viewerPos.groupIndex > 0) {
      const prevGroup = activeGroups[viewerPos.groupIndex - 1];
      setViewerPos({
        groupIndex: viewerPos.groupIndex - 1,
        storyIndex: Math.max(0, (prevGroup?.stories?.length || 1) - 1)
      });
    }
  }, [viewerPos, activeGroups]);

  // Record view automatically when opening another user's story
  useEffect(() => {
    if (!activeStory?._id || !currentUserId) return;
    if (String(activeStory.userId) !== currentUserId && !activeStory.hasViewed) {
      dispatch(markStoryViewed(activeStory._id));
    }
  }, [activeStory?._id, activeStory?.userId, activeStory?.hasViewed, currentUserId, dispatch]);

  // Auto-advance timer for image stories (pauses while viewers drawer or delete confirm is open)
  useEffect(() => {
    if (!activeStory || activeStory.mediaType === 'video' || viewersOpen || deleteConfirm) {
      return undefined;
    }
    const timer = setTimeout(() => {
      handleNextStory();
    }, IMAGE_STORY_DURATION_MS);
    return () => clearTimeout(timer);
  }, [activeStory, viewersOpen, deleteConfirm, handleNextStory]);

  // Keyboard navigation in story viewer
  useEffect(() => {
    if (!activeStory) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        closeViewer();
      } else if (e.key === 'ArrowRight') {
        handleNextStory();
      } else if (e.key === 'ArrowLeft') {
        handlePrevStory();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeStory, closeViewer, handleNextStory, handlePrevStory]);

  const openGroupAt = (groupUserId) => {
    const idx = activeGroups.findIndex((g) => String(g.userId) === String(groupUserId));
    if (idx < 0) return;
    const group = activeGroups[idx];
    const firstUnviewed = group.stories.findIndex((s) => !s.hasViewed);
    setViewersOpen(false);
    setDeleteConfirm(false);
    setViewerError('');
    setViewerPos({
      groupIndex: idx,
      storyIndex: firstUnviewed >= 0 ? firstUnviewed : 0
    });
  };

  const handleLikeStory = async () => {
    if (!activeStory?._id || likePending) return;
    setLikePending(true);
    setViewerError('');
    try {
      await dispatch(likeUnlikeStory(activeStory._id));
    } catch (err) {
      setViewerError(err?.response?.data?.message || 'Unable to update reaction.');
    } finally {
      setLikePending(false);
    }
  };

  const handleToggleViewers = async () => {
    if (!activeStory?._id || !isOwnActiveStory) return;
    if (viewersOpen) {
      setViewersOpen(false);
      return;
    }

    setViewersOpen(true);
    setViewersLoading(true);
    setViewerError('');
    try {
      const { data } = await getStoryViewers(activeStory._id);
      setViewersList(Array.isArray(data?.viewers) ? data.viewers : []);
    } catch (err) {
      setViewerError(err?.response?.data?.message || 'Could not load story viewers.');
    } finally {
      setViewersLoading(false);
    }
  };

  const handleConfirmDeleteStory = async () => {
    if (!activeStory?._id || !isOwnActiveStory || deleting) return;
    setDeleting(true);
    setViewerError('');
    try {
      const remainingInGroup = (activeGroup?.stories?.length || 0) - 1;
      await dispatch(removeStory(activeStory._id));
      setDeleteConfirm(false);
      if (remainingInGroup <= 0) {
        closeViewer();
      } else if (viewerPos.storyIndex >= remainingInGroup) {
        setViewerPos({
          groupIndex: viewerPos.groupIndex,
          storyIndex: Math.max(0, remainingInGroup - 1)
        });
      }
    } catch (err) {
      setViewerError(err?.response?.data?.message || 'Failed to delete story.');
    } finally {
      setDeleting(false);
    }
  };

  const canGoPrev = Boolean(
    viewerPos && (viewerPos.storyIndex > 0 || viewerPos.groupIndex > 0)
  );
  const canGoNext = Boolean(
    viewerPos &&
      activeGroup &&
      (viewerPos.storyIndex + 1 < activeGroup.stories.length ||
        viewerPos.groupIndex + 1 < activeGroups.length)
  );

  const ownAvatar = user?.profilePicture
    ? serverPublic + user.profilePicture
    : serverPublic + 'defaultProfile.png';

  return (
    <>
      <section className="stories-bar" aria-label="Stories">
        {/* Current User Story Slot */}
        <div className="story-item current-user-story">
          <div className={`story-avatar-container ${myGroup ? 'has-ring' : 'no-ring'}`}>
            <button
              type="button"
              className="story-avatar-button"
              aria-label={myGroup ? 'View your story' : 'Your story circle'}
              onClick={() => {
                if (myGroup && myGroup.stories.length > 0) {
                  openGroupAt(currentUserId);
                } else {
                  setCreateStoryOpen(true);
                }
              }}
            >
              <img
                src={ownAvatar}
                alt="Your story"
                className="story-avatar"
                onError={(e) => {
                  e.target.onerror = null;
                  e.target.src = serverPublic + 'defaultProfile.png';
                }}
              />
            </button>
            <button
              type="button"
              className="add-story-badge"
              title="Create Story"
              aria-label="Create Story"
              onClick={() => setCreateStoryOpen(true)}
            >
              <AddIcon style={{ fontSize: 13 }} />
            </button>
          </div>
          <span
            className="story-username"
            onClick={() => {
              if (myGroup && myGroup.stories.length > 0) {
                openGroupAt(currentUserId);
              } else {
                setCreateStoryOpen(true);
              }
            }}
          >
            {myGroup ? 'Your story' : 'Add story'}
          </span>
        </div>

        {/* Active Stories from Followed Users */}
        {storyState.loading && activeGroups.length === 0 ? (
          <div className="story-loading-strip" aria-label="Loading stories">
            {[1, 2, 3].map((idx) => (
              <div key={idx} className="story-skeleton-item">
                <div className="story-skeleton-circle" />
                <div className="story-skeleton-label" />
              </div>
            ))}
          </div>
        ) : storyState.error && activeGroups.length === 0 ? (
          <div className="story-status-hint error">
            <span>Could not load stories.</span>
            <button
              type="button"
              className="story-retry-link"
              onClick={() => dispatch(fetchActiveStories({ scope: 'following' })).catch(() => {})}
            >
              Retry
            </button>
          </div>
        ) : otherGroups.length === 0 ? (
          <div className="story-status-hint">
            <span>Stories from accounts you follow appear here for 24h.</span>
          </div>
        ) : (
          otherGroups.map((group) => {
            const owner = group.owner || {};
            const ownerAvatar = owner.profilePicture
              ? serverPublic + owner.profilePicture
              : serverPublic + 'defaultProfile.png';
            const displayName = owner.firstname || owner.username || 'Member';
            const labelHandle = owner.username ? `@${owner.username}` : displayName;

            return (
              <button
                type="button"
                key={group.userId}
                className="story-item"
                onClick={() => openGroupAt(group.userId)}
                aria-label={`View ${displayName}'s story`}
              >
                <div
                  className={`story-avatar-container ${
                    group.hasUnviewed ? 'has-ring' : 'viewed-ring'
                  }`}
                >
                  <img
                    src={ownerAvatar}
                    alt={displayName}
                    className="story-avatar"
                    onError={(e) => {
                      e.target.onerror = null;
                      e.target.src = serverPublic + 'defaultProfile.png';
                    }}
                  />
                </div>
                <span className="story-username">{labelHandle}</span>
              </button>
            );
          })
        )}
      </section>

      {/* Dedicated Create Story Modal */}
      <CreateStoryModal
        isOpen={createStoryOpen}
        onClose={() => setCreateStoryOpen(false)}
        onCreated={() => {
          // Immediately kept in Redux storyReducer and highlighted in Stories bar
        }}
      />

      {/* Fullscreen Story Viewer Modal */}
      {activeStory && activeGroup && (
        <div
          className="story-viewer-backdrop"
          onClick={closeViewer}
          role="dialog"
          aria-modal="true"
          aria-label="Story viewer"
        >
          <div className="story-viewer-modal" onClick={(e) => e.stopPropagation()}>
            {/* Segmented Progress Indicator */}
            <div className="story-progress-segments">
              {activeGroup.stories.map((item, idx) => {
                const isDone = idx < viewerPos.storyIndex;
                const isCurrent = idx === viewerPos.storyIndex;
                return (
                  <div key={item._id} className="story-progress-bar">
                    <div
                      key={`${item._id}-${isCurrent ? 'active' : idx}`}
                      className={`story-progress-fill ${
                        isDone ? 'completed' : isCurrent ? 'active' : ''
                      } ${isCurrent && activeStory.mediaType === 'video' ? 'video-static' : ''}`}
                    />
                  </div>
                );
              })}
            </div>

            {/* Header: Owner Profile, Username, Upload Time & Controls */}
            <div className="story-viewer-header">
              <div className="story-viewer-author">
                <img
                  src={
                    activeStory.author?.profilePicture
                      ? serverPublic + activeStory.author.profilePicture
                      : serverPublic + 'defaultProfile.png'
                  }
                  alt={activeStory.author?.firstname || 'User'}
                  className="story-viewer-avatar"
                  onError={(e) => {
                    e.target.onerror = null;
                    e.target.src = serverPublic + 'defaultProfile.png';
                  }}
                />
                <div className="story-viewer-author-meta">
                  <span className="story-viewer-name">
                    {`${activeStory.author?.firstname || ''} ${
                      activeStory.author?.lastname || ''
                    }`.trim() || 'Nexora Member'}
                    {activeStory.author?.username ? ` • @${activeStory.author.username}` : ''}
                  </span>
                  <span className="story-viewer-time">
                    {formatStoryTime(activeStory.createdAt)}
                  </span>
                </div>
              </div>

              <div className="story-viewer-top-actions">
                {isOwnActiveStory && (
                  <button
                    type="button"
                    className="story-icon-action-btn danger"
                    onClick={() => setDeleteConfirm((prev) => !prev)}
                    aria-label="Delete story"
                    title="Delete story"
                  >
                    <DeleteOutlineIcon fontSize="small" />
                  </button>
                )}
                <button
                  type="button"
                  className="story-close-btn"
                  onClick={closeViewer}
                  aria-label="Close story"
                >
                  <CloseIcon />
                </button>
              </div>
            </div>

            {/* Delete confirmation inline bar */}
            {deleteConfirm && isOwnActiveStory && (
              <div className="story-delete-confirm-bar">
                <span>Delete this story?</span>
                <div className="story-delete-confirm-actions">
                  <button
                    type="button"
                    className="nex-btn-secondary story-mini-btn"
                    onClick={() => setDeleteConfirm(false)}
                    disabled={deleting}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="story-confirm-del-btn"
                    onClick={handleConfirmDeleteStory}
                    disabled={deleting}
                  >
                    {deleting ? 'Deleting...' : 'Delete'}
                  </button>
                </div>
              </div>
            )}

            {/* Main Media Stage */}
            <div className="story-viewer-media">
              {canGoPrev && (
                <button
                  type="button"
                  className="story-nav-btn prev"
                  onClick={handlePrevStory}
                  aria-label="Previous story"
                >
                  <ChevronLeftIcon />
                </button>
              )}

              {activeStory.mediaType === 'video' ? (
                <video
                  key={activeStory._id}
                  src={resolveMediaUrl(activeStory, 'video')}
                  controls
                  autoPlay
                  playsInline
                  onEnded={handleNextStory}
                  className="story-viewer-video"
                />
              ) : (
                <img
                  key={activeStory._id}
                  src={resolveMediaUrl(activeStory, 'image')}
                  alt={activeStory.caption || 'Story'}
                />
              )}

              {canGoNext && (
                <button
                  type="button"
                  className="story-nav-btn next"
                  onClick={handleNextStory}
                  aria-label="Next story"
                >
                  <ChevronRightIcon />
                </button>
              )}

              {activeStory.caption && (
                <div className="story-viewer-caption">{activeStory.caption}</div>
              )}
            </div>

            {/* Viewer Error */}
            {viewerError && (
              <div className="story-viewer-error" role="alert">
                {viewerError}
              </div>
            )}

            {/* Footer Actions: Like + Owner Viewers */}
            <div className="story-viewer-footer">
              <button
                type="button"
                className={`story-like-btn ${activeStory.isLikedByCurrentUser ? 'liked' : ''}`}
                onClick={handleLikeStory}
                disabled={likePending}
                aria-label="Like story"
              >
                {activeStory.isLikedByCurrentUser ? (
                  <FavoriteIcon fontSize="small" style={{ color: '#ef4444' }} />
                ) : (
                  <FavoriteBorderIcon fontSize="small" />
                )}
                <span>{activeStory.likesCount || 0}</span>
              </button>

              {isOwnActiveStory && (
                <button
                  type="button"
                  className="story-viewers-toggle-btn"
                  onClick={handleToggleViewers}
                  aria-label="View story viewers"
                >
                  <VisibilityOutlinedIcon fontSize="small" />
                  <span>Seen by {activeStory.viewersCount ?? 0}</span>
                </button>
              )}
            </div>

            {/* Owner-Only Viewers Drawer */}
            {isOwnActiveStory && viewersOpen && (
              <div className="story-viewers-drawer" role="region" aria-label="Story viewers list">
                <div className="story-viewers-drawer-header">
                  <span>Viewers ({viewersList.length})</span>
                  <button
                    type="button"
                    onClick={() => setViewersOpen(false)}
                    aria-label="Close viewers list"
                  >
                    <CloseIcon fontSize="small" />
                  </button>
                </div>
                {viewersLoading ? (
                  <p className="story-viewers-empty">Loading viewers...</p>
                ) : viewersList.length === 0 ? (
                  <p className="story-viewers-empty">No viewers yet.</p>
                ) : (
                  <div className="story-viewers-list">
                    {viewersList.map((v) => {
                      const vUser = v.user || {};
                      const vAvatar = vUser.profilePicture
                        ? serverPublic + vUser.profilePicture
                        : serverPublic + 'defaultProfile.png';
                      return (
                        <div key={v.userId} className="story-viewer-row">
                          <img src={vAvatar} alt={vUser.firstname || 'Viewer'} />
                          <div className="story-viewer-row-meta">
                            <span className="story-viewer-row-name">
                              {`${vUser.firstname || ''} ${vUser.lastname || ''}`.trim() ||
                                'Nexora Member'}
                            </span>
                            {vUser.username && (
                              <span className="story-viewer-row-handle">@{vUser.username}</span>
                            )}
                          </div>
                          <span className="story-viewer-row-time">
                            {formatStoryTime(v.viewedAt)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default Stories;
