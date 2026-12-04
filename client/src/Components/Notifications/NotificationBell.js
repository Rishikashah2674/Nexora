import React, { useState, useEffect, useRef } from 'react';
import './NotificationBell.css';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import {
  fetchNotifications,
  fetchUnreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead
} from '../../actions/NotificationAction';
import NotificationItem, { getNotificationTargetRoute } from './NotificationItem';
import NotificationsIcon from '@mui/icons-material/Notifications';
import NotificationsNoneIcon from '@mui/icons-material/NotificationsNone';
import DoneAllIcon from '@mui/icons-material/DoneAll';

const NotificationBell = ({ variant = 'sidebar' }) => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const containerRef = useRef(null);

  const { user } = useSelector((state) => state.authReducer.authData || {});
  const { items = [], unreadCount = 0, loading = false, error = null } = useSelector(
    (state) => state.notificationReducer || {}
  );

  const [open, setOpen] = useState(false);

  // Sync unread badge count when user logs in
  useEffect(() => {
    if (user?._id) {
      dispatch(fetchUnreadNotificationCount());
    }
  }, [user?._id, dispatch]);

  // Close dropdown on navigation
  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  // Close dropdown on outside click
  useEffect(() => {
    if (!open) return undefined;
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  if (!user?._id) return null;

  const isNotificationsPage = location.pathname === '/notifications';
  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);

  const handleToggle = () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) {
      dispatch(fetchNotifications({ limit: 10 })).catch(() => {});
    }
  };

  const handleSelectNotification = async (notification) => {
    if (!notification.isRead) {
      dispatch(markNotificationRead(notification._id)).catch(() => {});
    }
    setOpen(false);
    navigate(getNotificationTargetRoute(notification));
  };

  const handleMarkAllRead = (e) => {
    e.stopPropagation();
    dispatch(markAllNotificationsRead()).catch(() => {});
  };

  return (
    <div ref={containerRef} className={`nex-bell-container variant-${variant}`}>
      {variant === 'sidebar' ? (
        <button
          type="button"
          className={`nav-item nex-bell-sidebar-btn ${open || isNotificationsPage ? 'active' : ''}`}
          onClick={handleToggle}
          aria-label="Notifications"
          aria-expanded={open}
        >
          <span className="nav-icon nex-bell-icon-wrap">
            {open || isNotificationsPage ? (
              <NotificationsIcon fontSize="large" />
            ) : (
              <NotificationsNoneIcon fontSize="large" />
            )}
            {unreadCount > 0 && <span className="nex-bell-badge">{badgeText}</span>}
          </span>
          <span className="nav-label">Notifications</span>
        </button>
      ) : (
        <button
          type="button"
          className="top-action-btn nex-bell-topbar-btn"
          onClick={handleToggle}
          aria-label="Notifications"
          aria-expanded={open}
        >
          <span className="nex-bell-icon-wrap">
            {open || isNotificationsPage ? <NotificationsIcon /> : <NotificationsNoneIcon />}
            {unreadCount > 0 && <span className="nex-bell-badge">{badgeText}</span>}
          </span>
        </button>
      )}

      {open && (
        <div
          className={`nex-notif-dropdown variant-${variant}`}
          role="dialog"
          aria-label="Recent notifications"
        >
          <div className="nex-notif-dd-header">
            <h3>Notifications</h3>
            {unreadCount > 0 && (
              <button
                type="button"
                className="nex-notif-mark-all-btn"
                onClick={handleMarkAllRead}
              >
                <DoneAllIcon style={{ fontSize: 15 }} />
                <span>Mark all read</span>
              </button>
            )}
          </div>

          <div className="nex-notif-dd-body">
            {loading && items.length === 0 ? (
              <div className="nex-notif-dd-state">
                <div className="nex-notif-spinner" />
                <span>Loading notifications...</span>
              </div>
            ) : error && items.length === 0 ? (
              <div className="nex-notif-dd-state error">
                <p>{error}</p>
                <button
                  type="button"
                  className="nex-btn-secondary nex-notif-retry-btn"
                  onClick={() => dispatch(fetchNotifications({ limit: 10 })).catch(() => {})}
                >
                  Retry
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="nex-notif-dd-state empty">
                <NotificationsNoneIcon style={{ fontSize: 34, opacity: 0.55 }} />
                <span>No notifications yet. You're all caught up!</span>
              </div>
            ) : (
              items.slice(0, 10).map((notif) => (
                <NotificationItem
                  key={notif._id}
                  notification={notif}
                  onSelect={handleSelectNotification}
                  compact
                />
              ))
            )}
          </div>

          <div className="nex-notif-dd-footer">
            <Link
              to="/notifications"
              className="nex-notif-view-all-link"
              onClick={() => setOpen(false)}
            >
              View All Notifications
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
