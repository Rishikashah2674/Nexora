import React from 'react';
import './Sidebar.css';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { logOut } from '../../actions/AuthAction';

// MUI Icons
import HomeIcon from '@mui/icons-material/Home';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import SearchIcon from '@mui/icons-material/Search';
import ExploreOutlinedIcon from '@mui/icons-material/ExploreOutlined';
import AddBoxOutlinedIcon from '@mui/icons-material/AddBoxOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import SettingsIcon from '@mui/icons-material/Settings';
import AdminPanelSettingsOutlinedIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettings';
import LogoutOutlinedIcon from '@mui/icons-material/LogoutOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import MailIcon from '@mui/icons-material/Mail';
import NotificationBell from '../Notifications/NotificationBell';
import NexoraLogo from '../Brand/NexoraLogo';
import { getPublicImagesBase } from '../../utils/mediaUtils';

const Sidebar = ({ onOpenCreate, onOpenSearch, onOpenExplore }) => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useSelector((state) => state.authReducer.authData || {});
  const serverPublic = getPublicImagesBase();

  const isHome = location.pathname === '/home' || location.pathname === '/';
  const isMessages = location.pathname.startsWith('/messages');
  const isProfile = user && location.pathname === `/profile/${user._id}`;
  const isSettings = location.pathname === '/settings';
  const isAdmin = location.pathname === '/admin';

  const handleLogout = () => {
    dispatch(logOut());
    navigate('/auth');
  };

  const profileImg = user?.profilePicture
    ? serverPublic + user.profilePicture
    : serverPublic + "defaultProfile.png";

  return (
    <aside className="ig-sidebar">
      <div className="sidebar-top">
        <NavLink to="/home" className="sidebar-logo" aria-label="Nexora Home">
          <NexoraLogo variant="sidebar" className="logo-desktop" />
          <NexoraLogo variant="sidebar-mini" className="logo-mini" />
        </NavLink>

        <nav className="sidebar-nav">
          <NavLink
            to="/home"
            className={({ isActive }) =>
              `nav-item ${isActive ? 'active' : ''}`
            }
          >
            <span className="nav-icon">
              {isHome ? <HomeIcon fontSize="large" /> : <HomeOutlinedIcon fontSize="large" />}
            </span>
            <span className="nav-label">Home</span>
          </NavLink>

          <button type="button" className="nav-item" onClick={onOpenSearch}>
            <span className="nav-icon">
              <SearchIcon fontSize="large" />
            </span>
            <span className="nav-label">Search</span>
          </button>

          <button type="button" className="nav-item" onClick={onOpenExplore}>
            <span className="nav-icon">
              <ExploreOutlinedIcon fontSize="large" />
            </span>
            <span className="nav-label">Explore</span>
          </button>

          <button
            type="button"
            className="nav-item create-nav-btn"
            onClick={onOpenCreate}
          >
            <span className="nav-icon">
              <AddBoxOutlinedIcon fontSize="large" />
            </span>
            <span className="nav-label">Create</span>
          </button>

          {user && (
            <NavLink
              to="/messages"
              className={`nav-item ${isMessages ? 'active' : ''}`}
            >
              <span className="nav-icon">
                {isMessages ? <MailIcon fontSize="large" /> : <MailOutlineIcon fontSize="large" />}
              </span>
              <span className="nav-label">Messages</span>
            </NavLink>
          )}

          {user && <NotificationBell variant="sidebar" />}

          {user && (
            <>
              <NavLink
                to={`/profile/${user._id}`}
                className={`nav-item ${isProfile ? 'active' : ''}`}
              >
                <span className="nav-icon avatar-icon-wrap">
                  <img
                    src={profileImg}
                    alt={user.firstname}
                    className={`sidebar-avatar ${isProfile ? 'avatar-active' : ''}`}
                    onError={(e) => {
                      e.target.onerror = null;
                      e.target.src = serverPublic + "defaultProfile.png";
                    }}
                  />
                </span>
                <span className="nav-label">Profile</span>
              </NavLink>

              <NavLink
                to="/settings"
                className={`nav-item ${isSettings ? 'active' : ''}`}
              >
                <span className="nav-icon">
                  {isSettings ? <SettingsIcon fontSize="large" /> : <SettingsOutlinedIcon fontSize="large" />}
                </span>
                <span className="nav-label">Settings</span>
              </NavLink>

              {user.isAdmin === true && (
                <NavLink
                  to="/admin"
                  className={`nav-item ${isAdmin ? 'active' : ''}`}
                >
                  <span className="nav-icon">
                    {isAdmin ? (
                      <AdminPanelSettingsIcon fontSize="large" />
                    ) : (
                      <AdminPanelSettingsOutlinedIcon fontSize="large" />
                    )}
                  </span>
                  <span className="nav-label">Admin</span>
                </NavLink>
              )}
            </>
          )}
        </nav>
      </div>

      <div className="sidebar-bottom">
        <button type="button" className="nav-item logout-btn" onClick={handleLogout} title="Log Out">
          <span className="nav-icon">
            <LogoutOutlinedIcon fontSize="large" />
          </span>
          <span className="nav-label">Log Out</span>
        </button>
      </div>
    </aside>
  );
};

export default Sidebar;
