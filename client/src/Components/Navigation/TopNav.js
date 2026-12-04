import React from 'react';
import './TopNav.css';
import { NavLink } from 'react-router-dom';
import { useSelector } from 'react-redux';
import SearchIcon from '@mui/icons-material/Search';
import AddBoxOutlinedIcon from '@mui/icons-material/AddBoxOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import AdminPanelSettingsOutlinedIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import NotificationBell from '../Notifications/NotificationBell';
import NexoraLogo from '../Brand/NexoraLogo';

const TopNav = ({ onOpenCreate, onOpenSearch }) => {
  const { user } = useSelector((state) => state.authReducer.authData || {});

  return (
    <header className="mobile-top-nav">
      <NavLink to="/home" className="top-nav-logo" aria-label="Nexora Home">
        <NexoraLogo variant="topbar" />
      </NavLink>

      <div className="top-nav-actions">
        {user?.isAdmin === true && (
          <NavLink
            to="/admin"
            className="top-action-btn"
            aria-label="Admin Dashboard"
          >
            <AdminPanelSettingsOutlinedIcon />
          </NavLink>
        )}

        <button
          type="button"
          className="top-action-btn"
          onClick={onOpenSearch}
          aria-label="Search"
        >
          <SearchIcon />
        </button>

        <button
          type="button"
          className="top-action-btn"
          onClick={onOpenCreate}
          aria-label="Create post"
        >
          <AddBoxOutlinedIcon />
        </button>

        {user && (
          <NavLink
            to="/messages"
            className="top-action-btn"
            aria-label="Messages"
          >
            <MailOutlineIcon />
          </NavLink>
        )}

        {user && <NotificationBell variant="topbar" />}

        <NavLink
          to="/settings"
          className="top-action-btn"
          aria-label="Settings"
        >
          <SettingsOutlinedIcon />
        </NavLink>
      </div>
    </header>
  );
};

export default TopNav;
