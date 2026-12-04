import React, { useState } from 'react';
import './Post.css';
import { useDispatch, useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import { toggleBookmarkPost, toggleLikePost } from '../../actions/PostAction';
import EditPostModal from '../EditPostModal/EditPostModal';
import DeletePostModal from '../EditPostModal/DeletePostModal';
import PostMediaViewer from '../PostMedia/PostMediaViewer';
import CommentSection from '../Comments/CommentSection';
import { getNormalizedPostMedia } from '../../utils/mediaUtils';

// Material-UI Icons
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import FavoriteIcon from '@mui/icons-material/Favorite';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import BookmarkBorderIcon from '@mui/icons-material/BookmarkBorder';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';

const Post = ({ data, onPostUpdated, onPostDeleted }) => {
  const dispatch = useDispatch();
  const { user } = useSelector((state) => state.authReducer.authData || {});
  const commentBucket = useSelector((state) => state.commentReducer?.byPostId?.[data._id]);
  const publicFolder = process.env.REACT_APP_PUBLIC_FOLDER || 'http://localhost:5000/images/';

  const [likePending, setLikePending] = useState(false);
  const [bookmarkPending, setBookmarkPending] = useState(false);
  const [showHeartAnim, setShowHeartAnim] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const likesArray = Array.isArray(data.likes) ? data.likes.map(String) : [];
  const liked = Boolean(user?._id && likesArray.includes(user._id.toString()));
  const likesCount = likesArray.length;
  const commentsCount = commentBucket?.fetchedOnce
    ? commentBucket.totalCommentsCount
    : typeof data.commentsCount === 'number'
    ? data.commentsCount
    : 0;

  const savedPostsList = Array.isArray(user?.savedPosts) ? user.savedPosts.map(String) : [];
  const saved = Boolean(data._id && savedPostsList.includes(data._id.toString()));

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2000);
  };

  const handleLike = async () => {
    if (!user?._id || likePending) return;
    setLikePending(true);
    try {
      await dispatch(toggleLikePost(data._id, user._id, liked));
    } catch (_err) {
      showToast('Could not update like. Please try again.');
    } finally {
      setLikePending(false);
    }
  };

  const handleBookmark = async () => {
    if (!user?._id || bookmarkPending) return;
    setBookmarkPending(true);
    try {
      const res = await dispatch(toggleBookmarkPost(data._id, saved));
      showToast(res?.saved ? 'Saved to bookmarks' : 'Removed from bookmarks');
    } catch (_err) {
      showToast('Could not update bookmark.');
    } finally {
      setBookmarkPending(false);
    }
  };

  const handleDoubleTap = () => {
    if (!liked && !likePending) {
      handleLike();
    }
    setShowHeartAnim(true);
    setTimeout(() => setShowHeartAnim(false), 800);
  };

  const handleCopyLink = () => {
    const postUrl = `${window.location.origin}/post/${data._id}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(postUrl);
      showToast('Link copied to clipboard');
    }
    setShowMenu(false);
  };

  const formatTime = (createdAt) => {
    if (!createdAt) return 'Recently';
    const created = new Date(createdAt);
    if (Number.isNaN(created.getTime())) return 'Recently';
    const diffMs = Date.now() - created.getTime();
    const diffMins = Math.floor(diffMs / (1000 * 60));
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays}d ago`;
    return created.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  };

  // Resolve real author details & permissions
  const isOwner = Boolean(user?._id && data.userId === user._id);
  const canDelete = Boolean(isOwner || user?.isAdmin === true);

  const authorObj = data.author || (isOwner ? user : null);
  const isUnavailable = Boolean(authorObj?.isUnavailable);

  const authorFullName = isUnavailable
    ? 'Unavailable User'
    : authorObj && (authorObj.firstname || authorObj.lastname)
    ? `${authorObj.firstname || ''} ${authorObj.lastname || ''}`.trim()
    : data.name || 'Nexora Member';

  const authorHandle = !isUnavailable && authorObj?.username ? `@${authorObj.username}` : '';

  const authorAvatarSrc =
    !isUnavailable && authorObj?.profilePicture
      ? publicFolder + authorObj.profilePicture
      : publicFolder + 'defaultProfile.png';

  const normalizedMedia = getNormalizedPostMedia(data);
  const hasMedia = normalizedMedia.length > 0;
  const isTextOnly = !hasMedia && Boolean(data.desc);

  return (
    <>
      <article className="nex-card ig-post-card">
        {/* Post Header */}
        <div className="post-header">
          {isUnavailable ? (
            <div className="post-author-link unavailable">
              <img
                src={publicFolder + 'defaultProfile.png'}
                alt="Unavailable User"
                className="story-avatar-img post-author-avatar"
              />
              <div className="post-author-info">
                <span className="post-author-name">{authorFullName}</span>
                <span className="post-author-sub">{formatTime(data.createdAt)}</span>
              </div>
            </div>
          ) : (
            <Link to={`/profile/${data.userId}`} className="post-author-link">
              <div className="story-avatar-wrap no-ring">
                <img
                  src={authorAvatarSrc}
                  alt={authorFullName}
                  className="story-avatar-img post-author-avatar"
                  onError={(e) => {
                    e.target.onerror = null;
                    e.target.src = publicFolder + 'defaultProfile.png';
                  }}
                />
              </div>
              <div className="post-author-info">
                <span className="post-author-name">{authorFullName}</span>
                <span className="post-author-sub">
                  {authorHandle ? `${authorHandle} • ` : ''}
                  {formatTime(data.createdAt)}
                </span>
              </div>
            </Link>
          )}

          <div className="post-menu-container">
            <button
              type="button"
              className="post-menu-trigger"
              onClick={() => setShowMenu((prev) => !prev)}
              aria-label="More options"
              aria-expanded={showMenu}
            >
              <MoreHorizIcon />
            </button>

            {showMenu && (
              <div className="post-menu-dropdown">
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMenu(false);
                      setEditModalOpen(true);
                    }}
                  >
                    Edit Post
                  </button>
                )}
                {canDelete && (
                  <button
                    type="button"
                    className="menu-danger-item"
                    onClick={() => {
                      setShowMenu(false);
                      setDeleteModalOpen(true);
                    }}
                  >
                    Delete Post
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    handleBookmark();
                  }}
                  disabled={bookmarkPending}
                >
                  {saved ? 'Remove Bookmark' : 'Save Post'}
                </button>
                <Link to={`/post/${data._id}`} onClick={() => setShowMenu(false)}>
                  View Post
                </Link>
                <button type="button" onClick={handleCopyLink}>Copy Link</button>
                {!isUnavailable && (
                  <Link to={`/profile/${data.userId}`} onClick={() => setShowMenu(false)}>
                    Visit Profile
                  </Link>
                )}
                <button type="button" onClick={() => setShowMenu(false)}>Cancel</button>
              </div>
            )}
          </div>
        </div>

        {/* Text-Only Post Highlighted Body */}
        {isTextOnly && (
          <div className="post-text-only-body">
            <p>{data.desc}</p>
          </div>
        )}

        {/* Post Media */}
        {hasMedia && (
          <PostMediaViewer
            media={normalizedMedia}
            desc={data.desc}
            onDoubleClick={handleDoubleTap}
            showHeartAnim={showHeartAnim}
          />
        )}

        {/* Action Buttons Bar */}
        <div className="post-actions-bar">
          <div className="post-actions-left">
            <button
              type="button"
              className={`like-heart-btn ${liked ? 'liked heart-animated' : ''}`}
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
            </button>

            <button
              type="button"
              className={`action-btn ${showComments ? 'active' : ''}`}
              onClick={() => setShowComments((prev) => !prev)}
              aria-label={showComments ? 'Hide comments' : 'View comments'}
              aria-expanded={showComments}
            >
              <ChatBubbleOutlineIcon />
            </button>

            <button
              type="button"
              className="action-btn"
              onClick={handleCopyLink}
              aria-label="Share link"
            >
              <SendOutlinedIcon />
            </button>
          </div>

          <button
            type="button"
            className="action-btn"
            onClick={handleBookmark}
            disabled={bookmarkPending}
            aria-label={saved ? 'Remove bookmark' : 'Save post'}
            aria-pressed={saved}
          >
            {saved ? (
              <BookmarkIcon style={{ color: 'var(--nex-primary)' }} />
            ) : (
              <BookmarkBorderIcon />
            )}
          </button>
        </div>

        {/* Likes & Comments Summary */}
        <div className="post-likes-section">
          <span className="post-likes-text">
            {likesCount === 1 ? '1 like' : `${likesCount} likes`}
          </span>
          <button
            type="button"
            className="post-comments-count-btn"
            onClick={() => setShowComments((prev) => !prev)}
          >
            {commentsCount === 0
              ? 'Add comment'
              : commentsCount === 1
              ? '1 comment'
              : `${commentsCount} comments`}
          </button>
        </div>

        {/* Media Caption */}
        {hasMedia && data.desc && (
          <div className="post-caption-section">
            <span className="caption-author">{authorHandle || authorFullName}</span>
            <span className="caption-text">{data.desc}</span>
          </div>
        )}

        {/* Timestamp & Edited Metadata */}
        <div
          className="post-timestamp"
          title={data.createdAt ? new Date(data.createdAt).toLocaleString() : ''}
        >
          <span>{formatTime(data.createdAt)}</span>
          {data.isEdited && (
            <span
              className="post-edited-badge"
              title={data.editedAt ? `Edited on ${new Date(data.editedAt).toLocaleString()}` : 'Edited'}
            >
              • Edited
            </span>
          )}
          <Link to={`/post/${data._id}`} className="post-open-discussion-link">
            • View full post
          </Link>
        </div>

        {showComments && (
          <CommentSection
            postId={data._id}
            initialCount={commentsCount}
            compact
          />
        )}

        {toastMsg && <div className="post-copy-toast">{toastMsg}</div>}
      </article>

      <EditPostModal
        isOpen={editModalOpen}
        post={data}
        onClose={() => setEditModalOpen(false)}
        onUpdated={onPostUpdated}
      />

      <DeletePostModal
        isOpen={deleteModalOpen}
        post={data}
        onClose={() => setDeleteModalOpen(false)}
        onDeleted={onPostDeleted}
      />
    </>
  );
};

export default Post;
