import React, { useState, useEffect, useRef } from 'react';
import './EditPostModal.css';
import { useDispatch } from 'react-redux';
import { uploadImages, uploadVideo } from '../../actions/UploadAction';
import { updatePost } from '../../actions/PostAction';
import { cleanupUploadedMedia } from '../../api/UploadRequest';
import {
  MAX_POST_IMAGES,
  formatFileSize,
  getNormalizedPostMedia,
  resolveMediaUrl,
  validateSelectedMediaFiles
} from '../../utils/mediaUtils';
import CloseIcon from '@mui/icons-material/Close';
import AddPhotoAlternateOutlinedIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import VideocamOutlinedIcon from '@mui/icons-material/VideocamOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';

const MAX_DESC_LENGTH = 2200;

const EditPostModal = ({ isOpen, post, onClose, onUpdated }) => {
  const dispatch = useDispatch();
  const addImagesInputRef = useRef(null);
  const replaceImagesInputRef = useRef(null);
  const videoInputRef = useRef(null);

  const [desc, setDesc] = useState('');
  // Items: Array<{ id, kind: 'existing' | 'new', type: 'image' | 'video', filename?, mimeType?, size?, file?, previewUrl }>
  const [mediaItems, setMediaItems] = useState([]);
  const [saving, setSaving] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const mediaItemsRef = useRef([]);
  mediaItemsRef.current = mediaItems;

  const revokeNewItems = (items) => {
    for (const item of items || []) {
      if (item?.kind === 'new' && item?.previewUrl) {
        URL.revokeObjectURL(item.previewUrl);
      }
    }
  };

  // Cleanup newly created blob URLs on unmount
  useEffect(() => {
    return () => {
      revokeNewItems(mediaItemsRef.current);
    };
  }, []);

  // Initialize whenever modal opens with a post
  useEffect(() => {
    if (isOpen && post) {
      revokeNewItems(mediaItemsRef.current);
      const initialMedia = getNormalizedPostMedia(post).map((item, idx) => ({
        id: `existing-${idx}-${item.filename}`,
        kind: 'existing',
        type: item.type,
        filename: item.filename,
        mimeType: item.mimeType || '',
        size: item.size || 0,
        previewUrl: resolveMediaUrl(item)
      }));
      setDesc(post.desc || '');
      setMediaItems(initialMedia);
      setSaving(false);
      setUploadProgress(0);
      setStatusMessage('');
      setErrorMsg('');
    }
  }, [isOpen, post]);

  // Escape key closes when idle
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !saving) {
        revokeNewItems(mediaItemsRef.current);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, saving, onClose]);

  if (!isOpen || !post) return null;

  const currentMode = mediaItems[0]?.type || null; // 'image' | 'video' | null
  const trimmedDesc = desc.trim();
  const canSave = !saving && (trimmedDesc.length > 0 || mediaItems.length > 0);

  const handleAddImagesChange = (e) => {
    const files = e.target.files;
    if (e.target) e.target.value = '';
    if (!files?.length) return;

    const validation = validateSelectedMediaFiles(files, {
      currentImageCount: currentMode === 'image' ? mediaItems.length : 0,
      hasCurrentVideo: currentMode === 'video'
    });

    if (!validation.valid) {
      setErrorMsg(validation.error);
      return;
    }

    setErrorMsg('');
    const appended = validation.validFiles.map((file) => ({
      id: `new-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      kind: 'new',
      type: 'image',
      file,
      mimeType: file.type,
      size: file.size,
      previewUrl: URL.createObjectURL(file)
    }));
    setMediaItems((prev) => [...prev, ...appended]);
  };

  const handleReplaceAllImagesChange = (e) => {
    const files = e.target.files;
    if (e.target) e.target.value = '';
    if (!files?.length) return;

    const validation = validateSelectedMediaFiles(files, {
      currentImageCount: 0,
      hasCurrentVideo: false
    });

    if (!validation.valid || validation.mediaType !== 'image') {
      setErrorMsg(validation.error || 'Please choose JPG, JPEG, PNG, or WebP images.');
      return;
    }

    setErrorMsg('');
    revokeNewItems(mediaItems);
    const nextItems = validation.validFiles.map((file) => ({
      id: `new-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      kind: 'new',
      type: 'image',
      file,
      mimeType: file.type,
      size: file.size,
      previewUrl: URL.createObjectURL(file)
    }));
    setMediaItems(nextItems);
  };

  const handleVideoChange = (e) => {
    const files = e.target.files;
    if (e.target) e.target.value = '';
    if (!files?.length) return;

    // Validate video on clean slate since replacing/switching replaces existing media collection
    const validation = validateSelectedMediaFiles(files, {
      currentImageCount: 0,
      hasCurrentVideo: false,
      allowReplaceVideo: true
    });

    if (!validation.valid || validation.mediaType !== 'video') {
      setErrorMsg(validation.error || 'Please select a valid MP4 or WebM video up to 50 MB.');
      return;
    }

    setErrorMsg('');
    revokeNewItems(mediaItems);
    const videoFile = validation.validFiles[0];
    setMediaItems([
      {
        id: `new-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        kind: 'new',
        type: 'video',
        file: videoFile,
        mimeType: videoFile.type,
        size: videoFile.size,
        previewUrl: URL.createObjectURL(videoFile)
      }
    ]);
  };

  const handleRemoveItem = (id) => {
    setMediaItems((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.kind === 'new' && target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
    setErrorMsg('');
  };

  const handleClearAllMedia = () => {
    revokeNewItems(mediaItems);
    setMediaItems([]);
    setErrorMsg('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSave) {
      setErrorMsg('Post cannot be empty. Provide a caption or keep media attached.');
      return;
    }

    setSaving(true);
    setUploadProgress(0);
    setErrorMsg('');

    const newItems = mediaItems.filter((item) => item.kind === 'new');
    const newlyUploadedReceipts = [];
    const uploadedByItemId = new Map();

    if (newItems.length > 0) {
      const onProgress = (evt) => {
        if (evt.total > 0) {
          setUploadProgress(Math.min(100, Math.round((evt.loaded * 100) / evt.total)));
        }
      };

      if (currentMode === 'video') {
        setStatusMessage('Uploading video...');
        const formData = new FormData();
        formData.append('file', newItems[0].file);
        try {
          const res = await dispatch(uploadVideo(formData, onProgress));
          if (!res?.filename) {
            throw new Error('Video upload did not return a filename.');
          }
          const uploadedEntry = res.file || {
            type: 'video',
            filename: res.filename,
            mimeType: res.mimeType || newItems[0].file.type,
            size: res.size || newItems[0].file.size,
            uploadToken: res.uploadToken
          };
          newlyUploadedReceipts.push(uploadedEntry);
          uploadedByItemId.set(newItems[0].id, uploadedEntry);
        } catch (err) {
          setErrorMsg(
            err?.response?.data?.message ||
              err?.message ||
              'Failed to upload replacement video. Changes were not saved.'
          );
          setStatusMessage('');
          setUploadProgress(0);
          setSaving(false);
          return;
        }
      } else {
        setStatusMessage(
          newItems.length > 1 ? `Uploading ${newItems.length} images...` : 'Uploading image...'
        );
        const formData = new FormData();
        newItems.forEach((item) => formData.append('files', item.file));
        try {
          const res = await dispatch(uploadImages(formData, onProgress));
          if (!Array.isArray(res?.files) || res.files.length !== newItems.length) {
            throw new Error('Image upload returned mismatched file count.');
          }
          newItems.forEach((item, idx) => {
            const uploadedEntry = res.files[idx];
            newlyUploadedReceipts.push(uploadedEntry);
            uploadedByItemId.set(item.id, uploadedEntry);
          });
        } catch (err) {
          setErrorMsg(
            err?.response?.data?.message ||
              err?.message ||
              'Failed to upload new images. Changes were not saved.'
          );
          setStatusMessage('');
          setUploadProgress(0);
          setSaving(false);
          return;
        }
      }
    }

    setStatusMessage('Saving...');
    const finalMediaPayload = mediaItems.map((item, idx) => {
      if (item.kind === 'existing') {
        return {
          type: item.type,
          filename: item.filename,
          mimeType: item.mimeType || '',
          size: item.size || 0,
          order: idx
        };
      }
      const uploaded = uploadedByItemId.get(item.id);
      return {
        type: uploaded.type || item.type,
        filename: uploaded.filename,
        mimeType: uploaded.mimeType || item.mimeType || '',
        size: uploaded.size || item.size || 0,
        order: idx,
        uploadToken: uploaded.uploadToken
      };
    });

    try {
      const updatedPost = await dispatch(
        updatePost(post._id, {
          desc: trimmedDesc,
          media: finalMediaPayload
        })
      );
      revokeNewItems(mediaItems);
      if (onUpdated) {
        onUpdated(updatedPost);
      }
      onClose();
    } catch (err) {
      // Only clean up NEWLY uploaded files; keep existing post files untouched
      if (newlyUploadedReceipts.length > 0) {
        try {
          await cleanupUploadedMedia(newlyUploadedReceipts);
        } catch (_cleanupErr) {
          // Preserve primary error
        }
      }
      setErrorMsg(
        err?.response?.data?.message ||
          (typeof err?.response?.data === 'string' ? err.response.data : null) ||
          'Failed to save post changes. Please try again.'
      );
    } finally {
      setStatusMessage('');
      setUploadProgress(0);
      setSaving(false);
    }
  };

  const handleBackdropClose = () => {
    if (saving) return;
    revokeNewItems(mediaItems);
    onClose();
  };

  return (
    <div
      className="epm-backdrop"
      onClick={handleBackdropClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="nex-edit-post-title"
    >
      <div className="epm-card" onClick={(e) => e.stopPropagation()}>
        <div className="epm-header">
          <button
            type="button"
            className="epm-close-btn"
            onClick={handleBackdropClose}
            disabled={saving}
            aria-label="Close editor"
          >
            <CloseIcon fontSize="small" />
          </button>
          <h3 id="nex-edit-post-title" className="epm-title">
            Edit Post
          </h3>
          <button
            type="button"
            className="nex-btn-primary epm-save-btn"
            onClick={handleSubmit}
            disabled={!canSave}
          >
            {saving ? statusMessage || 'Saving...' : 'Save Changes'}
          </button>
        </div>

        <form className="epm-form" onSubmit={handleSubmit}>
          <div className="epm-field">
            <label className="epm-label" htmlFor="edit-post-desc">
              Caption
            </label>
            <textarea
              id="edit-post-desc"
              className="epm-textarea"
              placeholder="Write your caption..."
              value={desc}
              onChange={(e) => {
                setDesc(e.target.value);
                if (errorMsg) setErrorMsg('');
              }}
              maxLength={MAX_DESC_LENGTH}
              disabled={saving}
              rows={4}
            />
            <div className="epm-char-row">
              <span className={`epm-char-count ${desc.length >= MAX_DESC_LENGTH - 100 ? 'near-limit' : ''}`}>
                {desc.length.toLocaleString()} / {MAX_DESC_LENGTH.toLocaleString()}
              </span>
            </div>
          </div>

          <input
            ref={addImagesInputRef}
            type="file"
            style={{ display: 'none' }}
            multiple
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            onChange={handleAddImagesChange}
          />
          <input
            ref={replaceImagesInputRef}
            type="file"
            style={{ display: 'none' }}
            multiple
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            onChange={handleReplaceAllImagesChange}
          />
          <input
            ref={videoInputRef}
            type="file"
            style={{ display: 'none' }}
            accept=".mp4,.webm,video/mp4,video/webm"
            onChange={handleVideoChange}
          />

          <div className="epm-media-section">
            <div className="epm-media-header">
              <span className="epm-label">
                Media{' '}
                {currentMode === 'image'
                  ? `(${mediaItems.length}/${MAX_POST_IMAGES} images)`
                  : currentMode === 'video'
                  ? '(1 video)'
                  : '(None)'}
              </span>
              <div className="epm-media-controls">
                {currentMode === 'image' && mediaItems.length < MAX_POST_IMAGES && (
                  <button
                    type="button"
                    className="epm-media-btn"
                    onClick={() => addImagesInputRef.current?.click()}
                    disabled={saving}
                  >
                    <AddPhotoAlternateOutlinedIcon fontSize="small" />
                    <span>Add Images</span>
                  </button>
                )}
                <button
                  type="button"
                  className="epm-media-btn"
                  onClick={() => replaceImagesInputRef.current?.click()}
                  disabled={saving}
                >
                  <AddPhotoAlternateOutlinedIcon fontSize="small" />
                  <span>{currentMode === 'image' ? 'Replace All' : 'Use Images'}</span>
                </button>
                <button
                  type="button"
                  className="epm-media-btn"
                  onClick={() => videoInputRef.current?.click()}
                  disabled={saving}
                >
                  <VideocamOutlinedIcon fontSize="small" />
                  <span>{currentMode === 'video' ? 'Replace Video' : 'Use Video'}</span>
                </button>
                {mediaItems.length > 0 && (
                  <button
                    type="button"
                    className="epm-media-btn danger"
                    onClick={handleClearAllMedia}
                    disabled={saving}
                  >
                    <DeleteOutlineIcon fontSize="small" />
                    <span>Remove All</span>
                  </button>
                )}
              </div>
            </div>

            {currentMode === 'image' && (
              <div className={`epm-multi-grid count-${Math.min(mediaItems.length, 4)}`}>
                {mediaItems.map((item) => (
                  <div key={item.id} className="epm-grid-tile">
                    <img src={item.previewUrl} alt={item.filename || item.file?.name || 'Post media'} />
                    <button
                      type="button"
                      className="epm-tile-remove"
                      onClick={() => handleRemoveItem(item.id)}
                      disabled={saving}
                      aria-label="Remove image"
                    >
                      <CloseIcon fontSize="small" />
                    </button>
                    {item.kind === 'new' && item.file && (
                      <span className="epm-tile-badge">{formatFileSize(item.file.size)}</span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {currentMode === 'video' && mediaItems[0] && (
              <div className="epm-preview-wrap">
                <video
                  src={mediaItems[0].previewUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="epm-preview-video"
                />
              </div>
            )}

            {mediaItems.length === 0 && (
              <div className="epm-no-media">
                {getNormalizedPostMedia(post).length > 0
                  ? 'All media will be removed when you save changes.'
                  : 'No media attached (text-only post).'}
              </div>
            )}
          </div>

          {saving && uploadProgress > 0 && uploadProgress < 100 && (
            <div className="epm-progress-wrap" aria-live="polite">
              <div className="epm-progress-label">
                <span>{statusMessage || 'Uploading...'}</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="epm-progress-track">
                <div className="epm-progress-fill" style={{ width: `${uploadProgress}%` }} />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="epm-error-banner" role="alert">
              <ErrorOutlineIcon fontSize="small" />
              <span>{errorMsg}</span>
            </div>
          )}
        </form>
      </div>
    </div>
  );
};

export default EditPostModal;
