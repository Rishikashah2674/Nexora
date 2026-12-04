import React, { useState, useRef, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  uploadStoryImage,
  uploadStoryVideo,
  cleanupStoryMedia
} from '../../api/StoryRequest';
import { publishStory } from '../../actions/StoryAction';
import {
  formatFileSize,
  validateSelectedMediaFiles
} from '../../utils/mediaUtils';
import CloseIcon from '@mui/icons-material/Close';
import AddPhotoAlternateOutlinedIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import VideocamOutlinedIcon from '@mui/icons-material/VideocamOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';

const MAX_STORY_CAPTION_LENGTH = 220;

const CreateStoryModal = ({ isOpen, onClose, onCreated }) => {
  const dispatch = useDispatch();
  const { user } = useSelector((state) => state.authReducer.authData || {});
  const storyUploading = useSelector((state) => state.storyReducer?.uploading);
  const serverPublic = process.env.REACT_APP_PUBLIC_FOLDER || 'http://localhost:5000/images/';

  const [selectedItem, setSelectedItem] = useState(null); // { type: 'image'|'video', file, previewUrl }
  const [caption, setCaption] = useState('');
  const [audience, setAudience] = useState(user?.isPrivate ? 'followers' : 'public');
  const [isDragging, setIsDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const imageInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const selectedItemRef = useRef(null);
  selectedItemRef.current = selectedItem;

  useEffect(() => {
    return () => {
      if (selectedItemRef.current?.previewUrl) {
        URL.revokeObjectURL(selectedItemRef.current.previewUrl);
      }
    };
  }, []);

  const isBusy = submitting || storyUploading;

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isBusy) {
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isBusy]);

  if (!isOpen) return null;

  const revokeCurrentPreview = () => {
    if (selectedItem?.previewUrl) {
      URL.revokeObjectURL(selectedItem.previewUrl);
    }
  };

  const resetForm = () => {
    revokeCurrentPreview();
    setSelectedItem(null);
    setCaption('');
    setIsDragging(false);
    setSubmitting(false);
    setUploadProgress(0);
    setStatusMessage('');
    setErrorMsg('');
  };

  const handleClose = () => {
    if (isBusy) return;
    resetForm();
    onClose();
  };

  const handleIncomingFiles = (fileList) => {
    if (!fileList || fileList.length === 0) return;

    const firstType = (fileList[0]?.type || '').toLowerCase();
    const isIncomingVideo = firstType.startsWith('video/') || /\.(mp4|webm)$/i.test(fileList[0]?.name || '');

    if (!isIncomingVideo && fileList.length > 1) {
      setErrorMsg('A story supports 1 image or 1 video at a time.');
      return;
    }

    const validation = validateSelectedMediaFiles(fileList, {
      currentImageCount: 0,
      hasCurrentVideo: Boolean(selectedItem?.type === 'video'),
      allowReplaceVideo: true
    });

    if (!validation.valid) {
      if (validation.error) setErrorMsg(validation.error);
      return;
    }

    setErrorMsg('');
    revokeCurrentPreview();

    const file = validation.validFiles[0];
    setSelectedItem({
      type: validation.mediaType,
      file,
      previewUrl: URL.createObjectURL(file)
    });
  };

  const handleImageChange = (e) => {
    if (e.target.files?.length) {
      handleIncomingFiles(e.target.files);
    }
    if (e.target) e.target.value = '';
  };

  const handleVideoChange = (e) => {
    if (e.target.files?.length) {
      handleIncomingFiles(e.target.files);
    }
    if (e.target) e.target.value = '';
  };

  const handleRemoveSelected = () => {
    revokeCurrentPreview();
    setSelectedItem(null);
    setErrorMsg('');
  };

  const handlePublish = async (e) => {
    e.preventDefault();
    if (!selectedItem || isBusy) {
      if (!selectedItem) setErrorMsg('Please select an image or video for your story.');
      return;
    }

    const trimmedCaption = caption.trim();
    if (trimmedCaption.length > MAX_STORY_CAPTION_LENGTH) {
      setErrorMsg(`Story caption cannot exceed ${MAX_STORY_CAPTION_LENGTH} characters.`);
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    setUploadProgress(0);
    setStatusMessage(
      selectedItem.type === 'video' ? 'Uploading story video...' : 'Uploading story photo...'
    );

    let uploadedRecord = null;
    try {
      const formData = new FormData();
      formData.append('file', selectedItem.file);

      const onUploadProgress = (evt) => {
        if (evt.total) {
          setUploadProgress(Math.round((evt.loaded / evt.total) * 100));
        }
      };

      const { data: uploadRes } =
        selectedItem.type === 'video'
          ? await uploadStoryVideo(formData, onUploadProgress)
          : await uploadStoryImage(formData, onUploadProgress);

      if (!uploadRes?.filename || !uploadRes?.uploadToken) {
        throw new Error('Server did not return a valid story upload receipt.');
      }

      uploadedRecord = {
        filename: uploadRes.filename,
        uploadToken: uploadRes.uploadToken
      };

      setStatusMessage('Publishing story...');
      const created = await dispatch(
        publishStory({
          mediaType: selectedItem.type,
          filename: uploadRes.filename,
          uploadToken: uploadRes.uploadToken,
          mimeType: uploadRes.mimeType || selectedItem.file.type || '',
          size: typeof uploadRes.size === 'number' ? uploadRes.size : selectedItem.file.size,
          caption: trimmedCaption,
          audience: user?.isPrivate ? 'followers' : audience
        })
      );

      resetForm();
      if (onCreated) onCreated(created);
      onClose();
    } catch (err) {
      if (uploadedRecord) {
        await cleanupStoryMedia(uploadedRecord.filename, uploadedRecord.uploadToken).catch(() => {});
      }
      setErrorMsg(
        err?.response?.data?.message || err?.message || 'Could not publish story. Please try again.'
      );
      setSubmitting(false);
      setStatusMessage('');
      setUploadProgress(0);
    }
  };

  const userAvatar = user?.profilePicture
    ? serverPublic + user.profilePicture
    : serverPublic + 'defaultProfile.png';

  return (
    <div
      className="story-create-backdrop"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-story-modal-title"
    >
      <div className="story-create-modal" onClick={(e) => e.stopPropagation()}>
        <div className="story-create-header">
          <button
            type="button"
            className="story-modal-close-btn"
            onClick={handleClose}
            disabled={isBusy}
            aria-label="Cancel create story"
          >
            <CloseIcon />
          </button>
          <h3 id="create-story-modal-title" className="story-create-title">
            Create Story
          </h3>
          <button
            type="button"
            className="nex-btn-primary story-publish-btn"
            onClick={handlePublish}
            disabled={isBusy || !selectedItem}
          >
            {isBusy ? 'Publishing...' : 'Publish Story'}
          </button>
        </div>

        <form className="story-create-form" onSubmit={handlePublish}>
          <div className="story-create-user-row">
            <img
              src={userAvatar}
              alt={user?.firstname || 'You'}
              className="story-create-avatar"
              onError={(e) => {
                e.target.onerror = null;
                e.target.src = serverPublic + 'defaultProfile.png';
              }}
            />
            <div className="story-create-meta">
              <span className="story-create-fullname">
                {user ? `${user.firstname} ${user.lastname}` : 'Nexora Member'}
              </span>
              <span className="story-create-note">
                {user?.isPrivate
                  ? 'Visible to your approved followers for 24 hours'
                  : 'Visible for 24 hours'}
              </span>
            </div>
            {user?.isPrivate ? (
              <span className="story-audience-locked" title="Private accounts share stories only with approved followers">
                Followers only
              </span>
            ) : (
              <select
                className="story-audience-select"
                aria-label="Story audience"
                value={audience}
                onChange={(e) => setAudience(e.target.value)}
                disabled={isBusy}
              >
                <option value="public">Everyone</option>
                <option value="followers">Followers only</option>
              </select>
            )}
          </div>

          {!selectedItem ? (
            <div
              className={`story-dropzone ${isDragging ? 'dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                if (!isBusy) setIsDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (!isBusy && e.dataTransfer.files?.length) {
                  handleIncomingFiles(e.dataTransfer.files);
                }
              }}
            >
              <p className="story-dropzone-title">Select photo or video for your Story</p>
              <p className="story-dropzone-sub">
                Photos: JPG, PNG, WebP (up to 5 MB) • Videos: MP4, WebM (up to 50 MB)
              </p>
              <div className="story-picker-actions">
                <button
                  type="button"
                  className="story-mode-btn"
                  onClick={() => imageInputRef.current?.click()}
                  disabled={isBusy}
                >
                  <AddPhotoAlternateOutlinedIcon fontSize="small" />
                  <span>Select Image</span>
                </button>
                <button
                  type="button"
                  className="story-mode-btn"
                  onClick={() => videoInputRef.current?.click()}
                  disabled={isBusy}
                >
                  <VideocamOutlinedIcon fontSize="small" />
                  <span>Select Video</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="story-preview-card">
              <div className="story-preview-media-box">
                {selectedItem.type === 'video' ? (
                  <video
                    src={selectedItem.previewUrl}
                    controls
                    playsInline
                    className="story-preview-media"
                  />
                ) : (
                  <img
                    src={selectedItem.previewUrl}
                    alt="Story preview"
                    className="story-preview-media"
                  />
                )}
              </div>
              <div className="story-preview-footer">
                <span className="story-preview-file-meta">
                  {selectedItem.file.name} ({formatFileSize(selectedItem.file.size)})
                </span>
                <button
                  type="button"
                  className="story-preview-remove-btn"
                  onClick={handleRemoveSelected}
                  disabled={isBusy}
                >
                  <DeleteOutlineIcon style={{ fontSize: 16 }} />
                  <span>Remove</span>
                </button>
              </div>
            </div>
          )}

          <input
            ref={imageInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            style={{ display: 'none' }}
            onChange={handleImageChange}
          />
          <input
            ref={videoInputRef}
            type="file"
            accept="video/mp4,video/webm,.mp4,.webm"
            style={{ display: 'none' }}
            onChange={handleVideoChange}
          />

          <div className="story-caption-wrap">
            <input
              type="text"
              className="nex-input story-caption-input"
              placeholder="Add an optional caption for your story..."
              value={caption}
              maxLength={MAX_STORY_CAPTION_LENGTH}
              onChange={(e) => setCaption(e.target.value)}
              disabled={isBusy}
            />
            <span className="story-caption-counter">
              {caption.length} / {MAX_STORY_CAPTION_LENGTH}
            </span>
          </div>

          {isBusy && (
            <div className="story-upload-progress">
              <div className="story-progress-text">
                <span>{statusMessage || 'Publishing story...'}</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="story-progress-track">
                <div className="story-progress-bar-fill" style={{ width: `${uploadProgress}%` }} />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="story-error-banner" role="alert">
              <ErrorOutlineIcon style={{ fontSize: 18, flexShrink: 0 }} />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="story-create-footer-actions">
            <button
              type="button"
              className="nex-btn-secondary"
              onClick={handleClose}
              disabled={isBusy}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="nex-btn-primary"
              disabled={isBusy || !selectedItem}
            >
              {isBusy ? 'Publishing...' : 'Publish Story'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CreateStoryModal;
