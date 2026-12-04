import React, { useState, useEffect, useRef } from 'react';
import './ProfileModal.css';
import { useDispatch, useSelector } from 'react-redux';
import { useParams } from 'react-router-dom';
import { uploadImage } from '../../actions/UploadAction';
import { updateUser } from '../../actions/UserAction';
import * as UserApi from '../../api/UserRequest';
import CloseIcon from '@mui/icons-material/Close';
import CameraAltOutlinedIcon from '@mui/icons-material/CameraAltOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { getPublicImagesBase } from '../../utils/mediaUtils';

const RESERVED_SET = new Set([
  'admin', 'administrator', 'nexora', 'root', 'settings',
  'api', 'auth', 'null', 'undefined', 'support', 'help',
  'moderator', 'system', 'dashboard', 'explore', 'search',
  'profile', 'user', 'users', 'post', 'posts'
]);

function ProfileModal({ modalOpened, setModalOpened, data, onUpdateSuccess }) {
  const { password, ...other } = data || {};
  const [formData, setFormData] = useState(other || {});
  const [usernameInput, setUsernameInput] = useState(other?.username || '');
  const [usernameStatus, setUsernameStatus] = useState(other?.username ? 'current' : 'empty');
  const [usernameMessage, setUsernameMessage] = useState('');
  const [profileImage, setProfileImage] = useState(null);
  const [coverImage, setCoverImage] = useState(null);
  const [updating, setUpdating] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const dispatch = useDispatch();
  const param = useParams();
  const { user } = useSelector((state) => state.authReducer.authData || {});
  const serverPublic = getPublicImagesBase();

  const checkTimeoutRef = useRef(null);

  // Sync state whenever modal opens or parent data updates
  useEffect(() => {
    if (data) {
      const { password: _, ...clean } = data;
      setFormData(clean);
      const currentHandle = clean.username || '';
      setUsernameInput(currentHandle);
      setUsernameStatus(currentHandle ? 'current' : 'empty');
      setUsernameMessage(currentHandle ? 'Your current handle' : '');
      setProfileImage(null);
      setCoverImage(null);
      setErrorMessage('');
    }
  }, [data, modalOpened]);

  // Debounced username validation and availability check
  useEffect(() => {
    if (!modalOpened) return;

    if (checkTimeoutRef.current) {
      clearTimeout(checkTimeoutRef.current);
    }

    const trimmed = usernameInput.trim().toLowerCase();
    const currentHandle = (data?.username || '').toLowerCase();

    // If unchanged and user already had this username
    if (currentHandle && trimmed === currentHandle) {
      setUsernameStatus('current');
      setUsernameMessage('Your current handle');
      return;
    }

    // If empty
    if (!trimmed) {
      if (currentHandle) {
        setUsernameStatus('invalid_format');
        setUsernameMessage('Username cannot be empty');
      } else {
        setUsernameStatus('empty');
        setUsernameMessage('Add a unique @username for your profile');
      }
      return;
    }

    // Local length validation
    if (trimmed.length < 3 || trimmed.length > 20) {
      setUsernameStatus('invalid_format');
      setUsernameMessage('Must be 3 to 20 characters');
      return;
    }

    // Character validation (letters, numbers, underscores)
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(trimmed)) {
      setUsernameStatus('invalid_format');
      setUsernameMessage('Only letters, numbers, and underscores allowed');
      return;
    }

    // Reserved usernames check
    if (RESERVED_SET.has(trimmed)) {
      setUsernameStatus('reserved');
      setUsernameMessage(`'${trimmed}' is a reserved system handle`);
      return;
    }

    // Backend availability check
    setUsernameStatus('checking');
    setUsernameMessage('Checking availability...');

    checkTimeoutRef.current = setTimeout(async () => {
      try {
        const { data: resData } = await UserApi.checkUsername(trimmed, user?._id);
        if (resData.available) {
          setUsernameStatus('available');
          setUsernameMessage(`@${trimmed} is available!`);
        } else {
          setUsernameStatus(resData.reason || 'taken');
          setUsernameMessage(resData.message || 'Username already taken');
        }
      } catch (err) {
        setUsernameStatus('unverified');
        setUsernameMessage('Could not reach server to check availability — Save will validate on submit');
      }
    }, 350);

    return () => {
      if (checkTimeoutRef.current) {
        clearTimeout(checkTimeoutRef.current);
      }
    };
  }, [usernameInput, modalOpened, data?.username, user?._id]);

  if (!modalOpened) return null;

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleUsernameChange = (e) => {
    const sanitized = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '');
    setUsernameInput(sanitized);
  };

  const onImageChange = (event) => {
    if (event.target.files && event.target.files[0]) {
      const file = event.target.files[0];
      if (event.target.name === 'profileImage') {
        setProfileImage(file);
      } else if (event.target.name === 'coverImage') {
        setCoverImage(file);
      }
    }
  };

  const isSaveDisabled =
    updating ||
    usernameStatus === 'checking' ||
    usernameStatus === 'taken' ||
    usernameStatus === 'reserved' ||
    usernameStatus === 'invalid_format';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSaveDisabled) return;

    setUpdating(true);
    setErrorMessage('');

    let userData = { ...formData };

    // Include username if set or valid
    const trimmedUsername = usernameInput.trim().toLowerCase();
    if (trimmedUsername) {
      userData.username = trimmedUsername;
    }

    // Upload profile picture if a new file was chosen
    if (profileImage) {
      const imgData = new FormData();
      const fileName = `${Date.now()}_${profileImage.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      imgData.append('name', fileName);
      imgData.append('file', profileImage);
      try {
        const uploadRes = await dispatch(uploadImage(imgData));
        userData.profilePicture = uploadRes?.filename || fileName;
      } catch (error) {
        console.error('Profile image upload failed:', error);
        setErrorMessage('Failed to upload profile picture. Please try again.');
        setUpdating(false);
        return;
      }
    }

    // Upload cover picture if a new file was chosen
    if (coverImage) {
      const cData = new FormData();
      const fileName = `${Date.now()}_${coverImage.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      cData.append('name', fileName);
      cData.append('file', coverImage);
      try {
        const uploadRes = await dispatch(uploadImage(cData));
        userData.coverPicture = uploadRes?.filename || fileName;
      } catch (error) {
        console.error('Cover image upload failed:', error);
        setErrorMessage('Failed to upload cover banner. Please try again.');
        setUpdating(false);
        return;
      }
    }

    try {
      await dispatch(updateUser(param.id || user._id, userData));
      if (onUpdateSuccess) {
        onUpdateSuccess(userData);
      }
      setModalOpened(false);
    } catch (err) {
      console.error('User update failed:', err);
      const serverMsg =
        err.response?.data?.message || 'Failed to update profile. Please verify your information.';
      setErrorMessage(serverMsg);
    } finally {
      setUpdating(false);
    }
  };

  const currentAvatar = profileImage
    ? URL.createObjectURL(profileImage)
    : formData.profilePicture
    ? serverPublic + formData.profilePicture
    : serverPublic + 'defaultProfile.png';

  const currentCover = coverImage
    ? URL.createObjectURL(coverImage)
    : formData.coverPicture
    ? serverPublic + formData.coverPicture
    : serverPublic + 'defaultCover.jpg';

  return (
    <div className="pm-backdrop" onClick={() => setModalOpened(false)}>
      <div className="pm-card" onClick={(e) => e.stopPropagation()}>
        {/* Modal Header */}
        <div className="pm-header">
          <button
            type="button"
            className="pm-close"
            onClick={() => setModalOpened(false)}
            aria-label="Close"
          >
            <CloseIcon fontSize="small" />
          </button>
          <h3 className="pm-title">Edit Profile</h3>
          <button
            type="button"
            className="pm-save-btn"
            onClick={handleSubmit}
            disabled={isSaveDisabled}
          >
            {updating ? 'Saving...' : 'Save'}
          </button>
        </div>

        {/* Error Alert */}
        {errorMessage && (
          <div className="pm-error-alert">
            <ErrorOutlineIcon fontSize="small" />
            <span>{errorMessage}</span>
          </div>
        )}

        <form className="pm-form" onSubmit={handleSubmit}>
          {/* Cover Photo Management */}
          <div className="pm-cover-container">
            <div className="pm-cover-preview-wrap">
              <img
                src={currentCover}
                alt="Cover Preview"
                className="pm-cover-preview"
                onError={(e) => {
                  e.target.onerror = null;
                  e.target.src = serverPublic + 'defaultCover.jpg';
                }}
              />
              <div className="pm-cover-overlay">
                <label htmlFor="coverImageInput" className="pm-cover-badge">
                  <CameraAltOutlinedIcon fontSize="small" />
                  <span>{coverImage || formData.coverPicture ? 'Change Cover' : 'Add Cover'}</span>
                </label>
              </div>
            </div>
            <input
              id="coverImageInput"
              type="file"
              name="coverImage"
              accept="image/png,image/jpeg,image/webp"
              onChange={onImageChange}
              style={{ display: 'none' }}
            />
          </div>

          {/* Avatar Row */}
          <div className="pm-avatar-row">
            <div className="pm-avatar-wrap">
              <img
                src={currentAvatar}
                alt="Avatar Preview"
                className="pm-avatar-img"
                onError={(e) => {
                  e.target.onerror = null;
                  e.target.src = serverPublic + 'defaultProfile.png';
                }}
              />
              <label htmlFor="profileImageInput" className="pm-avatar-badge" title="Change photo">
                <CameraAltOutlinedIcon style={{ fontSize: 16 }} />
              </label>
              <input
                id="profileImageInput"
                type="file"
                name="profileImage"
                accept="image/png,image/jpeg,image/webp"
                onChange={onImageChange}
                style={{ display: 'none' }}
              />
            </div>
            <div className="pm-avatar-text">
              <span className="pm-avatar-fullname">
                {formData.firstname || ''} {formData.lastname || ''}
              </span>
              <label htmlFor="profileImageInput" className="pm-change-photo-link">
                Change profile picture
              </label>
            </div>
          </div>

          {/* Form Fields */}
          <div className="pm-fields-group">
            {/* Username Editing Field */}
            <div className="pm-field-row">
              <div className="pm-field-label-row">
                <label className="pm-label">Username</label>
                {usernameStatus === 'available' && (
                  <span className="pm-badge pm-badge-success">
                    <CheckCircleOutlineIcon style={{ fontSize: 13 }} /> Available
                  </span>
                )}
                {usernameStatus === 'current' && (
                  <span className="pm-badge pm-badge-info">Current handle</span>
                )}
                {usernameStatus === 'checking' && (
                  <span className="pm-badge pm-badge-checking">Checking...</span>
                )}
                {usernameStatus === 'unverified' && (
                  <span className="pm-badge pm-badge-info">Pending server check</span>
                )}
                {(usernameStatus === 'taken' ||
                  usernameStatus === 'reserved' ||
                  usernameStatus === 'invalid_format') && (
                  <span className="pm-badge pm-badge-error">
                    <ErrorOutlineIcon style={{ fontSize: 13 }} /> Invalid
                  </span>
                )}
              </div>

              <div className="pm-input-with-addon">
                <span className="pm-addon">@</span>
                <input
                  type="text"
                  className={`pm-input pm-input-addon ${
                    usernameStatus === 'available'
                      ? 'pm-input-success'
                      : usernameStatus === 'taken' ||
                        usernameStatus === 'reserved' ||
                        usernameStatus === 'invalid_format'
                      ? 'pm-input-error'
                      : ''
                  }`}
                  placeholder="your_handle"
                  value={usernameInput}
                  onChange={handleUsernameChange}
                  maxLength={20}
                  autoComplete="off"
                  spellCheck="false"
                />
              </div>

              {usernameMessage && (
                <span
                  className={`pm-helper-text ${
                    usernameStatus === 'available'
                      ? 'pm-helper-success'
                      : usernameStatus === 'current'
                      ? 'pm-helper-info'
                      : usernameStatus === 'taken' ||
                        usernameStatus === 'reserved' ||
                        usernameStatus === 'invalid_format'
                      ? 'pm-helper-error'
                      : ''
                  }`}
                >
                  {usernameMessage}
                </span>
              )}
            </div>

            {/* Names (2-column grid) */}
            <div className="pm-grid-2">
              <div className="pm-field-row">
                <label className="pm-label">First Name</label>
                <input
                  type="text"
                  className="pm-input"
                  name="firstname"
                  onChange={handleChange}
                  value={formData.firstname || ''}
                  placeholder="First name"
                />
              </div>

              <div className="pm-field-row">
                <label className="pm-label">Last Name</label>
                <input
                  type="text"
                  className="pm-input"
                  name="lastname"
                  onChange={handleChange}
                  value={formData.lastname || ''}
                  placeholder="Last name"
                />
              </div>
            </div>

            {/* Bio / Profession */}
            <div className="pm-field-row">
              <label className="pm-label">Bio / Works At</label>
              <input
                type="text"
                className="pm-input"
                placeholder="Software Engineer, Creator, Designer..."
                name="worksAt"
                onChange={handleChange}
                value={formData.worksAt || ''}
              />
            </div>

            {/* About text */}
            <div className="pm-field-row">
              <label className="pm-label">About</label>
              <textarea
                className="pm-input pm-textarea"
                rows="2"
                placeholder="A short introduction about yourself..."
                name="about"
                onChange={handleChange}
                value={formData.about || ''}
              />
            </div>

            {/* Location (2-column grid) */}
            <div className="pm-grid-2">
              <div className="pm-field-row">
                <label className="pm-label">Lives In</label>
                <input
                  type="text"
                  className="pm-input"
                  placeholder="City, State"
                  name="livesin"
                  onChange={handleChange}
                  value={formData.livesin || ''}
                />
              </div>

              <div className="pm-field-row">
                <label className="pm-label">Country</label>
                <input
                  type="text"
                  className="pm-input"
                  placeholder="Country"
                  name="country"
                  onChange={handleChange}
                  value={formData.country || ''}
                />
              </div>
            </div>

            {/* Relationship */}
            <div className="pm-field-row">
              <label className="pm-label">Relationship</label>
              <input
                type="text"
                className="pm-input"
                placeholder="Single, Married, In a relationship..."
                name="relationship"
                onChange={handleChange}
                value={formData.relationship || ''}
              />
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

export default ProfileModal;
