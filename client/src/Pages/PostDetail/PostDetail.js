import React, { useState, useEffect } from 'react';
import './PostDetail.css';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import Sidebar from '../../Components/Navigation/Sidebar';
import TopNav from '../../Components/Navigation/TopNav';
import BottomNav from '../../Components/Navigation/BottomNav';
import CreatePostModal from '../../Components/CreatePostModal/CreatePostModal';
import SearchModal from '../../Components/SearchModal/SearchModal';
import ExploreModal from '../../Components/ExploreModal/ExploreModal';
import EditPostModal from '../../Components/EditPostModal/EditPostModal';
import DeletePostModal from '../../Components/EditPostModal/DeletePostModal';
import PostMediaViewer from '../../Components/PostMedia/PostMediaViewer';
import CommentSection from '../../Components/Comments/CommentSection';
import { getNormalizedPostMedia } from '../../utils/mediaUtils';
import { getSinglePost, toggleBookmarkPost, toggleLikePost } from '../../actions/PostAction';

import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import FavoriteIcon from '@mui/icons-material/Favorite';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import BookmarkBorderIcon from '@mui/icons-material/BookmarkBorder';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import NexoraLogo from '../../Components/Brand/NexoraLogo';

const PostDetail = () => {
  const { id } = useParams();
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const { user } = useSelector((state) => state.authReducer.authData || {});
  const { currentPost, detailLoading, detailError } = useSelector((state) => state.postReducer);
  const commentBucket = useSelector((state) => state.commentReducer?.byPostId?.[currentPost?._id]);
  const publicFolder = process.env.REACT_APP_PUBLIC_FOLDER || 'http://localhost:5000/images/';

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [exploreModalOpen, setExploreModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [copyToast, setCopyToast] = useState(false);
  const [likePending, setLikePending] = useState(false);
  const [bookmarkPending, setBookmarkPending] = useState(false);

  useEffect(() => {
    if (id) {
      dispatch(getSinglePost(id)).catch(() => {
        // Error captured in Redux detailError
      });
    }
  }, [id, dispatch]);

  const likesArray = Array.isArray(currentPost?.likes) ? currentPost.likes.map(String) : [];
  const liked = Boolean(user?._id && likesArray.includes(user._id.toString()));
  const likesCount = likesArray.length;

  const savedList = Array.isArray(user?.savedPosts) ? user.savedPosts.map(String) : [];
  const saved = Boolean(currentPost?._id && savedList.includes(currentPost._id.toString()));

  const handleLike = async () => {
    if (!user?._id || !currentPost?._id || likePending) return;
    setLikePending(true);
    try {
      await dispatch(toggleLikePost(currentPost._id, user._id, liked));
    } catch (_err) {
      // Rollback handled in Redux
    } finally {
      setLikePending(false);
    }
  };

  const handleBookmark = async () => {
    if (!user?._id || !currentPost?._id || bookmarkPending) return;
    setBookmarkPending(true);
    try {
      await dispatch(toggleBookmarkPost(currentPost._id, saved));
    } catch (_err) {
      // Rollback handled in Redux
    } finally {
      setBookmarkPending(false);
    }
  };

  const handleCopyLink = () => {
    const url = `${window.location.origin}/post/${id}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url);
      setCopyToast(true);
      setTimeout(() => setCopyToast(false), 2000);
    }
  };

  const isOwner = Boolean(user?._id && currentPost?.userId === user._id);
  const canDelete = Boolean(isOwner || user?.isAdmin === true);

  const authorObj = currentPost?.author || (isOwner ? user : null);
  const isUnavailable = Boolean(authorObj?.isUnavailable);

  const authorName = isUnavailable
    ? 'Unavailable User'
    : authorObj && (authorObj.firstname || authorObj.lastname)
    ? `${authorObj.firstname || ''} ${authorObj.lastname || ''}`.trim()
    : 'Nexora Member';

  const authorHandle = !isUnavailable && authorObj?.username ? `@${authorObj.username}` : '';
  const authorAvatar =
    !isUnavailable && authorObj?.profilePicture
      ? publicFolder + authorObj.profilePicture
      : publicFolder + 'defaultProfile.png';

  const renderMainBody = () => {
    if (detailLoading) {
      return (
        <div className="nex-card pd-state-card">
          <div className="pd-spinner" />
          <p>Loading post...</p>
        </div>
      );
    }

    if (detailError) {
      const isPrivateError = detailError.status === 403;
      return (
        <div className="nex-card pd-state-card">
          <div className={`pd-state-icon ${isPrivateError ? 'private' : 'error'}`}>
            {isPrivateError ? (
              <LockOutlinedIcon style={{ fontSize: 38 }} />
            ) : (
              <ErrorOutlineIcon style={{ fontSize: 38 }} />
            )}
          </div>
          <h2>{isPrivateError ? 'Private Account Post' : 'Post Not Found'}</h2>
          <p>{detailError.message}</p>
          <div className="pd-state-actions">
            <Link to={user ? '/home' : '/auth'} className="nex-btn-primary">
              {user ? 'Return to Home Feed' : 'Sign In to Nexora'}
            </Link>
          </div>
        </div>
      );
    }

    if (!currentPost) {
      return null;
    }

    return (
      <article className="nex-card pd-card">
        <div className="pd-header">
          {isUnavailable ? (
            <div className="pd-author-link unavailable">
              <img src={publicFolder + 'defaultProfile.png'} alt="Unavailable" className="pd-avatar" />
              <div>
                <div className="pd-author-name">{authorName}</div>
                <div className="pd-date">
                  {currentPost.createdAt ? new Date(currentPost.createdAt).toLocaleString() : 'Recently'}
                </div>
              </div>
            </div>
          ) : (
            <Link to={user ? `/profile/${currentPost.userId}` : '/auth'} className="pd-author-link">
              <img
                src={authorAvatar}
                alt={authorName}
                className="pd-avatar"
                onError={(e) => {
                  e.target.onerror = null;
                  e.target.src = publicFolder + 'defaultProfile.png';
                }}
              />
              <div>
                <div className="pd-author-name">{authorName}</div>
                <div className="pd-author-sub">
                  {authorHandle && <span className="pd-handle">{authorHandle} • </span>}
                  <span className="pd-date">
                    {currentPost.createdAt ? new Date(currentPost.createdAt).toLocaleString() : 'Recently'}
                  </span>
                  {currentPost.isEdited && (
                    <span
                      className="pd-edited-pill"
                      title={
                        currentPost.editedAt
                          ? `Edited ${new Date(currentPost.editedAt).toLocaleString()}`
                          : 'Edited'
                      }
                    >
                      • Edited
                    </span>
                  )}
                </div>
              </div>
            </Link>
          )}

          <div className="pd-header-actions">
            {isOwner && (
              <button
                type="button"
                className="nex-btn-secondary pd-icon-btn"
                onClick={() => setEditModalOpen(true)}
              >
                <EditOutlinedIcon fontSize="small" />
                <span>Edit</span>
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                className="pd-icon-btn danger"
                onClick={() => setDeleteModalOpen(true)}
              >
                <DeleteOutlineIcon fontSize="small" />
                <span>Delete</span>
              </button>
            )}
          </div>
        </div>

        {(() => {
          const detailMedia = getNormalizedPostMedia(currentPost);
          const hasMedia = detailMedia.length > 0;
          return (
            <>
              {currentPost.desc && (
                <div className={`pd-caption ${!hasMedia ? 'text-only' : ''}`}>
                  <p>{currentPost.desc}</p>
                </div>
              )}

              {hasMedia && (
                <div className="pd-media-box">
                  <PostMediaViewer media={detailMedia} desc={currentPost.desc} />
                </div>
              )}
            </>
          );
        })()}

        <div className="pd-footer">
          <div className="pd-footer-left" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {user ? (
              <button
                type="button"
                className={`pd-like-btn ${liked ? 'liked heart-animated' : ''}`}
                onClick={handleLike}
                disabled={likePending}
                aria-label={liked ? 'Unlike post' : 'Like post'}
                aria-pressed={liked}
              >
                {liked ? (
                  <FavoriteIcon className="nex-heart-icon liked" style={{ color: '#ef4444' }} />
                ) : (
                  <FavoriteBorderIcon className="nex-heart-icon" />
                )}
                <span>{likesCount === 1 ? '1 like' : `${likesCount} likes`}</span>
              </button>
            ) : (
              <Link to="/auth" className="pd-like-btn">
                <FavoriteBorderIcon />
                <span>{likesCount === 1 ? '1 like' : `${likesCount} likes`} • Sign in to like</span>
              </Link>
            )}

            <span className="pd-like-btn" style={{ cursor: 'default' }}>
              <ChatBubbleOutlineIcon fontSize="small" />
              <span>
                {(() => {
                  const totalC = commentBucket?.fetchedOnce
                    ? commentBucket.totalCommentsCount
                    : typeof currentPost.commentsCount === 'number'
                    ? currentPost.commentsCount
                    : 0;
                  return totalC === 1 ? '1 comment' : `${totalC} comments`;
                })()}
              </span>
            </span>
          </div>

          <div className="pd-footer-right" style={{ display: 'flex', gap: 8 }}>
            {user && (
              <button
                type="button"
                className="nex-btn-secondary pd-share-btn"
                onClick={handleBookmark}
                disabled={bookmarkPending}
              >
                {saved ? (
                  <BookmarkIcon fontSize="small" style={{ color: 'var(--nex-primary)' }} />
                ) : (
                  <BookmarkBorderIcon fontSize="small" />
                )}
                <span>{saved ? 'Saved' : 'Save'}</span>
              </button>
            )}
            <button type="button" className="nex-btn-secondary pd-share-btn" onClick={handleCopyLink}>
              <SendOutlinedIcon fontSize="small" />
              <span>{copyToast ? 'Link Copied!' : 'Copy Link'}</span>
            </button>
          </div>
        </div>

        <CommentSection
          postId={currentPost._id}
          initialCount={currentPost.commentsCount || 0}
        />
      </article>
    );
  };

  return (
    <div className={`PostDetail-page-layout ${!user ? 'guest-view' : ''}`}>
      {user ? (
        <>
          <Sidebar
            onOpenCreate={() => setCreateModalOpen(true)}
            onOpenSearch={() => setSearchModalOpen(true)}
            onOpenExplore={() => setExploreModalOpen(true)}
          />
          <TopNav
            onOpenCreate={() => setCreateModalOpen(true)}
            onOpenSearch={() => setSearchModalOpen(true)}
          />
        </>
      ) : (
        <header className="pd-guest-topbar">
          <Link to="/auth" className="pd-guest-logo" aria-label="Nexora">
            <NexoraLogo variant="guest" />
          </Link>
          <Link to="/auth" className="nex-btn-primary">
            Sign In
          </Link>
        </header>
      )}

      <main className="PostDetail-main-container">
        <div className="PostDetail-content-wrap">
          <div className="pd-nav-row">
            <button
              type="button"
              className="nex-btn-ghost pd-back-btn"
              onClick={() => navigate(user ? -1 : '/auth')}
            >
              <ArrowBackIcon fontSize="small" />
              <span>{user ? 'Back' : 'Sign In'}</span>
            </button>
          </div>

          {renderMainBody()}
        </div>
      </main>

      {user && (
        <>
          <BottomNav
            onOpenCreate={() => setCreateModalOpen(true)}
            onOpenSearch={() => setSearchModalOpen(true)}
            onOpenExplore={() => setExploreModalOpen(true)}
          />
          <CreatePostModal isOpen={createModalOpen} onClose={() => setCreateModalOpen(false)} />
          <SearchModal isOpen={searchModalOpen} onClose={() => setSearchModalOpen(false)} />
          <ExploreModal isOpen={exploreModalOpen} onClose={() => setExploreModalOpen(false)} />
        </>
      )}

      <EditPostModal
        isOpen={editModalOpen}
        post={currentPost}
        onClose={() => setEditModalOpen(false)}
      />

      <DeletePostModal
        isOpen={deleteModalOpen}
        post={currentPost}
        onClose={() => setDeleteModalOpen(false)}
        onDeleted={() => navigate(user ? '/home' : '/auth')}
      />
    </div>
  );
};

export default PostDetail;
