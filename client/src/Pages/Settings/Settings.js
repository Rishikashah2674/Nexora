import React, { useState, useEffect, useRef } from 'react';
import './Settings.css';
import { Link, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import Sidebar from '../../Components/Navigation/Sidebar';
import TopNav from '../../Components/Navigation/TopNav';
import BottomNav from '../../Components/Navigation/BottomNav';
import CreatePostModal from '../../Components/CreatePostModal/CreatePostModal';
import SearchModal from '../../Components/SearchModal/SearchModal';
import ExploreModal from '../../Components/ExploreModal/ExploreModal';
import * as UserApi from '../../api/UserRequest';
import { updateUser } from '../../actions/UserAction';
import { logOut } from '../../actions/AuthAction';
import { validatePassword } from '../../utils/validation';

import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PublicOutlinedIcon from '@mui/icons-material/PublicOutlined';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import WarningAmberOutlinedIcon from '@mui/icons-material/WarningAmberOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import PersonAddOutlinedIcon from '@mui/icons-material/PersonAddOutlined';
import { getPublicImagesBase } from '../../utils/mediaUtils';

const Settings = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { user, token } = useSelector((state) => state.authReducer.authData || {});
  const serverPublic = getPublicImagesBase();

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [exploreModalOpen, setExploreModalOpen] = useState(false);

  // Privacy state
  const [isPrivate, setIsPrivate] = useState(Boolean(user?.isPrivate));
  const [privacyLoading, setPrivacyLoading] = useState(false);
  const [privacyFeedback, setPrivacyFeedback] = useState({ type: '', text: '' });
  const [followRequests, setFollowRequests] = useState([]);
  const [requestActionId, setRequestActionId] = useState(null);
  const hasToggledPrivacyRef = useRef(false);

  // Change Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showPwd, setShowPwd] = useState({ current: false, next: false, confirm: false });
  const [pwdLoading, setPwdLoading] = useState(false);
  const [pwdFeedback, setPwdFeedback] = useState({ type: '', text: '' });

  // Deactivate Account state
  const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false);
  const [deactivatePassword, setDeactivatePassword] = useState('');
  const [showDeactivatePwd, setShowDeactivatePwd] = useState(false);
  const [deactivateLoading, setDeactivateLoading] = useState(false);
  const [deactivateError, setDeactivateError] = useState('');

  // Sync latest privacy setting & pending follow requests from DB on mount
  useEffect(() => {
    const syncAccountState = async () => {
      if (!user?._id) return;
      try {
        const [{ data: freshUser }, { data: reqList }] = await Promise.all([
          UserApi.getUser(user._id),
          UserApi.getFollowRequests(user._id)
        ]);
        if (freshUser) {
          if (!hasToggledPrivacyRef.current) {
            setIsPrivate(Boolean(freshUser.isPrivate));
          }
          dispatch({
            type: 'UPDATING_SUCCESS',
            data: { user: { ...user, ...freshUser }, token }
          });
        }
        setFollowRequests(Array.isArray(reqList) ? reqList : []);
      } catch (err) {
        console.error('Error syncing settings state:', err);
      }
    };
    syncAccountState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?._id]);

  const handleSelectPrivacy = async (nextValue) => {
    if (!user?._id || privacyLoading || nextValue === isPrivate) return;
    hasToggledPrivacyRef.current = true;
    setPrivacyLoading(true);
    setPrivacyFeedback({ type: '', text: '' });

    try {
      await dispatch(updateUser(user._id, { isPrivate: nextValue }));
      setIsPrivate(nextValue);
      if (!nextValue) {
        setFollowRequests([]);
      }
      setPrivacyFeedback({
        type: 'success',
        text: nextValue
          ? 'Switched to Private Account. New followers will require your approval before they can view your posts and stories.'
          : 'Switched to Public Account. Anyone can follow you without approval and view your public content.'
      });
    } catch (error) {
      const msg = error?.response?.data?.message || 'Could not update privacy setting.';
      setPrivacyFeedback({ type: 'error', text: msg });
    } finally {
      setPrivacyLoading(false);
    }
  };

  const handleAcceptRequest = async (requesterId) => {
    if (!user?._id || requestActionId) return;
    setRequestActionId(requesterId);
    try {
      await UserApi.acceptFollowRequest(user._id, requesterId);
      setFollowRequests((prev) => prev.filter((r) => r._id !== requesterId));
      const updatedFollowers = [...(user.followers || []), requesterId];
      dispatch({
        type: 'UPDATING_SUCCESS',
        data: { user: { ...user, followers: updatedFollowers }, token }
      });
    } catch (err) {
      setPrivacyFeedback({
        type: 'error',
        text: err?.response?.data?.message || 'Failed to accept follow request.'
      });
    } finally {
      setRequestActionId(null);
    }
  };

  const handleRejectRequest = async (requesterId) => {
    if (!user?._id || requestActionId) return;
    setRequestActionId(requesterId);
    try {
      await UserApi.rejectFollowRequest(user._id, requesterId);
      setFollowRequests((prev) => prev.filter((r) => r._id !== requesterId));
    } catch (err) {
      setPrivacyFeedback({
        type: 'error',
        text: err?.response?.data?.message || 'Failed to decline follow request.'
      });
    } finally {
      setRequestActionId(null);
    }
  };

  const passwordValidation = validatePassword(newPassword);
  const passwordsMatch = Boolean(newPassword && confirmNewPassword && newPassword === confirmNewPassword);

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setPwdFeedback({ type: '', text: '' });

    if (!currentPassword) {
      setPwdFeedback({ type: 'error', text: 'Please enter your current password.' });
      return;
    }

    if (!passwordValidation.valid) {
      setPwdFeedback({ type: 'error', text: passwordValidation.message });
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setPwdFeedback({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }

    setPwdLoading(true);
    try {
      const { data } = await UserApi.changePassword(currentPassword, newPassword);
      if (data?.token && data?.user) {
        dispatch({
          type: 'UPDATING_SUCCESS',
          data: { user: data.user, token: data.token }
        });
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPwdFeedback({
        type: 'success',
        text: data?.message || 'Password updated successfully. Previous sessions have been invalidated.'
      });
    } catch (error) {
      const msg = error?.response?.data?.message || 'Failed to change password. Please check your current password.';
      setPwdFeedback({ type: 'error', text: msg });
    } finally {
      setPwdLoading(false);
    }
  };

  const handleDeactivateSubmit = async (e) => {
    e.preventDefault();
    setDeactivateError('');

    if (!deactivatePassword) {
      setDeactivateError('Please enter your password to confirm account deactivation.');
      return;
    }

    setDeactivateLoading(true);
    try {
      await UserApi.deactivateAccount(deactivatePassword);
      dispatch(logOut());
      navigate('/auth');
    } catch (error) {
      const msg = error?.response?.data?.message || 'Unable to deactivate account. Please verify your password.';
      setDeactivateError(msg);
      setDeactivateLoading(false);
    }
  };

  return (
    <div className="Settings-page-layout">
      <Sidebar
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={() => setSearchModalOpen(true)}
        onOpenExplore={() => setExploreModalOpen(true)}
      />

      <TopNav
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={() => setSearchModalOpen(true)}
      />

      <main className="Settings-main-container">
        <div className="Settings-content-wrap">
          <header className="settings-page-header">
            <div>
              <h1 className="settings-page-title">Account Security & Settings</h1>
              <p className="settings-page-subtitle">
                Manage your privacy controls, password security, recovery options, and account status.
              </p>
            </div>
            {user?._id && (
              <Link to={`/profile/${user._id}`} className="nex-btn-secondary">
                View Profile
              </Link>
            )}
          </header>

          <div className="settings-cards-stack">
            {/* 1. Account Privacy */}
            <section className="nex-card settings-card" aria-labelledby="privacy-heading">
              <div className="settings-card-header">
                <div className="settings-icon-badge primary">
                  {isPrivate ? <LockOutlinedIcon /> : <PublicOutlinedIcon />}
                </div>
                <div className="settings-privacy-head-copy">
                  <div className="settings-privacy-title-row">
                    <h2 id="privacy-heading" className="settings-card-title">
                      Account Privacy
                    </h2>
                    <span className={`privacy-status-pill ${isPrivate ? 'private' : 'public'}`}>
                      {isPrivate ? 'Private Account' : 'Public Account'}
                    </span>
                  </div>
                  <p className="settings-card-desc">
                    Choose who can see your posts, stories, and follow your account.
                  </p>
                </div>
              </div>

              <div className="privacy-options-grid" role="radiogroup" aria-label="Account Privacy Mode">
                <button
                  type="button"
                  role="radio"
                  aria-checked={!isPrivate}
                  className={`privacy-option-card ${!isPrivate ? 'selected' : ''}`}
                  onClick={() => handleSelectPrivacy(false)}
                  disabled={privacyLoading}
                >
                  <div className="privacy-option-top">
                    <div className="privacy-option-heading">
                      <PublicOutlinedIcon fontSize="small" />
                      <span>Public Account</span>
                    </div>
                    {!isPrivate && <span className="privacy-active-tag">Current</span>}
                  </div>
                  <p className="privacy-option-desc">
                    Anyone on Nexora can view your profile and public posts, and anyone can follow you without approval.
                  </p>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={isPrivate}
                  className={`privacy-option-card ${isPrivate ? 'selected' : ''}`}
                  onClick={() => handleSelectPrivacy(true)}
                  disabled={privacyLoading}
                >
                  <div className="privacy-option-top">
                    <div className="privacy-option-heading">
                      <LockOutlinedIcon fontSize="small" />
                      <span>Private Account</span>
                    </div>
                    {isPrivate && <span className="privacy-active-tag">Current</span>}
                  </div>
                  <p className="privacy-option-desc">
                    New followers will require approval. Only approved followers can view your protected posts and stories.
                  </p>
                </button>
              </div>

              <div className="privacy-mode-callout">
                {isPrivate ? (
                  <span>
                    <strong>Switching to Public:</strong> Anyone can follow you without approval and view your posts.
                  </span>
                ) : (
                  <span>
                    <strong>Switching to Private:</strong> New followers will require your approval before seeing your posts and stories.
                  </span>
                )}
              </div>

              {privacyFeedback.text && (
                <div className={`settings-alert ${privacyFeedback.type}`}>
                  {privacyFeedback.type === 'success' ? (
                    <CheckCircleOutlineIcon fontSize="small" />
                  ) : (
                    <ErrorOutlineIcon fontSize="small" />
                  )}
                  <span>{privacyFeedback.text}</span>
                </div>
              )}

              {/* Pending Follow Requests Queue */}
              {followRequests.length > 0 && (
                <div className="follow-requests-panel">
                  <div className="fr-header">
                    <PersonAddOutlinedIcon fontSize="small" />
                    <span>Pending Follow Requests ({followRequests.length})</span>
                  </div>
                  <div className="fr-list">
                    {followRequests.map((reqUser) => (
                      <div key={reqUser._id} className="fr-item">
                        <Link to={`/profile/${reqUser._id}`} className="fr-user">
                          <img
                            src={
                              reqUser.profilePicture
                                ? serverPublic + reqUser.profilePicture
                                : serverPublic + 'defaultProfile.png'
                            }
                            alt={reqUser.firstname}
                            className="fr-avatar"
                            onError={(e) => {
                              e.target.onerror = null;
                              e.target.src = serverPublic + 'defaultProfile.png';
                            }}
                          />
                          <div>
                            <div className="fr-name">
                              {reqUser.firstname} {reqUser.lastname}
                            </div>
                            {reqUser.username && (
                              <div className="fr-handle">@{reqUser.username}</div>
                            )}
                          </div>
                        </Link>
                        <div className="fr-actions">
                          <button
                            type="button"
                            className="nex-btn-primary fr-btn"
                            disabled={requestActionId === reqUser._id}
                            onClick={() => handleAcceptRequest(reqUser._id)}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            className="nex-btn-secondary fr-btn"
                            disabled={requestActionId === reqUser._id}
                            onClick={() => handleRejectRequest(reqUser._id)}
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* 2. Change Password */}
            <section className="nex-card settings-card" aria-labelledby="password-heading">
              <div className="settings-card-header">
                <div className="settings-icon-badge cyan">
                  <KeyOutlinedIcon />
                </div>
                <div>
                  <h2 id="password-heading" className="settings-card-title">
                    Change Password
                  </h2>
                  <p className="settings-card-desc">
                    Update your password regularly. Changing your password invalidates all other active sessions.
                  </p>
                </div>
              </div>

              <form className="settings-form" onSubmit={handlePasswordSubmit}>
                <div className="settings-field">
                  <label className="settings-label" htmlFor="current-password">
                    Current Password
                  </label>
                  <div className="settings-input-wrap">
                    <input
                      id="current-password"
                      type={showPwd.current ? 'text' : 'password'}
                      className="nex-input with-eye"
                      placeholder="Enter your current password"
                      value={currentPassword}
                      onChange={(e) => {
                        setCurrentPassword(e.target.value);
                        if (pwdFeedback.text) setPwdFeedback({ type: '', text: '' });
                      }}
                      required
                    />
                    <button
                      type="button"
                      className="settings-eye-btn"
                      onClick={() => setShowPwd((p) => ({ ...p, current: !p.current }))}
                      aria-label={showPwd.current ? 'Hide current password' : 'Show current password'}
                    >
                      {showPwd.current ? <VisibilityOffOutlinedIcon fontSize="small" /> : <VisibilityOutlinedIcon fontSize="small" />}
                    </button>
                  </div>
                </div>

                <div className="settings-grid-2">
                  <div className="settings-field">
                    <label className="settings-label" htmlFor="new-password">
                      New Password
                    </label>
                    <div className="settings-input-wrap">
                      <input
                        id="new-password"
                        type={showPwd.next ? 'text' : 'password'}
                        className="nex-input with-eye"
                        placeholder="Create a strong password"
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          if (pwdFeedback.text) setPwdFeedback({ type: '', text: '' });
                        }}
                        required
                      />
                      <button
                        type="button"
                        className="settings-eye-btn"
                        onClick={() => setShowPwd((p) => ({ ...p, next: !p.next }))}
                        aria-label={showPwd.next ? 'Hide new password' : 'Show new password'}
                      >
                        {showPwd.next ? <VisibilityOffOutlinedIcon fontSize="small" /> : <VisibilityOutlinedIcon fontSize="small" />}
                      </button>
                    </div>
                  </div>

                  <div className="settings-field">
                    <label className="settings-label" htmlFor="confirm-new-password">
                      Confirm New Password
                    </label>
                    <div className="settings-input-wrap">
                      <input
                        id="confirm-new-password"
                        type={showPwd.confirm ? 'text' : 'password'}
                        className="nex-input with-eye"
                        placeholder="Re-enter new password"
                        value={confirmNewPassword}
                        onChange={(e) => {
                          setConfirmNewPassword(e.target.value);
                          if (pwdFeedback.text) setPwdFeedback({ type: '', text: '' });
                        }}
                        required
                      />
                      <button
                        type="button"
                        className="settings-eye-btn"
                        onClick={() => setShowPwd((p) => ({ ...p, confirm: !p.confirm }))}
                        aria-label={showPwd.confirm ? 'Hide confirmation password' : 'Show confirmation password'}
                      >
                        {showPwd.confirm ? <VisibilityOffOutlinedIcon fontSize="small" /> : <VisibilityOutlinedIcon fontSize="small" />}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Live Password Validation Checklist */}
                <div className="settings-pwd-checklist">
                  <span className={`pwd-check-item ${passwordValidation.checks.minLength ? 'met' : ''}`}>
                    {passwordValidation.checks.minLength
                      ? <CheckCircleOutlineIcon style={{ fontSize: 15 }} />
                      : <RadioButtonUncheckedIcon style={{ fontSize: 15 }} />}
                    Minimum 8 characters
                  </span>
                  <span className={`pwd-check-item ${passwordValidation.checks.hasNumber ? 'met' : ''}`}>
                    {passwordValidation.checks.hasNumber
                      ? <CheckCircleOutlineIcon style={{ fontSize: 15 }} />
                      : <RadioButtonUncheckedIcon style={{ fontSize: 15 }} />}
                    At least 1 number
                  </span>
                  <span className={`pwd-check-item ${passwordValidation.checks.hasSpecial ? 'met' : ''}`}>
                    {passwordValidation.checks.hasSpecial
                      ? <CheckCircleOutlineIcon style={{ fontSize: 15 }} />
                      : <RadioButtonUncheckedIcon style={{ fontSize: 15 }} />}
                    At least 1 special character
                  </span>
                  <span className={`pwd-check-item ${passwordsMatch ? 'met' : ''}`}>
                    {passwordsMatch
                      ? <CheckCircleOutlineIcon style={{ fontSize: 15 }} />
                      : <RadioButtonUncheckedIcon style={{ fontSize: 15 }} />}
                    Passwords match
                  </span>
                </div>

                {pwdFeedback.text && (
                  <div className={`settings-alert ${pwdFeedback.type}`}>
                    {pwdFeedback.type === 'success' ? (
                      <CheckCircleOutlineIcon fontSize="small" />
                    ) : (
                      <ErrorOutlineIcon fontSize="small" />
                    )}
                    <span>{pwdFeedback.text}</span>
                  </div>
                )}

                <div className="settings-actions-end">
                  <button
                    type="submit"
                    className="nex-btn-primary"
                    disabled={pwdLoading || !currentPassword || !passwordValidation.valid || !passwordsMatch}
                  >
                    {pwdLoading ? 'Updating Password...' : 'Update Password'}
                  </button>
                </div>
              </form>
            </section>

            {/* 3. Forgot Password Access */}
            <section className="nex-card settings-card" aria-labelledby="recovery-heading">
              <div className="settings-recovery-row">
                <div className="settings-card-header" style={{ marginBottom: 0 }}>
                  <div className="settings-icon-badge violet">
                    <HelpOutlineIcon />
                  </div>
                  <div>
                    <h2 id="recovery-heading" className="settings-card-title">
                      Forgot Password & Account Recovery
                    </h2>
                    <p className="settings-card-desc">
                      Forgot your current password or locked out on another device? Use secure token-based recovery.
                    </p>
                  </div>
                </div>
                <Link to="/forgot-password" className="nex-btn-secondary settings-recovery-btn">
                  Reset via Email
                </Link>
              </div>
            </section>

            {/* 4. Deactivate Account */}
            <section className="nex-card settings-card danger-card" aria-labelledby="deactivate-heading">
              <div className="settings-card-header">
                <div className="settings-icon-badge danger">
                  <WarningAmberOutlinedIcon />
                </div>
                <div>
                  <h2 id="deactivate-heading" className="settings-card-title">
                    Deactivate Account
                  </h2>
                  <p className="settings-card-desc">
                    Temporarily close your Nexora presence. Your profile and posts will be hidden across the
                    platform and you will be prevented from logging in, without permanently deleting your data.
                  </p>
                </div>
              </div>

              {!showDeactivateConfirm ? (
                <div className="settings-actions-end">
                  <button
                    type="button"
                    className="nex-btn-danger-outline"
                    onClick={() => {
                      setShowDeactivateConfirm(true);
                      setDeactivateError('');
                      setDeactivatePassword('');
                    }}
                  >
                    Deactivate Account
                  </button>
                </div>
              ) : (
                <form className="deactivate-confirm-box" onSubmit={handleDeactivateSubmit}>
                  <p className="deactivate-confirm-warning">
                    Are you sure you want to deactivate <strong>@{user?.username || user?.firstname}</strong>?
                    Enter your current password to confirm. You will be signed out immediately.
                  </p>

                  <div className="settings-field">
                    <label className="settings-label" htmlFor="deactivate-password">
                      Confirm Password
                    </label>
                    <div className="settings-input-wrap">
                      <input
                        id="deactivate-password"
                        type={showDeactivatePwd ? 'text' : 'password'}
                        className="nex-input with-eye"
                        placeholder="Enter your password"
                        value={deactivatePassword}
                        onChange={(e) => {
                          setDeactivatePassword(e.target.value);
                          if (deactivateError) setDeactivateError('');
                        }}
                        required
                      />
                      <button
                        type="button"
                        className="settings-eye-btn"
                        onClick={() => setShowDeactivatePwd((p) => !p)}
                        aria-label={showDeactivatePwd ? 'Hide password' : 'Show password'}
                      >
                        {showDeactivatePwd ? <VisibilityOffOutlinedIcon fontSize="small" /> : <VisibilityOutlinedIcon fontSize="small" />}
                      </button>
                    </div>
                  </div>

                  {deactivateError && (
                    <div className="settings-alert error">
                      <ErrorOutlineIcon fontSize="small" />
                      <span>{deactivateError}</span>
                    </div>
                  )}

                  <div className="deactivate-actions">
                    <button
                      type="button"
                      className="nex-btn-secondary"
                      disabled={deactivateLoading}
                      onClick={() => {
                        setShowDeactivateConfirm(false);
                        setDeactivatePassword('');
                        setDeactivateError('');
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="nex-btn-danger"
                      disabled={deactivateLoading || !deactivatePassword}
                    >
                      {deactivateLoading ? 'Deactivating...' : 'Confirm Deactivation'}
                    </button>
                  </div>
                </form>
              )}
            </section>
          </div>
        </div>
      </main>

      <BottomNav
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={() => setSearchModalOpen(true)}
        onOpenExplore={() => setExploreModalOpen(true)}
      />

      <CreatePostModal isOpen={createModalOpen} onClose={() => setCreateModalOpen(false)} />
      <SearchModal isOpen={searchModalOpen} onClose={() => setSearchModalOpen(false)} />
      <ExploreModal isOpen={exploreModalOpen} onClose={() => setExploreModalOpen(false)} />
    </div>
  );
};

export default Settings;
