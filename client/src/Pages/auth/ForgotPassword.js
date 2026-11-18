import React, { useState } from 'react';
import './Auth.css';
import { Link } from 'react-router-dom';
import { forgotPassword } from '../../api/AuthRequest';
import { validateEmail } from '../../utils/validation';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import MarkEmailReadOutlinedIcon from '@mui/icons-material/MarkEmailReadOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import NexoraLogo from '../../Components/Brand/NexoraLogo';

const ForgotPassword = () => {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submittedState, setSubmittedState] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    const check = validateEmail(email);
    if (!check.valid) {
      setErrorMsg(check.message);
      return;
    }

    setLoading(true);
    try {
      const { data } = await forgotPassword(check.email);
      setSubmittedState({
        message: data.message,
        emailConfigured: data.emailConfigured
      });
    } catch (error) {
      const serverMsg = error.response?.data?.message || 'Unable to process reset request right now.';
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
            <h2 className="nex-auth-title">Reset your password</h2>
            <p className="nex-auth-subtitle">
              Enter your account email address and we will generate a time-limited, single-use reset link.
            </p>
          </div>

          {submittedState ? (
            <div className="nex-recovery-result">
              <div className="nex-success-banner">
                <MarkEmailReadOutlinedIcon style={{ fontSize: 20, flexShrink: 0 }} />
                <span>{submittedState.message}</span>
              </div>

              {!submittedState.emailConfigured && (
                <div className="nex-info-banner">
                  <InfoOutlinedIcon style={{ fontSize: 18, flexShrink: 0 }} />
                  <span>
                    Email delivery is not configured on this server (SMTP environment variables are unset).
                    Once SMTP is configured, reset links are delivered directly to your inbox.
                  </span>
                </div>
              )}

              <Link to="/auth" className="nex-auth-submit-btn" style={{ marginTop: 12 }}>
                Return to Sign In
              </Link>
            </div>
          ) : (
            <form className="nex-auth-form" onSubmit={handleSubmit}>
              <div className="nex-input-group">
                <label className="nex-form-label">Email Address</label>
                <input
                  type="email"
                  placeholder="name@example.com"
                  className="nex-auth-input"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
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
                disabled={loading || !email.trim()}
              >
                {loading ? 'Processing Request...' : 'Send Reset Instructions'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export default ForgotPassword;
