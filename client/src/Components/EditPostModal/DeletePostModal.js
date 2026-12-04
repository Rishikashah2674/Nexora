import React, { useState, useEffect } from 'react';
import './EditPostModal.css';
import { useDispatch } from 'react-redux';
import { deletePost } from '../../actions/PostAction';
import CloseIcon from '@mui/icons-material/Close';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';

const DeletePostModal = ({ isOpen, post, onClose, onDeleted }) => {
  const dispatch = useDispatch();
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (isOpen) {
      setDeleting(false);
      setErrorMsg('');
    }
  }, [isOpen, post]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !deleting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, deleting, onClose]);

  if (!isOpen || !post) return null;

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    setErrorMsg('');

    try {
      await dispatch(deletePost(post._id));
      if (onDeleted) {
        onDeleted(post._id);
      }
      onClose();
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.message ||
          (typeof err?.response?.data === 'string' ? err.response.data : null) ||
          'Failed to delete post. Please try again.'
      );
      setDeleting(false);
    }
  };

  return (
    <div
      className="epm-backdrop"
      onClick={() => !deleting && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="nex-delete-post-title"
    >
      <div className="dpm-card" onClick={(e) => e.stopPropagation()}>
        <div className="epm-header">
          <h3 id="nex-delete-post-title" className="epm-title">
            Delete Post
          </h3>
          <button
            type="button"
            className="epm-close-btn"
            onClick={() => !deleting && onClose()}
            disabled={deleting}
            aria-label="Close"
          >
            <CloseIcon fontSize="small" />
          </button>
        </div>

        <div className="dpm-body">
          <p className="dpm-text">
            Are you sure you want to permanently delete this post? This action removes the post and its
            uploaded image and cannot be undone.
          </p>

          {errorMsg && (
            <div className="epm-error-banner" role="alert">
              <ErrorOutlineIcon fontSize="small" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="dpm-actions">
            <button
              type="button"
              className="nex-btn-secondary"
              onClick={onClose}
              disabled={deleting}
            >
              Cancel
            </button>
            <button
              type="button"
              className="dpm-delete-btn"
              onClick={handleConfirmDelete}
              disabled={deleting}
            >
              {deleting ? 'Deleting...' : 'Delete Post'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DeletePostModal;
