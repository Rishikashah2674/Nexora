import React, { useState, useRef, useEffect } from 'react';
import './CreatePostModal.css';
import { useDispatch, useSelector } from 'react-redux';
import { uploadImages, uploadVideo, uploadPost } from '../../actions/UploadAction';
import { cleanupUploadedMedia } from '../../api/UploadRequest';
import {
  MAX_POST_IMAGES,
  formatFileSize,
  validateSelectedMediaFiles
} from '../../utils/mediaUtils';
import CloseIcon from '@mui/icons-material/Close';
import AddPhotoAlternateOutlinedIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import VideocamOutlinedIcon from '@mui/icons-material/VideocamOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';

const MAX_DESC_LENGTH = 2200;

const CreatePostModal = ({ isOpen, onClose }) => {
  const dispatch = useDispatch();
  const { user } = useSelector((state) => state.authReducer.authData || {});
  const uploading = useSelector((state) => state.postReducer.uploading);
  const serverPublic = process.env.REACT_APP_PUBLIC_FOLDER || 'http://localhost:5000/images/';

  // Selected items: Array<{ id, type: 'image' | 'video', file: File, previewUrl: string }>
  const [selectedMedia, setSelectedMedia] = useState([]);
  const [desc, setDesc] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const imageInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const selectedMediaRef = useRef([]);
  selectedMediaRef.current = selectedMedia;

  // Revoke any remaining object URLs on unmount
  useEffect(() => {
    return () => {
      for (const item of selectedMediaRef.current) {
        if (item?.previewUrl) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
    };
  }, []);

  // Close on Escape key when not actively submitting
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting && !uploading) {
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, submitting, uploading]);

  if (!isOpen) return null;

  const mediaMode = selectedMedia[0]?.type || null; // 'image' | 'video' | null

  const revokeItems = (items) => {
    for (const item of items || []) {
      if (item?.previewUrl) {
        URL.revokeObjectURL(item.previewUrl);
      }
    }
  };

  const handleIncomingFiles = (fileList, { replaceVideo = false } = {}) => {
    const existingImagesCount = mediaMode === 'image' ? selectedMedia.length : 0;
    const hasCurrentVideo = mediaMode === 'video';

    const validation = validateSelectedMediaFiles(fileList, {
      currentImageCount: existingImagesCount,
      hasCurrentVideo,
      allowReplaceVideo: replaceVideo
    });

    if (!validation.valid) {
      if (validation.error) setErrorMsg(validation.error);
      return;
    }

    setErrorMsg('');

    if (validation.mediaType === 'video') {
      revokeItems(selectedMedia);
      const videoFile = validation.validFiles[0];
      setSelectedMedia([
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          type: 'video',
          file: videoFile,
          previewUrl: URL.createObjectURL(videoFile)
        }
      ]);
      return;
    }

    const newImageEntries = validation.validFiles.map((imgFile) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      type: 'image',
      file: imgFile,
      previewUrl: URL.createObjectURL(imgFile)
    }));

    setSelectedMedia((prev) => [...prev, ...newImageEntries]);
  };

  const handleImageInputChange = (e) => {
    if (e.target.files?.length) {
      handleIncomingFiles(e.target.files);
    }
    if (e.target) e.target.value = '';
  };

  const handleVideoInputChange = (e) => {
    if (e.target.files?.length) {
      handleIncomingFiles(e.target.files, { replaceVideo: mediaMode === 'video' });
    }
    if (e.target) e.target.value = '';
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    if (!isBusy) setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (isBusy) return;
    if (e.dataTransfer.files?.length) {
      handleIncomingFiles(e.dataTransfer.files);
    }
  };

  const handleRemoveMediaItem = (id) => {
    setSelectedMedia((prev) => {
      const removed = prev.find((item) => item.id === id);
      if (removed?.previewUrl) {
        URL.revokeObjectURL(removed.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
    setErrorMsg('');
  };

  const handleClearAllMedia = () => {
    revokeItems(selectedMedia);
    setSelectedMedia([]);
    setErrorMsg('');
  };

  const handleReset = () => {
    revokeItems(selectedMediaRef.current);
    setSelectedMedia([]);
    setDesc('');
    setErrorMsg('');
    setStatusMessage('');
    setUploadProgress(0);
    setSubmitting(false);
  };

  const handleClose = () => {
    if (submitting || uploading) return;
    handleReset();
    onClose();
  };

  const isBusy = submitting || uploading;
  const trimmedDesc = desc.trim();
  const canPublish = !isBusy && (trimmedDesc.length > 0 || selectedMedia.length > 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canPublish) {
      setErrorMsg('Please write something or attach media before publishing.');
      return;
    }

    setErrorMsg('');
    setUploadProgress(0);
    setSubmitting(true);

    let uploadedMediaItems = [];

    if (selectedMedia.length > 0) {
      const progressHandler = (progressEvent) => {
        if (progressEvent.total > 0) {
          const pct = Math.min(100, Math.round((progressEvent.loaded * 100) / progressEvent.total));
          setUploadProgress(pct);
        }
      };

      if (mediaMode === 'video') {
        setStatusMessage('Uploading video...');
        const formData = new FormData();
        formData.append('file', selectedMedia[0].file);

        try {
          const uploadRes = await dispatch(uploadVideo(formData, progressHandler));
          if (!uploadRes?.filename) {
            throw new Error('Server did not return a valid video filename.');
          }
          uploadedMediaItems = [
            uploadRes.file || {
              type: 'video',
              filename: uploadRes.filename,
              mimeType: uploadRes.mimeType || selectedMedia[0].file.type,
              size: uploadRes.size || selectedMedia[0].file.size,
              order: 0,
              uploadToken: uploadRes.uploadToken
            }
          ];
        } catch (err) {
          setErrorMsg(
            err?.response?.data?.message ||
              err?.message ||
              'Failed to upload video. Your post was not published.'
          );
          setStatusMessage('');
          setUploadProgress(0);
          setSubmitting(false);
          return;
        }
      } else {
        setStatusMessage(
          selectedMedia.length > 1
            ? `Uploading ${selectedMedia.length} images...`
            : 'Uploading image...'
        );
        const formData = new FormData();
        selectedMedia.forEach((item) => {
          formData.append('files', item.file);
        });

        try {
          const uploadRes = await dispatch(uploadImages(formData, progressHandler));
          if (!Array.isArray(uploadRes?.files) || uploadRes.files.length === 0) {
            throw new Error('Server did not return valid uploaded image filenames.');
          }
          uploadedMediaItems = uploadRes.files;
        } catch (err) {
          setErrorMsg(
            err?.response?.data?.message ||
              err?.message ||
              'Failed to upload images. Your post was not published.'
          );
          setStatusMessage('');
          setUploadProgress(0);
          setSubmitting(false);
          return;
        }
      }
    }

    setStatusMessage('Publishing post...');
    const postPayload = {
      desc: trimmedDesc
    };
    if (uploadedMediaItems.length > 0) {
      postPayload.media = uploadedMediaItems;
    }

    try {
      await dispatch(uploadPost(postPayload));
      handleReset();
      onClose();
    } catch (err) {
      // Clean up newly uploaded media if post creation failed (best-effort)
      if (uploadedMediaItems.length > 0) {
        try {
          await cleanupUploadedMedia(uploadedMediaItems);
        } catch (_cleanupErr) {
          // Ignore cleanup errors to preserve primary error feedback
        }
      }
      const msg =
        err?.response?.data?.message ||
        'Failed to publish post. Your draft has been preserved so you can try again.';
      setErrorMsg(msg);
    } finally {
      setStatusMessage('');
      setUploadProgress(0);
      setSubmitting(false);
    }
  };

  const profileImg = user?.profilePicture
    ? serverPublic + user.profilePicture
    : serverPublic + 'defaultProfile.png';

  return (
    <div
      className="create-post-backdrop"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="nex-create-post-title"
    >
      <div className="create-post-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="create-post-header">
          <button
            type="button"
            className="cp-close-btn"
            onClick={handleClose}
            disabled={isBusy}
            aria-label="Close composer"
          >
            <CloseIcon fontSize="small" />
          </button>

          <h3 id="nex-create-post-title" className="cp-title">
            Create Post
          </h3>

          <button
            type="button"
            className="nex-btn-primary cp-publish-btn"
            onClick={handleSubmit}
            disabled={!canPublish}
          >
            {isBusy ? statusMessage || 'Publishing...' : 'Publish'}
          </button>
        </div>

        {/* Composer Form */}
        <form className="create-post-form" onSubmit={handleSubmit}>
          {/* Author Row */}
          <div className="compose-user-row">
            <img
              src={profileImg}
              alt={user?.firstname || 'Author'}
              className="compose-avatar"
              onError={(e) => {
                e.target.onerror = null;
                e.target.src = serverPublic + 'defaultProfile.png';
              }}
            />
            <div className="compose-author-meta">
              <span className="compose-fullname">
                {user?.firstname} {user?.lastname}
              </span>
              {user?.username && (
                <span className="compose-handle">@{user.username}</span>
              )}
            </div>
          </div>

          {/* Text Composer */}
          <div className="compose-textarea-wrap">
            <textarea
              className="compose-textarea"
              placeholder="Share a thought, photo gallery, or video with Nexora..."
              value={desc}
              onChange={(e) => {
                setDesc(e.target.value);
                if (errorMsg) setErrorMsg('');
              }}
              maxLength={MAX_DESC_LENGTH}
              disabled={isBusy}
              rows={selectedMedia.length > 0 ? 3 : 4}
              autoFocus
            />
            <div className="compose-char-row">
              <span className={`char-count ${desc.length >= MAX_DESC_LENGTH - 100 ? 'near-limit' : ''}`}>
                {desc.length.toLocaleString()} / {MAX_DESC_LENGTH.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Hidden Inputs */}
          <input
            type="file"
            ref={imageInputRef}
            style={{ display: 'none' }}
            multiple
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            onChange={handleImageInputChange}
          />
          <input
            type="file"
            ref={videoInputRef}
            style={{ display: 'none' }}
            accept=".mp4,.webm,video/mp4,video/webm"
            onChange={handleVideoInputChange}
          />

          {/* Previews or Media Dropzone */}
          {mediaMode === 'image' && (
            <div className="compose-media-preview-card">
              <div className="compose-preview-header-bar">
                <span className="preview-file-name">
                  {selectedMedia.length} / {MAX_POST_IMAGES} images selected
                </span>
                <div className="compose-preview-header-actions">
                  {selectedMedia.length < MAX_POST_IMAGES && (
                    <button
                      type="button"
                      className="cp-secondary-chip"
                      onClick={() => imageInputRef.current?.click()}
                      disabled={isBusy}
                    >
                      <AddPhotoAlternateOutlinedIcon fontSize="small" />
                      <span>Add More</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="preview-remove-btn"
                    onClick={handleClearAllMedia}
                    disabled={isBusy}
                  >
                    <DeleteOutlineIcon fontSize="small" />
                    <span>Clear All</span>
                  </button>
                </div>
              </div>

              <div className={`compose-multi-preview-grid count-${Math.min(selectedMedia.length, 4)}`}>
                {selectedMedia.map((item) => (
                  <div key={item.id} className="compose-grid-tile">
                    <img src={item.previewUrl} alt={item.file.name} />
                    <button
                      type="button"
                      className="compose-tile-remove"
                      onClick={() => handleRemoveMediaItem(item.id)}
                      disabled={isBusy}
                      aria-label={`Remove ${item.file.name}`}
                    >
                      <CloseIcon fontSize="small" />
                    </button>
                    <div className="compose-tile-meta">
                      <span title={item.file.name}>{item.file.name}</span>
                      <span>{formatFileSize(item.file.size)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {mediaMode === 'video' && selectedMedia[0] && (
            <div className="compose-media-preview-card">
              <video
                src={selectedMedia[0].previewUrl}
                controls
                playsInline
                preload="metadata"
                className="compose-preview-video"
              />
              <div className="compose-preview-actions">
                <span className="preview-file-name" title={selectedMedia[0].file.name}>
                  {selectedMedia[0].file.name} ({formatFileSize(selectedMedia[0].file.size)})
                </span>
                <div className="compose-preview-header-actions">
                  <button
                    type="button"
                    className="cp-secondary-chip"
                    onClick={() => videoInputRef.current?.click()}
                    disabled={isBusy}
                  >
                    <VideocamOutlinedIcon fontSize="small" />
                    <span>Replace</span>
                  </button>
                  <button
                    type="button"
                    className="preview-remove-btn"
                    onClick={handleClearAllMedia}
                    disabled={isBusy}
                  >
                    <DeleteOutlineIcon fontSize="small" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {selectedMedia.length === 0 && (
            <div
              className={`compose-attach-zone ${isDragging ? 'dragging' : ''}`}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              <div className="compose-attach-header">
                <span className="attach-title">Add Photos or Video (optional)</span>
                <span className="attach-sub">
                  Drag & drop or choose below • Up to 10 images (5 MB each) or 1 video (MP4/WebM, 50 MB)
                </span>
              </div>
              <div className="compose-attach-buttons">
                <button
                  type="button"
                  className="compose-mode-btn"
                  onClick={() => imageInputRef.current?.click()}
                  disabled={isBusy}
                >
                  <AddPhotoAlternateOutlinedIcon fontSize="small" />
                  <span>Add Images</span>
                </button>
                <button
                  type="button"
                  className="compose-mode-btn"
                  onClick={() => videoInputRef.current?.click()}
                  disabled={isBusy}
                >
                  <VideocamOutlinedIcon fontSize="small" />
                  <span>Add Video</span>
                </button>
              </div>
            </div>
          )}

          {/* Upload Progress */}
          {isBusy && uploadProgress > 0 && uploadProgress < 100 && (
            <div className="cp-progress-wrap" aria-live="polite">
              <div className="cp-progress-label">
                <span>{statusMessage || 'Uploading...'}</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="cp-progress-track">
                <div className="cp-progress-fill" style={{ width: `${uploadProgress}%` }} />
              </div>
            </div>
          )}

          {/* Error Feedback */}
          {errorMsg && (
            <div className="cp-error-banner" role="alert">
              <ErrorOutlineIcon fontSize="small" />
              <span>{errorMsg}</span>
            </div>
          )}
        </form>
      </div>
    </div>
  );
};

export default CreatePostModal;
