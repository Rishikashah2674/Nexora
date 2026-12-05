import React, { useState, useEffect } from 'react';
import './Auth.css';
import { Link } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { logIn, signUp, clearAuthError } from '../../actions/AuthAction.js';
import { checkUsername } from '../../api/UserRequest.js';
import { checkServerHealth } from '../../api/AuthRequest.js';
import { validateEmail, validatePassword } from '../../utils/validation.js';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import SecurityOutlinedIcon from '@mui/icons-material/SecurityOutlined';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import NexoraLogo from '../../Components/Brand/NexoraLogo';

const RESERVED_USERNAMES = new Set([
  'admin', 'administrator', 'nexora', 'root', 'settings',
  'api', 'auth', 'null', 'undefined', 'support', 'help',
  'moderator', 'system', 'dashboard', 'explore', 'search',
  'profile', 'user', 'users', 'post', 'posts'
]);

const Auth = () => {
  const [isSignUp, setIsSignUp] = useState(false);
  const dispatch = useDispatch();
  const { loading, error, errorMessage } = useSelector((state) => state.authReducer);

  const [data, setData] = useState({
    firstname: '',
    lastname: '',
    username: '',
    email: '',
    password: '',
    confirmpass: ''
  });

  const [confirmPass, setConfirmPass] = useState(true);
  const [validationError, setValidationError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [usernameStatus, setUsernameStatus] = useState('idle'); // 'idle' | 'checking' | 'available' | 'taken' | 'invalid' | 'reserved' | 'unavailable'
  const [usernameFeedback, setUsernameFeedback] = useState('');
  const [usernameRetryNonce, setUsernameRetryNonce] = useState(0);

  // Pre-warm backend server (handles Render free-tier sleep) when auth page loads
  useEffect(() => {
    try {
      Promise.resolve(checkServerHealth()).catch(() => null);
    } catch (_err) {
      // ignore in non-browser/mocked tests
    }
  }, []);

  // Real-time debounced username availability validation (Module 1.1)
  useEffect(() => {
    if (!isSignUp || !data.username) {
      setUsernameStatus('idle');
      setUsernameFeedback('');
      return;
    }

    const trimmed = data.username.trim().toLowerCase();

    if (trimmed.length < 3) {
      setUsernameStatus('invalid');
      setUsernameFeedback('Username must be at least 3 characters');
      return;
    }
    if (trimmed.length > 20) {
      setUsernameStatus('invalid');
      setUsernameFeedback('Username cannot exceed 20 characters');
      return;
    }
    if (!/^[a-zA-Z0-9_]+$/.test(trimmed)) {
      setUsernameStatus('invalid');
      setUsernameFeedback('Only letters, numbers, and underscores allowed');
      return;
    }
    if (RESERVED_USERNAMES.has(trimmed)) {
      setUsernameStatus('reserved');
      setUsernameFeedback(`The username '${trimmed}' is reserved by Nexora`);
      return;
    }

    setUsernameStatus('checking');
    setUsernameFeedback('Checking availability...');

    let active = true;
    let retryTimer = null;

    const verifyUsername = async (attempt = 1) => {
      try {
        const { data: res } = await checkUsername(trimmed);
        if (!active) return;
        if (res.available) {
          setUsernameStatus('available');
          setUsernameFeedback(`@${trimmed} is available!`);
        } else {
          setUsernameStatus(res.reason === 'reserved' ? 'reserved' : res.reason === 'invalid_format' ? 'invalid' : 'taken');
          setUsernameFeedback(res.message || 'Username is not available');
        }
      } catch (err) {
        if (!active) return;
        const status = err?.response?.status;
        const isTransient = !err?.response || err?.code === 'ECONNABORTED' || status >= 500;
        if (isTransient && attempt < 3) {
          setUsernameStatus('checking');
          setUsernameFeedback(
            attempt === 1
              ? 'Server is waking up... retrying username check'
              : 'Still connecting to server... final retry in progress'
          );
          retryTimer = setTimeout(() => {
            if (active) verifyUsername(attempt + 1);
          }, attempt === 1 ? 1500 : 3000);
          return;
        }
        setUsernameStatus('unavailable');
        const detail = err?.response?.data?.message;
        if (status === 503 && detail) {
          setUsernameFeedback(detail);
        } else if (err?.code === 'ECONNABORTED') {
          setUsernameFeedback('Username check timed out while backend was starting. Click Retry check.');
        } else {
          setUsernameFeedback(
            detail ||
              'Unable to reach server to verify username availability. Please check your connection and retry.'
          );
        }
      }
    };

    const timer = setTimeout(() => verifyUsername(1), 350);

    return () => {
      active = false;
      clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [data.username, isSignUp, usernameRetryNonce]);

  const emailValidation = isSignUp && data.email ? validateEmail(data.email) : { valid: true };
  const passwordValidation = isSignUp
    ? validatePassword(data.password)
    : { valid: true, checks: { minLength: true, hasNumber: true, hasSpecial: true } };

  const handleChange = (e) => {
    setData({ ...data, [e.target.name]: e.target.value });
    if (!confirmPass) setConfirmPass(true);
    if (validationError) setValidationError('');
    if (error) dispatch(clearAuthError());
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (loading) return;
    setValidationError('');

    if (isSignUp) {
      if (!data.firstname.trim() || !data.lastname.trim()) {
        setValidationError('First name and last name are required.');
        return;
      }

      const emailCheck = validateEmail(data.email);
      if (!emailCheck.valid) {
        setValidationError(emailCheck.message);
        return;
      }

      const passCheck = validatePassword(data.password);
      if (!passCheck.valid) {
        setValidationError(passCheck.message);
        return;
      }

      if (data.password !== data.confirmpass) {
        setConfirmPass(false);
        return;
      }
      if (usernameStatus !== 'available') {
        setValidationError('Please wait until your username availability is verified.');
        return;
      }
      dispatch(signUp(data));
    } else {
      if (!data.email.trim() || !data.password) {
        setValidationError('Please enter your email or username and password.');
        return;
      }
      dispatch(logIn(data));
    }
  };

  const toggleMode = () => {
    setIsSignUp((prev) => !prev);
    setConfirmPass(true);
    setValidationError('');
    setUsernameStatus('idle');
    setUsernameFeedback('');
    dispatch(clearAuthError());
    setData({
      firstname: '',
      lastname: '',
      username: '',
      email: '',
      password: '',
      confirmpass: ''
    });
  };

  const isFormValid = isSignUp
    ? Boolean(
        data.email.trim() &&
        emailValidation.valid &&
        data.password &&
        passwordValidation.valid &&
        data.firstname.trim() &&
        data.lastname.trim() &&
        data.confirmpass &&
        data.username.trim() &&
        usernameStatus === 'available'
      )
    : Boolean(data.email.trim() && data.password);

  return (
    <div className="nex-auth-container">
      <div className="nex-auth-wrapper">
        {/* Left Side: Distinctive Nexora Brand Showcase (Desktop/Tablet) */}
        <div className="nex-auth-showcase">
          <div className="showcase-badge">
            <span className="badge-dot"></span>
            <span>Nexora Platform</span>
          </div>

          <h1 className="showcase-headline">
            Connect without algorithmic distraction.
          </h1>

          <p className="showcase-description">
            Experience a clean, modern social network built for authentic connection,
            creative expression, and personal digital wellbeing.
          </p>

          <div className="showcase-features">
            <div className="feature-item">
              <div className="feature-icon-wrap primary">
                <GroupsOutlinedIcon />
              </div>
              <div className="feature-text">
                <h4>Authentic Community</h4>
                <p>Stay close with friends, share genuine moments, and build meaningful relationships.</p>
              </div>
            </div>

            <div className="feature-item">
              <div className="feature-icon-wrap cyan">
                <AutoAwesomeOutlinedIcon />
              </div>
              <div className="feature-text">
                <h4>Smart Discovery</h4>
                <p>Discover creative posts and trending conversations across an uncluttered timeline.</p>
              </div>
            </div>

            <div className="feature-item">
              <div className="feature-icon-wrap violet">
                <SecurityOutlinedIcon />
              </div>
              <div className="feature-text">
                <h4>Privacy & Ownership</h4>
                <p>Your data and content remain in your control with verified ownership and security.</p>
              </div>
            </div>
          </div>

          <div className="showcase-stats-pill">
            <span className="stats-dot"></span>
            <span>Real Connections • Verified Interactions • Modern Simplicity</span>
          </div>
        </div>

        {/* Right Side: Auth Form Cards */}
        <div className="nex-auth-card-column">
          <div className="nex-auth-card">
            <div className="nex-auth-header">
              <div className="nex-logo-wrap">
                <NexoraLogo variant="auth" />
              </div>
              <h2 className="nex-auth-title">
                {isSignUp ? "Create your account" : "Welcome back"}
              </h2>
              <p className="nex-auth-subtitle">
                {isSignUp
                  ? "Choose your unique handle and join Nexora today."
                  : "Sign in with your email or username to access your feed."}
              </p>
            </div>

            <form className="nex-auth-form" onSubmit={handleSubmit}>
              {isSignUp && (
                <>
                  <div className="nex-form-row">
                    <div className="nex-input-group">
                      <label className="nex-form-label">First Name</label>
                      <input
                        type="text"
                        name="firstname"
                        placeholder="e.g. Alex"
                        className="nex-auth-input"
                        value={data.firstname}
                        onChange={handleChange}
                        required
                      />
                    </div>
                    <div className="nex-input-group">
                      <label className="nex-form-label">Last Name</label>
                      <input
                        type="text"
                        name="lastname"
                        placeholder="e.g. Morgan"
                        className="nex-auth-input"
                        value={data.lastname}
                        onChange={handleChange}
                        required
                      />
                    </div>
                  </div>

                  {/* Unique Username Input with Live Validation (Module 1.1) */}
                  <div className="nex-input-group">
                    <div className="label-with-status">
                      <label className="nex-form-label">Username</label>
                      {usernameStatus !== 'idle' && (
                        <span className={`username-status-badge ${usernameStatus}`}>
                          {usernameStatus === 'checking' && 'Checking...'}
                          {usernameStatus === 'available' && '✓ Available'}
                          {usernameStatus === 'unavailable' && '⚠ Server Unavailable'}
                          {usernameStatus === 'taken' && '✕ Taken'}
                          {usernameStatus === 'invalid' && '✕ Invalid'}
                          {usernameStatus === 'reserved' && '✕ Reserved'}
                        </span>
                      )}
                    </div>
                    <div className="username-input-wrap">
                      <span className="username-at-prefix">@</span>
                      <input
                        type="text"
                        name="username"
                        placeholder="unique_handle"
                        className={`nex-auth-input with-prefix ${usernameStatus}`}
                        value={data.username}
                        onChange={(e) => {
                          setData({
                            ...data,
                            username: e.target.value.toLowerCase().trim().replace(/^@+/, '')
                          });
                          if (validationError) setValidationError('');
                          if (error) dispatch(clearAuthError());
                        }}
                        autoComplete="username"
                        required
                      />
                    </div>
                    {usernameFeedback && (
                      <div className="username-feedback-row">
                        <span className={`username-feedback-text ${usernameStatus}`}>
                          {usernameFeedback}
                        </span>
                        {usernameStatus === 'unavailable' && (
                          <button
                            type="button"
                            className="username-retry-btn"
                            onClick={() => setUsernameRetryNonce((n) => n + 1)}
                          >
                            Retry check
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}

              <div className="nex-input-group">
                <label className="nex-form-label">
                  {isSignUp ? "Email Address" : "Email or Username"}
                </label>
                <input
                  type={isSignUp ? "email" : "text"}
                  name="email"
                  placeholder={isSignUp ? "name@example.com" : "Email or @username"}
                  className={`nex-auth-input ${isSignUp && data.email && !emailValidation.valid ? 'invalid' : ''}`}
                  value={data.email}
                  onChange={handleChange}
                  required
                />
                {isSignUp && data.email && !emailValidation.valid && (
                  <span className="username-feedback-text invalid">
                    {emailValidation.message}
                  </span>
                )}
              </div>

              <div className="nex-input-group">
                <div className="label-with-status">
                  <label className="nex-form-label">Password</label>
                  {!isSignUp && (
                    <Link to="/forgot-password" className="nex-forgot-link">
                      Forgot password?
                    </Link>
                  )}
                </div>
                <div className="password-input-wrap">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="password"
                    placeholder="Enter your password"
                    className="nex-auth-input with-toggle"
                    value={data.password}
                    onChange={handleChange}
                    required
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? (
                      <VisibilityOffOutlinedIcon style={{ fontSize: 19 }} />
                    ) : (
                      <VisibilityOutlinedIcon style={{ fontSize: 19 }} />
                    )}
                  </button>
                </div>

                {/* Live Password Complexity Checklist during Sign Up */}
                {isSignUp && data.password && (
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
                )}
              </div>

              {isSignUp && (
                <div className="nex-input-group">
                  <label className="nex-form-label">Confirm Password</label>
                  <input
                    type="password"
                    name="confirmpass"
                    placeholder="Re-enter your password"
                    className="nex-auth-input"
                    value={data.confirmpass}
                    onChange={handleChange}
                    required
                  />
                </div>
              )}

              {/* Error Feedbacks */}
              {!confirmPass && (
                <div className="nex-error-banner">
                  <span>Passwords do not match. Please verify and try again.</span>
                </div>
              )}

              {validationError && (
                <div className="nex-error-banner">
                  <span>{validationError}</span>
                </div>
              )}

              {error && (
                <div className="nex-error-banner">
                  <span>{errorMessage || 'Invalid credentials or account unavailable. Please try again.'}</span>
                </div>
              )}

              {/* Submit Button */}
              <button
                type="submit"
                className="nex-auth-submit-btn"
                disabled={loading || !isFormValid}
              >
                {loading ? (
                  <span className="btn-loading-state">
                    <span className="spinner-dot"></span> Authenticating...
                  </span>
                ) : isSignUp ? (
                  'Create Account'
                ) : (
                  'Sign In'
                )}
              </button>
            </form>

            <div className="nex-auth-divider">
              <span className="divider-line"></span>
              <span className="divider-text">OR</span>
              <span className="divider-line"></span>
            </div>

            <div className="nex-auth-switch-prompt">
              <span>{isSignUp ? "Already have a Nexora account?" : "New to Nexora?"}</span>
              <button type="button" className="nex-auth-switch-btn" onClick={toggleMode}>
                {isSignUp ? "Sign In" : "Create an Account"}
              </button>
            </div>
            <div className="nex-auth-switch-prompt" style={{ marginTop: '10px' }}>
              <Link to="/admin/login" className="nex-forgot-link">
                Admin Login →
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Footer */}
      <footer className="nex-auth-footer">
        <div className="footer-links-wrap">
          <a href="#about" onClick={(e) => e.preventDefault()}>About</a>
          <span className="footer-dot">•</span>
          <a href="#guidelines" onClick={(e) => e.preventDefault()}>Guidelines</a>
          <span className="footer-dot">•</span>
          <a href="#privacy" onClick={(e) => e.preventDefault()}>Privacy</a>
          <span className="footer-dot">•</span>
          <a href="#terms" onClick={(e) => e.preventDefault()}>Terms</a>
          <span className="footer-dot">•</span>
          <a href="#help" onClick={(e) => e.preventDefault()}>Help</a>
        </div>
        <p className="footer-copyright">
          © 2026 NEXORA SOCIAL PLATFORM • ALL RIGHTS RESERVED
        </p>
      </footer>
    </div>
  );
};

export default Auth;
