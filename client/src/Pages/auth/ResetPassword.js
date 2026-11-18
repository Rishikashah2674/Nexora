import React, { useState } from 'react';
import './Auth.css';
import { Link, useParams } from 'react-router-dom';
import { resetPassword } from '../../api/AuthRequest';
import { validatePassword } from '../../utils/validation';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import NexoraLogo from '../../Components/Brand/NexoraLogo';

const ResetPassword = () => {
  const { token } = useParams();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const passwordValidation = validatePassword(password);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!token) {
      setErrorMsg('Reset token is missing from the link.');
      return;
    }

    const check = validatePassword(password);
    if (!check.valid) {
      setErrorMsg(check.message);
      return;
    }

    if (password !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const { data } = await resetPassword(token, password);
      setSuccessMsg(data.message || 'Password reset successfully!');
    } catch (error) {
      const serverMsg =
        error.response?.data?.message ||
        'This password reset link is invalid, expired, or has already been used.';
      setErrorMsg(serverMsg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="nex-auth-container">
      <div className="nex-recovery-wrapper">
        <div className="nex-auth-card nex-recovery-card">
          <Link to="/auth" className="nex-back-link">
            <ArrowBackIcon fontSize="small" />
            <span>Back to Sign In</span>
          </Link>

          <div className="nex-auth-header" style={{ marginTop: 14 }}>
            <div className="nex-logo-wrap">
              <NexoraLogo variant="auth" />
            </div>
            <h2 className="nex-auth-title">Create new password</h2>
            <p className="nex-auth-subtitle">
              Choose a strong new password for your Nexora account. All previous active sessions will be signed out.
            </p>
          </div>

          {successMsg ? (
            <div className="nex-recovery-result">
              <div className="nex-success-banner">
                <CheckCircleOutlineIcon style={{ fontSize: 20, flexShrink: 0 }} />
                <span>{successMsg}</span>
              </div>
              <Link to="/auth" className="nex-auth-submit-btn" style={{ marginTop: 12 }}>
                Sign In with New Password
              </Link>
            </div>
          ) : (
            <form className="nex-auth-form" onSubmit={handleSubmit}>
              <div className="nex-input-group">
                <label className="nex-form-label">New Password</label>
                <div className="password-input-wrap">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Enter new password"
                    className="nex-auth-input with-toggle"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    required
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? (
                      <VisibilityOffOutlinedIcon style={{ fontSize: 19 }} />
                    ) : (
                      <VisibilityOutlinedIcon style={{ fontSize: 19 }} />
                    )}
                  </button>
                </div>

                <div className="nex-password-rules">
                  <span className={`pwd-rule ${passwordValidation.checks.minLength ? 'met' : ''}`}>
                    {passwordValidation.checks.minLength
                      ? <CheckCircleOutlineIcon style={{ fontSize: 13 }} />
                      : <RadioButtonUncheckedIcon style={{ fontSize: 13 }} />}
                    8+ characters
                  </span>
                  <span className={`pwd-rule ${passwordValidation.checks.hasNumber ? 'met' : ''}`}>
                    {passwordValidation.checks.hasNumber
                      ? <CheckCircleOutlineIcon style={{ fontSize: 13 }} />
                      : <RadioButtonUncheckedIcon style={{ fontSize: 13 }} />}
                    1 number
                  </span>
                  <span className={`pwd-rule ${passwordValidation.checks.hasSpecial ? 'met' : ''}`}>
                    {passwordValidation.checks.hasSpecial
                      ? <CheckCircleOutlineIcon style={{ fontSize: 13 }} />
                      : <RadioButtonUncheckedIcon style={{ fontSize: 13 }} />}
                    1 special char
                  </span>
                </div>
              </div>

              <div className="nex-input-group">
                <label className="nex-form-label">Confirm New Password</label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Re-enter new password"
                  className="nex-auth-input"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  required
                />
              </div>

              {errorMsg && (
                <div className="nex-error-banner">
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                className="nex-auth-submit-btn"
                disabled={loading || !passwordValidation.valid || password !== confirmPassword}
              >
                {loading ? 'Updating Password...' : 'Reset Password'}
              </button>

              <div className="nex-auth-switch-prompt" style={{ marginTop: 8 }}>
                <span>Link expired?</span>
                <Link to="/forgot-password" className="nex-auth-switch-btn">
                  Request a new link
                </Link>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export default ResetPassword;
