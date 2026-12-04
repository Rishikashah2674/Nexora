import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import SendIcon from '@mui/icons-material/Send';
import CloseIcon from '@mui/icons-material/Close';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { getPublicImagesBase } from '../../utils/mediaUtils';

export const MAX_COMMENT_LENGTH = 1000;

const CommentInput = ({
  currentUser,
  onSubmit,
  replyTarget = null,
  onCancelReply = null,
  compact = false
}) => {
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const textareaRef = useRef(null);
  const serverPublic = getPublicImagesBase();

  useEffect(() => {
    if (replyTarget && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [replyTarget]);

  if (!currentUser?._id) {
    return (
      <div className="nex-comment-guest-prompt">
        <span>Want to join the discussion?</span>
        <Link to="/auth" className="nex-comment-signin-link">
          Sign in to comment
        </Link>
      </div>
    );
  }

  const trimmed = content.trim();
  const canSubmit = !submitting && trimmed.length > 0 && trimmed.length <= MAX_COMMENT_LENGTH;

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    if (submitting) return;

    if (!trimmed) {
      setErrorMsg('Please write a comment before submitting.');
      return;
    }
    if (trimmed.length > MAX_COMMENT_LENGTH) {
      setErrorMsg(`Comment cannot exceed ${MAX_COMMENT_LENGTH} characters.`);
      return;
    }

    setErrorMsg('');
    setSubmitting(true);

    try {
      await onSubmit(trimmed);
      // Clear only after backend confirms persistence
      setContent('');
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.message ||
          err?.message ||
          'Failed to post comment. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const avatarSrc = currentUser.profilePicture
    ? serverPublic + currentUser.profilePicture
    : serverPublic + 'defaultProfile.png';

  const replyAuthorLabel =
    replyTarget?.author?.username
      ? `@${replyTarget.author.username}`
      : replyTarget?.author
      ? `${replyTarget.author.firstname || ''} ${replyTarget.author.lastname || ''}`.trim() || 'user'
      : 'comment';

  return (
    <form className={`nex-comment-input-form ${compact ? 'compact' : ''}`} onSubmit={handleSubmit}>
      {replyTarget && (
        <div className="nex-reply-banner">
          <span>
            Replying to <strong>{replyAuthorLabel}</strong>
          </span>
          <button
            type="button"
            className="nex-cancel-reply-btn"
            onClick={() => {
              setErrorMsg('');
              if (onCancelReply) onCancelReply();
            }}
            disabled={submitting}
          >
            <CloseIcon style={{ fontSize: 15 }} />
            <span>Cancel Reply</span>
          </button>
        </div>
      )}

      <div className="nex-comment-input-row">
        <img
          src={avatarSrc}
          alt={currentUser.firstname || 'You'}
          className="nex-comment-input-avatar"
          onError={(e) => {
            e.target.onerror = null;
            e.target.src = serverPublic + 'defaultProfile.png';
          }}
        />

        <div className="nex-comment-input-box">
          <textarea
            ref={textareaRef}
            className="nex-comment-textarea"
            placeholder={
              replyTarget
                ? `Write a reply to ${replyAuthorLabel}...`
                : 'Add a comment... (Enter to post, Shift+Enter for new line)'
            }
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              if (errorMsg) setErrorMsg('');
            }}
            onKeyDown={handleKeyDown}
            maxLength={MAX_COMMENT_LENGTH}
            disabled={submitting}
            rows={compact ? 1 : 2}
          />
          <div className="nex-comment-input-footer">
            <span
              className={`nex-comment-char-count ${
                content.length >= MAX_COMMENT_LENGTH - 100 ? 'near-limit' : ''
              }`}
            >
              {content.length} / {MAX_COMMENT_LENGTH}
            </span>

            <button
              type="submit"
              className="nex-btn-primary nex-comment-submit-btn"
              disabled={!canSubmit}
            >
              <SendIcon style={{ fontSize: 15 }} />
              <span>{submitting ? 'Posting...' : replyTarget ? 'Reply' : 'Post'}</span>
            </button>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="nex-comment-error-banner" role="alert">
          <ErrorOutlineIcon fontSize="small" />
          <span>{errorMsg}</span>
        </div>
      )}
    </form>
  );
};

export default CommentInput;
