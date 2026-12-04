import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { MAX_COMMENT_LENGTH } from './CommentInput';
import ReplyIcon from '@mui/icons-material/Reply';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { getPublicImagesBase } from '../../utils/mediaUtils';

const formatCommentTime = (isoDate) => {
  if (!isoDate) return 'Just now';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return 'Recently';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const CommentItem = ({
  comment,
  currentUser,
  onReply,
  onEdit,
  onDelete,
  isReply = false,
  forceExpandReplies = false
}) => {
  const serverPublic = getPublicImagesBase();

  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(comment.content || '');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState('');

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const [repliesExpanded, setRepliesExpanded] = useState(false);

  const replies = Array.isArray(comment.replies) ? comment.replies : [];

  useEffect(() => {
    if (forceExpandReplies && replies.length > 0) {
      setRepliesExpanded(true);
    }
  }, [forceExpandReplies, replies.length]);

  useEffect(() => {
    if (!isEditing) {
      setEditText(comment.content || '');
    }
  }, [comment.content, isEditing]);

  const currentUserId = currentUser?._id ? currentUser._id.toString() : '';
  const commentAuthorId = comment.userId ? comment.userId.toString() : '';
  const isOwner = Boolean(currentUserId && commentAuthorId === currentUserId);
  const canDelete = Boolean(isOwner || currentUser?.isAdmin === true);

  const author = comment.author || {};
  const isUnavailable = Boolean(author.isUnavailable);
  const fullName = isUnavailable
    ? 'Unavailable User'
    : `${author.firstname || ''} ${author.lastname || ''}`.trim() || 'Nexora Member';
  const handle = !isUnavailable && author.username ? `@${author.username}` : '';
  const avatarSrc =
    !isUnavailable && author.profilePicture
      ? serverPublic + author.profilePicture
      : serverPublic + 'defaultProfile.png';

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (editSaving) return;
    const trimmed = editText.trim();
    if (!trimmed) {
      setEditError('Comment cannot be empty.');
      return;
    }
    if (trimmed.length > MAX_COMMENT_LENGTH) {
      setEditError(`Comment cannot exceed ${MAX_COMMENT_LENGTH} characters.`);
      return;
    }

    setEditError('');
    setEditSaving(true);
    try {
      await onEdit(comment._id, trimmed);
      setIsEditing(false);
    } catch (err) {
      setEditError(
        err?.response?.data?.message ||
          err?.message ||
          'Failed to save comment edit.'
      );
    } finally {
      setEditSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleteError('');
    setDeleting(true);
    try {
      await onDelete(comment._id);
      setConfirmDeleteOpen(false);
    } catch (err) {
      setDeleteError(
        err?.response?.data?.message ||
          err?.message ||
          'Failed to delete comment.'
      );
      setDeleting(false);
    }
  };

  return (
    <div className={`nex-comment-item ${isReply ? 'is-reply' : ''}`}>
      <div className="nex-comment-main">
        {isUnavailable ? (
          <img
            src={serverPublic + 'defaultProfile.png'}
            alt="Unavailable User"
            className="nex-comment-avatar"
          />
        ) : (
          <Link to={`/profile/${comment.userId}`} className="nex-comment-avatar-link">
            <img
              src={avatarSrc}
              alt={fullName}
              className="nex-comment-avatar"
              onError={(e) => {
                e.target.onerror = null;
                e.target.src = serverPublic + 'defaultProfile.png';
              }}
            />
          </Link>
        )}

        <div className="nex-comment-body">
          <div className="nex-comment-meta-row">
            {isUnavailable ? (
              <span className="nex-comment-author unavailable">{fullName}</span>
            ) : (
              <Link to={`/profile/${comment.userId}`} className="nex-comment-author">
                {fullName}
              </Link>
            )}
            {handle && <span className="nex-comment-handle">{handle}</span>}
            <span
              className="nex-comment-time"
              title={comment.createdAt ? new Date(comment.createdAt).toLocaleString() : ''}
            >
              {formatCommentTime(comment.createdAt)}
            </span>
            {comment.isEdited && (
              <span
                className="nex-comment-edited"
                title={
                  comment.editedAt
                    ? `Edited on ${new Date(comment.editedAt).toLocaleString()}`
                    : 'Edited'
                }
              >
                • Edited
              </span>
            )}
          </div>

          {isEditing ? (
            <form className="nex-comment-edit-form" onSubmit={handleSaveEdit}>
              <textarea
                className="nex-comment-edit-textarea"
                value={editText}
                onChange={(e) => {
                  setEditText(e.target.value);
                  if (editError) setEditError('');
                }}
                maxLength={MAX_COMMENT_LENGTH}
                disabled={editSaving}
                rows={2}
                autoFocus
              />
              <div className="nex-comment-edit-actions">
                <span className="nex-comment-char-count">
                  {editText.length} / {MAX_COMMENT_LENGTH}
                </span>
                <div className="nex-comment-edit-btns">
                  <button
                    type="button"
                    className="nex-comment-action-btn"
                    onClick={() => {
                      setIsEditing(false);
                      setEditError('');
                      setEditText(comment.content || '');
                    }}
                    disabled={editSaving}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="nex-btn-primary nex-comment-save-btn"
                    disabled={editSaving || !editText.trim()}
                  >
                    {editSaving ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>
              {editError && (
                <div className="nex-comment-error-banner" role="alert">
                  <ErrorOutlineIcon fontSize="small" />
                  <span>{editError}</span>
                </div>
              )}
            </form>
          ) : (
            <p className="nex-comment-text">{comment.content}</p>
          )}

          {/* Action Links (Reply / Edit / Delete) */}
          {!isEditing && (
            <div className="nex-comment-actions-row">
              {!isReply && currentUserId && (
                <button
                  type="button"
                  className="nex-comment-action-btn"
                  onClick={() => onReply(comment)}
                >
                  <ReplyIcon style={{ fontSize: 15 }} />
                  <span>Reply</span>
                </button>
              )}

              {isOwner && (
                <button
                  type="button"
                  className="nex-comment-action-btn"
                  onClick={() => {
                    setConfirmDeleteOpen(false);
                    setIsEditing(true);
                  }}
                >
                  <EditOutlinedIcon style={{ fontSize: 14 }} />
                  <span>Edit</span>
                </button>
              )}

              {canDelete && (
                <button
                  type="button"
                  className="nex-comment-action-btn danger"
                  onClick={() => setConfirmDeleteOpen((prev) => !prev)}
                >
                  <DeleteOutlineIcon style={{ fontSize: 14 }} />
                  <span>Delete</span>
                </button>
              )}
            </div>
          )}

          {/* Delete Confirmation Bar */}
          {confirmDeleteOpen && (
            <div className="nex-comment-delete-confirm" role="alertdialog" aria-label="Confirm comment deletion">
              <div className="nex-comment-delete-msg">
                <strong>Delete this {isReply ? 'reply' : 'comment'}?</strong>
                {!isReply && replies.length > 0 && (
                  <span>
                    {' '}
                    This will also delete {replies.length}{' '}
                    {replies.length === 1 ? 'reply' : 'replies'}.
                  </span>
                )}
              </div>
              <div className="nex-comment-delete-btns">
                <button
                  type="button"
                  className="nex-comment-action-btn"
                  onClick={() => {
                    setConfirmDeleteOpen(false);
                    setDeleteError('');
                  }}
                  disabled={deleting}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="nex-comment-confirm-del-btn"
                  onClick={handleConfirmDelete}
                  disabled={deleting}
                >
                  {deleting ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
              {deleteError && (
                <div className="nex-comment-error-banner" role="alert">
                  <ErrorOutlineIcon fontSize="small" />
                  <span>{deleteError}</span>
                </div>
              )}
            </div>
          )}

          {/* Replies Toggle & Thread */}
          {!isReply && replies.length > 0 && (
            <div className="nex-replies-container">
              <button
                type="button"
                className="nex-toggle-replies-btn"
                onClick={() => setRepliesExpanded((prev) => !prev)}
              >
                {repliesExpanded ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
                <span>
                  {repliesExpanded
                    ? `Hide ${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`
                    : `View ${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`}
                </span>
              </button>

              {repliesExpanded && (
                <div className="nex-replies-list">
                  {replies.map((reply) => (
                    <CommentItem
                      key={reply._id}
                      comment={reply}
                      currentUser={currentUser}
                      onReply={onReply}
                      onEdit={onEdit}
                      onDelete={onDelete}
                      isReply
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default CommentItem;
