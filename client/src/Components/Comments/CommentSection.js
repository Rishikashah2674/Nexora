import React, { useState, useEffect } from 'react';
import './CommentSection.css';
import { useDispatch, useSelector } from 'react-redux';
import {
  fetchPostComments,
  addComment,
  addReply,
  editComment,
  removeComment
} from '../../actions/CommentAction';
import CommentInput from './CommentInput';
import CommentItem from './CommentItem';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';

const COMMENTS_PAGE_SIZE = 10;

const CommentSection = ({ postId, initialCount = 0, compact = false }) => {
  const dispatch = useDispatch();
  const { user } = useSelector((state) => state.authReducer.authData || {});
  const bucket = useSelector((state) => state.commentReducer?.byPostId?.[postId]);

  const [replyTarget, setReplyTarget] = useState(null);
  const [expandedParentIds, setExpandedParentIds] = useState({});

  const comments = bucket?.comments || [];
  const loading = Boolean(bucket?.loading);
  const loadingMore = Boolean(bucket?.loadingMore);
  const error = bucket?.error || null;
  const loadMoreError = bucket?.loadMoreError || null;
  const hasMore = Boolean(bucket?.hasMore);
  const nextCursor = bucket?.nextCursor || null;
  const fetchedOnce = Boolean(bucket?.fetchedOnce);

  const displayedCount = fetchedOnce
    ? bucket?.totalCommentsCount ?? 0
    : typeof initialCount === 'number'
    ? initialCount
    : 0;

  useEffect(() => {
    setReplyTarget(null);
    setExpandedParentIds({});
    if (postId && !fetchedOnce && !loading) {
      dispatch(fetchPostComments(postId, { limit: COMMENTS_PAGE_SIZE })).catch(() => {
        // Error captured in CommentReducer bucket.error
      });
    }
  }, [postId, fetchedOnce, loading, dispatch]);

  const handleLoadMore = () => {
    if (!postId || !hasMore || loadingMore || !nextCursor) return;
    dispatch(
      fetchPostComments(postId, {
        limit: COMMENTS_PAGE_SIZE,
        cursor: nextCursor,
        append: true
      })
    ).catch(() => {
      // Captured in loadMoreError
    });
  };

  const handleSubmit = async (text) => {
    if (replyTarget?._id) {
      const parentId = replyTarget._id;
      await dispatch(addReply(postId, parentId, text));
      setExpandedParentIds((prev) => ({ ...prev, [parentId]: true }));
      setReplyTarget(null);
    } else {
      await dispatch(addComment(postId, text));
    }
  };

  const handleEdit = async (commentId, text) => {
    await dispatch(editComment(postId, commentId, text));
  };

  const handleDelete = async (commentId) => {
    await dispatch(removeComment(postId, commentId));
    if (replyTarget?._id === commentId) {
      setReplyTarget(null);
    }
  };

  return (
    <section
      className={`nex-comment-section ${compact ? 'compact' : ''}`}
      aria-label="Post comments and discussion"
    >
      <div className="nex-comment-section-header">
        <div className="nex-comment-count-title">
          <ChatBubbleOutlineIcon style={{ fontSize: 18 }} />
          <span>
            {displayedCount === 1 ? '1 Comment' : `${displayedCount} Comments`}
          </span>
        </div>
      </div>

      <CommentInput
        currentUser={user}
        onSubmit={handleSubmit}
        replyTarget={replyTarget}
        onCancelReply={() => setReplyTarget(null)}
        compact={compact}
      />

      {loading && comments.length === 0 ? (
        <div className="nex-comments-state">
          <div className="nex-comments-spinner" />
          <span>Loading discussion...</span>
        </div>
      ) : error && comments.length === 0 ? (
        <div className="nex-comments-state error">
          <p>{error}</p>
          <button
            type="button"
            className="nex-btn-secondary nex-comments-retry-btn"
            onClick={() =>
              dispatch(fetchPostComments(postId, { limit: COMMENTS_PAGE_SIZE })).catch(() => {})
            }
          >
            Retry
          </button>
        </div>
      ) : comments.length === 0 ? (
        <div className="nex-comments-state empty">
          <span>No comments yet. Be the first to share your thoughts!</span>
        </div>
      ) : (
        <div className="nex-comments-list">
          {comments.map((comment) => (
            <CommentItem
              key={comment._id}
              comment={comment}
              currentUser={user}
              onReply={(target) => setReplyTarget(target)}
              onEdit={handleEdit}
              onDelete={handleDelete}
              forceExpandReplies={Boolean(expandedParentIds[comment._id])}
            />
          ))}
        </div>
      )}

      {loadMoreError && (
        <div className="nex-comment-error-banner" role="alert">
          <span>{loadMoreError}</span>
          <button
            type="button"
            className="nex-comment-action-btn"
            onClick={handleLoadMore}
          >
            Retry
          </button>
        </div>
      )}

      {hasMore && (
        <div className="nex-comments-load-more-wrap">
          <button
            type="button"
            className="nex-btn-secondary nex-comments-load-more-btn"
            onClick={handleLoadMore}
            disabled={loadingMore}
          >
            {loadingMore ? 'Loading more comments...' : 'Load More Comments'}
          </button>
        </div>
      )}
    </section>
  );
};

export default CommentSection;
