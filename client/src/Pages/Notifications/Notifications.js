import React, { useState, useEffect } from 'react';
import './Notifications.css';
import { Link, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import * as UserApi from '../../api/UserRequest';
import Sidebar from '../../Components/Navigation/Sidebar';
import TopNav from '../../Components/Navigation/TopNav';
import BottomNav from '../../Components/Navigation/BottomNav';
import CreatePostModal from '../../Components/CreatePostModal/CreatePostModal';
import SearchModal from '../../Components/SearchModal/SearchModal';
import ExploreModal from '../../Components/ExploreModal/ExploreModal';
import NotificationItem, { getNotificationTargetRoute } from '../../Components/Notifications/NotificationItem';
import {
  fetchNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  removeNotification,
  clearAllNotifications
} from '../../actions/NotificationAction';
import NotificationsNoneIcon from '@mui/icons-material/NotificationsNone';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import PersonAddOutlinedIcon from '@mui/icons-material/PersonAddOutlined';
import { getPublicImagesBase } from '../../utils/mediaUtils';

const NOTIFICATIONS_PAGE_SIZE = 15;

const groupNotificationsByDate = (items = []) => {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;

  const groups = {
    Today: [],
    Yesterday: [],
    Earlier: []
  };

  for (const item of items) {
    const ts = item?.createdAt ? new Date(item.createdAt).getTime() : 0;
    if (ts >= startOfToday) {
      groups.Today.push(item);
    } else if (ts >= startOfYesterday) {
      groups.Yesterday.push(item);
    } else {
      groups.Earlier.push(item);
    }
  }

  return Object.entries(groups).filter(([, list]) => list.length > 0);
};

const Notifications = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { user, token } = useSelector((state) => state.authReducer.authData || {});
  const serverPublic = getPublicImagesBase();

  const {
    items = [],
    unreadCount = 0,
    loading = false,
    loadingMore = false,
    error = null,
    loadMoreError = null,
    hasMore = false,
    nextCursor = null
  } = useSelector((state) => state.notificationReducer || {});

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [exploreModalOpen, setExploreModalOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [followRequests, setFollowRequests] = useState([]);
  const [requestActionId, setRequestActionId] = useState(null);
  const [requestFeedback, setRequestFeedback] = useState('');

  useEffect(() => {
    dispatch(fetchNotifications({ limit: NOTIFICATIONS_PAGE_SIZE })).catch(() => {});
  }, [dispatch]);

  useEffect(() => {
    let active = true;
    if (!user?._id) {
      setFollowRequests([]);
      return undefined;
    }
    Promise.resolve(UserApi.getFollowRequests(user._id))
      .then((res) => {
        if (active) {
          setFollowRequests(Array.isArray(res?.data) ? res.data : []);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?._id]);

  const handleAcceptFollowRequest = async (requesterId) => {
    if (!user?._id || !requesterId || requestActionId) return;
    setRequestActionId(requesterId);
    setRequestFeedback('');
    try {
      await UserApi.acceptFollowRequest(user._id, requesterId);
      setFollowRequests((prev) => prev.filter((r) => r._id !== requesterId));
      const updatedFollowers = [...new Set([...(user.followers || []), requesterId])];
      dispatch({
        type: 'UPDATING_SUCCESS',
        data: { user: { ...user, followers: updatedFollowers }, token }
      });
      dispatch({
        type: 'NOTIFICATION_REALTIME_REMOVED',
        data: { senderId: requesterId, type: 'follow_request' }
      });
      dispatch(fetchNotifications({ limit: NOTIFICATIONS_PAGE_SIZE })).catch(() => {});
    } catch (err) {
      setRequestFeedback(err?.response?.data?.message || 'Failed to accept follow request.');
    } finally {
      setRequestActionId(null);
    }
  };

  const handleRejectFollowRequest = async (requesterId) => {
    if (!user?._id || !requesterId || requestActionId) return;
    setRequestActionId(requesterId);
    setRequestFeedback('');
    try {
      await UserApi.rejectFollowRequest(user._id, requesterId);
      setFollowRequests((prev) => prev.filter((r) => r._id !== requesterId));
      dispatch({
        type: 'NOTIFICATION_REALTIME_REMOVED',
        data: { senderId: requesterId, type: 'follow_request' }
      });
      dispatch(fetchNotifications({ limit: NOTIFICATIONS_PAGE_SIZE })).catch(() => {});
    } catch (err) {
      setRequestFeedback(err?.response?.data?.message || 'Failed to reject follow request.');
    } finally {
      setRequestActionId(null);
    }
  };

  const handleLoadMore = () => {
    if (!hasMore || loadingMore || !nextCursor) return;
    dispatch(
      fetchNotifications({
        limit: NOTIFICATIONS_PAGE_SIZE,
        cursor: nextCursor,
        append: true
      })
    ).catch(() => {});
  };

  const handleSelect = (notification) => {
    if (!notification.isRead) {
      dispatch(markNotificationRead(notification._id)).catch(() => {});
    }
    navigate(getNotificationTargetRoute(notification));
  };

  const handleMarkAllRead = async () => {
    if (busyAction || unreadCount === 0) return;
    setBusyAction(true);
    try {
      await dispatch(markAllNotificationsRead());
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmClearAll = async () => {
    if (busyAction) return;
    setBusyAction(true);
    try {
      await dispatch(clearAllNotifications());
      setConfirmClearOpen(false);
    } finally {
      setBusyAction(false);
    }
  };

  const groupedSections = groupNotificationsByDate(items);

  return (
    <div className="Notifications-page-layout">
      <Sidebar
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={() => setSearchModalOpen(true)}
        onOpenExplore={() => setExploreModalOpen(true)}
      />

      <TopNav
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={() => setSearchModalOpen(true)}
      />

      <main className="Notifications-main-container">
        <div className="Notifications-content-wrap">
          <div className="nex-card notif-page-header-card">
            <div className="notif-header-left">
              <h1>Notifications</h1>
              <span className="notif-unread-pill">
                {unreadCount === 0 ? 'All caught up' : `${unreadCount} unread`}
              </span>
            </div>

            {items.length > 0 && (
              <div className="notif-header-actions">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    className="nex-btn-secondary notif-toolbar-btn"
                    onClick={handleMarkAllRead}
                    disabled={busyAction}
                  >
                    <DoneAllIcon fontSize="small" />
                    <span>Mark All Read</span>
                  </button>
                )}

                <button
                  type="button"
                  className="notif-clear-trigger-btn"
                  onClick={() => setConfirmClearOpen((prev) => !prev)}
                  disabled={busyAction}
                >
                  <DeleteSweepOutlinedIcon fontSize="small" />
                  <span>Clear All</span>
                </button>
              </div>
            )}
          </div>

          {confirmClearOpen && (
            <div className="nex-card notif-clear-confirm" role="alertdialog" aria-label="Confirm clear all notifications">
              <div className="notif-confirm-copy">
                <strong>Clear all notifications?</strong>
                <span>This permanently removes all notifications from your inbox.</span>
              </div>
              <div className="notif-confirm-btns">
                <button
                  type="button"
                  className="nex-btn-secondary"
                  onClick={() => setConfirmClearOpen(false)}
                  disabled={busyAction}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="notif-confirm-clear-btn"
                  onClick={handleConfirmClearAll}
                  disabled={busyAction}
                >
                  {busyAction ? 'Clearing...' : 'Confirm Clear All'}
                </button>
              </div>
            </div>
          )}

          {followRequests.length > 0 && (
            <section className="nex-card notif-requests-card" aria-label="Follow Requests">
              <div className="notif-group-header notif-requests-header">
                <div className="notif-requests-title">
                  <PersonAddOutlinedIcon fontSize="small" />
                  <h2>Follow Requests ({followRequests.length})</h2>
                </div>
                <span className="notif-requests-sub">Approve or reject pending requests</span>
              </div>

              {requestFeedback && (
                <div className="notif-requests-error" role="alert">
                  {requestFeedback}
                </div>
              )}

              <div className="notif-requests-list">
                {followRequests.map((reqUser) => (
                  <div key={reqUser._id} className="notif-request-row">
                    <Link to={`/profile/${reqUser._id}`} className="notif-request-user">
                      <img
                        src={
                          reqUser.profilePicture
                            ? serverPublic + reqUser.profilePicture
                            : serverPublic + 'defaultProfile.png'
                        }
                        alt={`${reqUser.firstname || ''} ${reqUser.lastname || ''}`.trim() || 'Requester'}
                        className="notif-request-avatar"
                        onError={(e) => {
                          e.target.onerror = null;
                          e.target.src = serverPublic + 'defaultProfile.png';
                        }}
                      />
                      <div className="notif-request-meta">
                        <span className="notif-request-name">
                          {reqUser.firstname} {reqUser.lastname}
                        </span>
                        {reqUser.username && (
                          <span className="notif-request-handle">@{reqUser.username}</span>
                        )}
                      </div>
                    </Link>
                    <div className="notif-request-actions">
                      <button
                        type="button"
                        className="nex-btn-primary notif-request-btn"
                        disabled={requestActionId === reqUser._id}
                        onClick={() => handleAcceptFollowRequest(reqUser._id)}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        className="nex-btn-secondary notif-request-btn"
                        disabled={requestActionId === reqUser._id}
                        onClick={() => handleRejectFollowRequest(reqUser._id)}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {loading && items.length === 0 ? (
            <div className="nex-card notif-page-state">
              <div className="nex-notif-spinner" />
              <p>Loading your notifications...</p>
            </div>
          ) : error && items.length === 0 ? (
            <div className="nex-card notif-page-state error">
              <h3>Could Not Load Notifications</h3>
              <p>{error}</p>
              <button
                type="button"
                className="nex-btn-primary"
                onClick={() => dispatch(fetchNotifications({ limit: NOTIFICATIONS_PAGE_SIZE })).catch(() => {})}
              >
                Retry
              </button>
            </div>
          ) : items.length === 0 && followRequests.length === 0 ? (
            <div className="nex-card notif-page-state empty">
              <div className="notif-empty-icon-wrap">
                <NotificationsNoneIcon style={{ fontSize: 42 }} />
              </div>
              <h3>No Notifications Yet</h3>
              <p>
                When people like, comment, reply to your discussions, follow you, or message you, notifications will appear here.
              </p>
            </div>
          ) : (
            <div className="notif-sections-stack">
              {groupedSections.map(([sectionTitle, sectionItems]) => (
                <section key={sectionTitle} className="nex-card notif-group-card">
                  <div className="notif-group-header">
                    <h2>{sectionTitle}</h2>
                  </div>
                  <div className="notif-group-list">
                    {sectionItems.map((notif) => (
                      <NotificationItem
                        key={notif._id}
                        notification={notif}
                        onSelect={handleSelect}
                        onMarkRead={(id) => dispatch(markNotificationRead(id)).catch(() => {})}
                        onDelete={(id) => dispatch(removeNotification(id)).catch(() => {})}
                        showControls
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {loadMoreError && (
            <div className="notif-more-error" role="alert">
              <span>{loadMoreError}</span>
              <button type="button" className="nex-btn-secondary" onClick={handleLoadMore}>
                Retry
              </button>
            </div>
          )}

          {hasMore && (
            <div className="notif-load-more-wrap">
              <button
                type="button"
                className="nex-btn-secondary"
                onClick={handleLoadMore}
                disabled={loadingMore}
              >
                {loadingMore ? 'Loading more...' : 'Load More Notifications'}
              </button>
            </div>
          )}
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

export default Notifications;
