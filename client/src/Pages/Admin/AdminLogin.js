import React, { useState } from 'react';
import './AdminLogin.css';
import { Link, useNavigate } from 'react-router-dom';
import { adminLogin, saveAdminSession, getAdminSession } from '../../api/AdminRequest';
import NexoraLogo from '../../Components/Brand/NexoraLogo';
import AdminPanelSettingsOutlinedIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';

const AdminLogin = () => {
  const navigate = useNavigate();
  const existingSession = getAdminSession();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  if (existingSession?.token && existingSession?.admin?.isAdmin) {
    navigate('/admin', { replace: true });
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setErrorMessage('Please enter both admin email and password.');
      return;
    }

    setLoading(true);
    setErrorMessage('');
    try {
      const { data } = await adminLogin(cleanEmail, password);
      if (data?.token && data?.admin?.isAdmin) {
        saveAdminSession({ admin: data.admin, token: data.token });
        navigate('/admin', { replace: true });
      } else {
        setErrorMessage('Invalid admin authentication response.');
      }
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        (err?.code === 'ECONNABORTED'
          ? 'Request timed out while contacting server. Please try again.'
          : 'Unable to sign in. Please verify your admin credentials.');
      setErrorMessage(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="nex-admin-login-page">
      <div className="nex-admin-login-card">
        <div className="nex-admin-login-header">
          <NexoraLogo variant="auth" />
          <div className="nex-admin-login-badge">
            <AdminPanelSettingsOutlinedIcon fontSize="small" />
            <span>Administrator Portal</span>
          </div>
          <h1>Admin Sign In</h1>
          <p>Sign in with your configured Nexora administrator credentials.</p>
        </div>

        <form className="nex-admin-login-form" onSubmit={handleSubmit}>
          <div className="nex-admin-field">
            <label htmlFor="admin-email">Admin Email ID</label>
            <input
              id="admin-email"
              type="email"
              placeholder="admin@nexora.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (errorMessage) setErrorMessage('');
              }}
              autoComplete="email"
              required
            />
          </div>

          <div className="nex-admin-field">
            <label htmlFor="admin-password">Password</label>
            <div className="nex-admin-pwd-wrap">
              <input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                placeholder="Enter admin password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="nex-admin-pwd-toggle"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? (
                  <VisibilityOffOutlinedIcon fontSize="small" />
                ) : (
                  <VisibilityOutlinedIcon fontSize="small" />
                )}
              </button>
            </div>
          </div>

          {errorMessage && (
            <div className="nex-admin-login-error" role="alert">
              <ErrorOutlineIcon fontSize="small" />
              <span>{errorMessage}</span>
            </div>
          )}

          <button
            type="submit"
            className="nex-admin-login-submit"
            disabled={loading || !email.trim() || !password}
          >
            {loading ? 'Signing in...' : 'Sign In to Admin Dashboard'}
          </button>
        </form>

        <div className="nex-admin-login-footer">
          <Link to="/auth" className="nex-admin-back-link">
            ← Back to User Login
          </Link>
        </div>
      </div>
    </div>
  );
};

export default AdminLogin;
