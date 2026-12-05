import React, { useState, useEffect, useCallback } from 'react';
import './AdminDashboard.css';
import { Link, useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import * as AdminApi from '../../api/AdminRequest';
import NexoraLogo from '../../Components/Brand/NexoraLogo';
import { getPublicImagesBase, resolveMediaUrl } from '../../utils/mediaUtils';

import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import BarChartOutlinedIcon from '@mui/icons-material/BarChartOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import LogoutOutlinedIcon from '@mui/icons-material/LogoutOutlined';
import MenuIcon from '@mui/icons-material/Menu';
import CloseIcon from '@mui/icons-material/Close';
import SearchIcon from '@mui/icons-material/Search';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import GppBadOutlinedIcon from '@mui/icons-material/GppBadOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import AdminPanelSettingsOutlinedIcon from '@mui/icons-material/AdminPanelSettingsOutlined';

const NAV_ITEMS = [
  { key: 'overview', label: 'Overview', icon: DashboardOutlinedIcon },
  { key: 'users', label: 'Users', icon: PeopleOutlineIcon },
  { key: 'posts', label: 'Posts', icon: ArticleOutlinedIcon },
  { key: 'analytics', label: 'Analytics', icon: BarChartOutlinedIcon },
  { key: 'logs', label: 'Activity Logs', icon: HistoryOutlinedIcon },
  { key: 'settings', label: 'Settings', icon: SettingsOutlinedIcon }
];

const USER_STATUS_TABS = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'banned', label: 'Banned' },
  { key: 'deactivated', label: 'Deactivated' }
];

const POST_MEDIA_TABS = [
  { key: 'all', label: 'All' },
  { key: 'image', label: 'Images' },
  { key: 'video', label: 'Videos' },
  { key: 'text', label: 'Text' }
];

const formatActionLabel = (action) => {
  switch (action) {
    case 'PROMOTE_ADMIN':
      return 'Promoted to Admin';
    case 'DEMOTE_ADMIN':
      return 'Demoted to Member';
    case 'BAN_USER':
      return 'Banned User';
    case 'UNBAN_USER':
      return 'Unbanned User';
    case 'DEACTIVATE_USER':
      return 'Deactivated Account';
    case 'REACTIVATE_USER':
      return 'Reactivated Account';
    case 'REMOVE_POST':
      return 'Removed Post';
    case 'ADMIN_LOGIN':
      return 'Admin Login';
    default:
      return action || 'Action';
  }
};

const formatDate = (dateStr) => {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

const formatDateTime = (dateStr) => {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

const TimelineBars = ({ data = [], valueKey = 'users', color = '#38bdf8', emptyText = 'No activity in range.' }) => {
  if (!Array.isArray(data) || data.length === 0) {
    return <p className="adm-empty-text">{emptyText}</p>;
  }
  const maxVal = Math.max(1, ...data.map((d) => Number(d[valueKey]) || 0));
  const totalVal = data.reduce((acc, d) => acc + (Number(d[valueKey]) || 0), 0);
  if (totalVal === 0) {
    return <p className="adm-empty-text">{emptyText}</p>;
  }
  // Show at most 14 evenly-spaced bars for readability on 30/90d
  const step = data.length > 14 ? Math.ceil(data.length / 14) : 1;
  const visible = data.filter((_, idx) => idx % step === 0 || idx === data.length - 1);

  return (
    <div className="adm-chart-bars">
      {visible.map((item) => {
        const val = Number(item[valueKey]) || 0;
        const heightPct = Math.max(4, Math.round((val / maxVal) * 100));
        return (
          <div key={item.date} className="adm-bar-col" title={`${item.date}: ${val}`}>
            <span className="adm-bar-val">{val > 0 ? val : ''}</span>
            <div className="adm-bar-track">
              <div className="adm-bar-fill" style={{ height: `${heightPct}%`, backgroundColor: color }} />
            </div>
            <span className="adm-bar-label">{item.date.slice(5)}</span>
          </div>
        );
      })}
    </div>
  );
};

const AdminDashboard = () => {
  const navigate = useNavigate();
  const { user } = useSelector((state) => state.authReducer.authData || {});
  const adminSession = AdminApi.getAdminSession();
  const hasAdminAccess = Boolean(adminSession?.admin?.isAdmin === true || user?.isAdmin === true);
  const currentAdminId = adminSession?.admin?.id || user?._id || '';
  const currentAdminEmail = adminSession?.admin?.email || user?.email || 'Administrator';
  const serverPublic = getPublicImagesBase();

  const [activeTab, setActiveTab] = useState('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [accessDenied, setAccessDenied] = useState(!hasAdminAccess);
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  // Overview state
  const [overview, setOverview] = useState({
    totalUsers: 0,
    activeUsers: 0,
    deactivatedUsers: 0,
    bannedUsers: 0,
    adminUsers: 0,
    totalPosts: 0,
    totalComments: 0,
    totalStories: 0,
    totalMessages: 0,
    recentUsers: [],
    recentPosts: [],
    recentLogs: []
  });
  const [loadingOverview, setLoadingOverview] = useState(false);

  // Users state
  const [users, setUsers] = useState([]);
  const [userPagination, setUserPagination] = useState({ page: 1, limit: 8, total: 0, totalPages: 1 });
  const [userStatusFilter, setUserStatusFilter] = useState('all');
  const [userSearchInput, setUserSearchInput] = useState('');
  const [debouncedUserSearch, setDebouncedUserSearch] = useState('');
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [detailData, setDetailData] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Posts state
  const [posts, setPosts] = useState([]);
  const [postPagination, setPostPagination] = useState({ page: 1, limit: 8, total: 0, totalPages: 1 });
  const [postMediaFilter, setPostMediaFilter] = useState('all');
  const [postSearchInput, setPostSearchInput] = useState('');
  const [debouncedPostSearch, setDebouncedPostSearch] = useState('');
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [selectedPost, setSelectedPost] = useState(null);

  // Analytics state
  const [analyticsDays, setAnalyticsDays] = useState(30);
  const [analytics, setAnalytics] = useState({
    days: 30,
    timeline: [],
    accountStatus: { active: 0, banned: 0, deactivated: 0 },
    engagement: { totalLikes: 0, totalComments: 0 },
    moderationBreakdown: {}
  });
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  // Logs state
  const [logs, setLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Confirmation modal ({ type: 'ban'|'unban'|'deactivate'|'reactivate'|'promote'|'demote'|'remove_post', target })
  const [actionModal, setActionModal] = useState(null);
  const [actionReason, setActionReason] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedUserSearch(userSearchInput.trim());
      setUserPagination((p) => ({ ...p, page: 1 }));
    }, 300);
    return () => clearTimeout(t);
  }, [userSearchInput]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedPostSearch(postSearchInput.trim());
      setPostPagination((p) => ({ ...p, page: 1 }));
    }, 300);
    return () => clearTimeout(t);
  }, [postSearchInput]);

  const fetchOverview = useCallback(async () => {
    if (!hasAdminAccess) {
      setAccessDenied(true);
      return;
    }
    setLoadingOverview(true);
    try {
      const [ovRes, anRes] = await Promise.all([
        AdminApi.getAdminOverview(),
        AdminApi.getAdminAnalytics(7)
      ]);
      if (ovRes?.data) setOverview(ovRes.data);
      if (anRes?.data) setAnalytics(anRes.data);
    } catch (err) {
      if (err?.response?.status === 403 || err?.response?.status === 401) {
        setAccessDenied(true);
      } else {
        setFeedback({ type: 'error', text: err?.response?.data?.message || 'Failed to load overview.' });
      }
    } finally {
      setLoadingOverview(false);
    }
  }, [hasAdminAccess]);

  const fetchUsers = useCallback(
    async (pageNum = userPagination.page) => {
      if (!hasAdminAccess) return;
      setLoadingUsers(true);
      try {
        const { data } = await AdminApi.getAdminUsers({
          page: pageNum,
          limit: userPagination.limit,
          search: debouncedUserSearch,
          status: userStatusFilter
        });
        setUsers(Array.isArray(data?.users) ? data.users : []);
        if (data?.pagination) setUserPagination(data.pagination);
      } catch (err) {
        if (err?.response?.status === 403 || err?.response?.status === 401) {
          setAccessDenied(true);
        } else {
          setFeedback({ type: 'error', text: err?.response?.data?.message || 'Failed to load users.' });
        }
      } finally {
        setLoadingUsers(false);
      }
    },
    [hasAdminAccess, userPagination.page, userPagination.limit, debouncedUserSearch, userStatusFilter]
  );

  const fetchPosts = useCallback(
    async (pageNum = postPagination.page) => {
      if (!hasAdminAccess) return;
      setLoadingPosts(true);
      try {
        const { data } = await AdminApi.getAdminPosts({
          page: pageNum,
          limit: postPagination.limit,
          search: debouncedPostSearch,
          mediaType: postMediaFilter
        });
        setPosts(Array.isArray(data?.posts) ? data.posts : []);
        if (data?.pagination) setPostPagination(data.pagination);
      } catch (err) {
        if (err?.response?.status === 403 || err?.response?.status === 401) {
          setAccessDenied(true);
        } else {
          setFeedback({ type: 'error', text: err?.response?.data?.message || 'Failed to load posts.' });
        }
      } finally {
        setLoadingPosts(false);
      }
    },
    [hasAdminAccess, postPagination.page, postPagination.limit, debouncedPostSearch, postMediaFilter]
  );

  const fetchAnalytics = useCallback(
    async (days = analyticsDays) => {
      if (!hasAdminAccess) return;
      setLoadingAnalytics(true);
      try {
        const { data } = await AdminApi.getAdminAnalytics(days);
        if (data) setAnalytics(data);
      } catch (err) {
        setFeedback({ type: 'error', text: err?.response?.data?.message || 'Failed to load analytics.' });
      } finally {
        setLoadingAnalytics(false);
      }
    },
    [hasAdminAccess, analyticsDays]
  );

  const fetchLogs = useCallback(async () => {
    if (!hasAdminAccess) return;
    setLoadingLogs(true);
    try {
      const { data } = await AdminApi.getAdminLogs(40);
      setLogs(Array.isArray(data?.logs) ? data.logs : []);
    } catch (err) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || 'Failed to load activity logs.' });
    } finally {
      setLoadingLogs(false);
    }
  }, [hasAdminAccess]);

  useEffect(() => {
    if (!hasAdminAccess) {
      setAccessDenied(true);
      return;
    }
    setAccessDenied(false);
    if (activeTab === 'overview') fetchOverview();
    if (activeTab === 'users') fetchUsers(userPagination.page);
    if (activeTab === 'posts') fetchPosts(postPagination.page);
    if (activeTab === 'analytics') fetchAnalytics(analyticsDays);
    if (activeTab === 'logs') fetchLogs();
  }, [
    hasAdminAccess,
    activeTab,
    fetchOverview,
    fetchUsers,
    userPagination.page,
    fetchPosts,
    postPagination.page,
    fetchAnalytics,
    analyticsDays,
    fetchLogs
  ]);

  const handleOpenUserDetail = async (userId) => {
    setLoadingDetail(true);
    try {
      const { data } = await AdminApi.getAdminUserDetails(userId);
      setDetailData(data);
    } catch (err) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || 'Failed to load user details.' });
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!actionModal || actionLoading) return;
    const { type, target } = actionModal;
    const reason = actionReason.trim();
    if (type === 'remove_post' && !reason) {
      setFeedback({ type: 'error', text: 'Please provide a reason for removing this post.' });
      return;
    }

    setActionLoading(true);
    try {
      let res;
      if (type === 'ban') res = await AdminApi.banUser(target._id, reason);
      else if (type === 'unban') res = await AdminApi.unbanUser(target._id, reason);
      else if (type === 'deactivate') res = await AdminApi.deactivateAdminUser(target._id, reason);
      else if (type === 'reactivate') res = await AdminApi.reactivateAdminUser(target._id, reason);
      else if (type === 'promote') res = await AdminApi.updateUserRole(target._id, true, reason);
      else if (type === 'demote') res = await AdminApi.updateUserRole(target._id, false, reason);
      else if (type === 'remove_post') res = await AdminApi.deleteAdminPost(target._id, reason);

      setFeedback({ type: 'success', text: res?.data?.message || 'Action completed.' });
      setActionModal(null);
      setActionReason('');
      if (type === 'remove_post') {
        setSelectedPost(null);
        await fetchPosts(postPagination.page);
      } else {
        await fetchUsers(userPagination.page);
        if (detailData?.user?._id === target._id) {
          await handleOpenUserDetail(target._id);
        }
      }
      await fetchOverview();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || 'Action failed.' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleAdminLogout = () => {
    AdminApi.clearAdminSession();
    navigate('/admin/login', { replace: true });
  };

  if (accessDenied) {
    return (
      <div className="adm-denied-wrap">
        <div className="adm-denied-card">
          <div className="adm-denied-icon">
            <GppBadOutlinedIcon style={{ fontSize: 40 }} />
          </div>
          <h1>Access Denied (403)</h1>
          <p>
            This Admin Management Panel is restricted to verified Nexora administrators. Sign in via
            the Admin Login portal to continue.
          </p>
          <div className="adm-denied-actions">
            <Link to="/admin/login" className="adm-btn-primary">
              Go to Admin Login
            </Link>
            <Link to="/home" className="adm-btn-secondary">
              Return to Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="adm-shell">
      {/* Sidebar */}
      <aside className={`adm-sidebar ${mobileNavOpen ? 'open' : ''}`}>
        <div className="adm-sidebar-top">
          <div className="adm-brand">
            <NexoraLogo variant="sidebar" />
            <span className="adm-role-chip">Admin</span>
          </div>
          <button
            type="button"
            className="adm-mobile-close"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation"
          >
            <CloseIcon fontSize="small" />
          </button>
        </div>

        <nav className="adm-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                className={`adm-nav-item ${activeTab === item.key ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab(item.key);
                  setMobileNavOpen(false);
                  setFeedback({ type: '', text: '' });
                }}
              >
                <Icon fontSize="small" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="adm-sidebar-footer">
          <button type="button" className="adm-nav-item adm-logout-btn" onClick={handleAdminLogout}>
            <LogoutOutlinedIcon fontSize="small" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="adm-main">
        <header className="adm-topbar">
          <div className="adm-topbar-left">
            <button
              type="button"
              className="adm-mobile-menu-btn"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
            >
              <MenuIcon fontSize="small" />
            </button>
            <div>
              <h1 className="adm-page-title">
                {NAV_ITEMS.find((n) => n.key === activeTab)?.label || 'Admin Dashboard'}
              </h1>
              <span className="adm-page-subtitle">Nexora Platform Governance</span>
            </div>
          </div>
          <div className="adm-admin-pill">
            <AdminPanelSettingsOutlinedIcon fontSize="small" />
            <span>{currentAdminEmail}</span>
          </div>
        </header>

        {feedback.text && (
          <div className={`adm-alert ${feedback.type}`}>
            {feedback.type === 'success' ? (
              <CheckCircleOutlineIcon fontSize="small" />
            ) : (
              <ErrorOutlineIcon fontSize="small" />
            )}
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback({ type: '', text: '' })} aria-label="Dismiss">
              <CloseIcon fontSize="small" />
            </button>
          </div>
        )}

        <div className="adm-content">
          {/* OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="adm-section">
              <div className="adm-stats-grid">
                <div className="adm-stat-card"><span>Total Users</span><strong>{overview.totalUsers}</strong></div>
                <div className="adm-stat-card"><span>Active Users</span><strong className="text-green">{overview.activeUsers}</strong></div>
                <div className="adm-stat-card"><span>Banned Users</span><strong className="text-red">{overview.bannedUsers}</strong></div>
                <div className="adm-stat-card"><span>Deactivated</span><strong className="text-amber">{overview.deactivatedUsers}</strong></div>
                <div className="adm-stat-card"><span>Total Posts</span><strong>{overview.totalPosts}</strong></div>
                <div className="adm-stat-card"><span>Total Comments</span><strong>{overview.totalComments}</strong></div>
                <div className="adm-stat-card"><span>Total Stories</span><strong>{overview.totalStories}</strong></div>
                <div className="adm-stat-card"><span>Total Messages</span><strong>{overview.totalMessages}</strong></div>
              </div>

              <div className="adm-two-col">
                <div className="adm-panel">
                  <div className="adm-panel-head">
                    <h3>7-Day User Registrations</h3>
                  </div>
                  {loadingOverview ? (
                    <p className="adm-empty-text">Loading...</p>
                  ) : (
                    <TimelineBars data={analytics.timeline} valueKey="users" color="#38bdf8" emptyText="No new users in last 7 days." />
                  )}
                </div>

                <div className="adm-panel">
                  <div className="adm-panel-head">
                    <h3>7-Day Post Creations</h3>
                  </div>
                  {loadingOverview ? (
                    <p className="adm-empty-text">Loading...</p>
                  ) : (
                    <TimelineBars data={analytics.timeline} valueKey="posts" color="#8b5cf6" emptyText="No new posts in last 7 days." />
                  )}
                </div>
              </div>

              <div className="adm-three-col">
                <div className="adm-panel">
                  <div className="adm-panel-head">
                    <h3>Recent Users</h3>
                    <button type="button" className="adm-link-btn" onClick={() => setActiveTab('users')}>View all</button>
                  </div>
                  {(overview.recentUsers || []).length === 0 ? (
                    <p className="adm-empty-text">No users yet.</p>
                  ) : (
                    <ul className="adm-mini-list">
                      {overview.recentUsers.map((u) => (
                        <li key={u._id}>
                          <span>@{u.username || u.email}</span>
                          <small>{formatDate(u.createdAt)}</small>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="adm-panel">
                  <div className="adm-panel-head">
                    <h3>Recent Posts</h3>
                    <button type="button" className="adm-link-btn" onClick={() => setActiveTab('posts')}>View all</button>
                  </div>
                  {(overview.recentPosts || []).length === 0 ? (
                    <p className="adm-empty-text">No posts yet.</p>
                  ) : (
                    <ul className="adm-mini-list">
                      {overview.recentPosts.map((p) => (
                        <li key={p._id}>
                          <span className="adm-truncate">{p.desc || `${p.mediaCount} media item(s)`}</span>
                          <small>{formatDate(p.createdAt)}</small>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="adm-panel">
                  <div className="adm-panel-head">
                    <h3>Recent Admin Actions</h3>
                    <button type="button" className="adm-link-btn" onClick={() => setActiveTab('logs')}>View all</button>
                  </div>
                  {(overview.recentLogs || []).length === 0 ? (
                    <p className="adm-empty-text">No admin actions recorded yet.</p>
                  ) : (
                    <ul className="adm-mini-list">
                      {overview.recentLogs.map((l) => (
                        <li key={l._id}>
                          <span>{formatActionLabel(l.action)}</span>
                          <small>{formatDate(l.createdAt)}</small>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* USERS */}
          {activeTab === 'users' && (
            <div className="adm-section">
              <div className="adm-toolbar">
                <div className="adm-tabs">
                  {USER_STATUS_TABS.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      className={`adm-tab ${userStatusFilter === t.key ? 'active' : ''}`}
                      onClick={() => {
                        setUserStatusFilter(t.key);
                        setUserPagination((p) => ({ ...p, page: 1 }));
                      }}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <div className="adm-search-box">
                  <SearchIcon fontSize="small" />
                  <input
                    type="text"
                    placeholder="Search name, username, or email..."
                    value={userSearchInput}
                    onChange={(e) => setUserSearchInput(e.target.value)}
                  />
                </div>
              </div>

              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Email</th>
                      <th>Joined</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingUsers ? (
                      <tr><td colSpan={5} className="adm-empty-cell">Loading users...</td></tr>
                    ) : users.length === 0 ? (
                      <tr><td colSpan={5} className="adm-empty-cell">No users match your filter.</td></tr>
                    ) : (
                      users.map((u) => {
                        const isSelf = String(u._id) === String(currentAdminId);
                        return (
                          <tr key={u._id}>
                            <td>
                              <div className="adm-user-cell">
                                <img
                                  src={u.profilePicture ? `${serverPublic}${u.profilePicture}` : `${serverPublic}defaultProfile.png`}
                                  alt={u.username || 'User'}
                                  onError={(e) => {
                                    e.target.onerror = null;
                                    e.target.src = `${serverPublic}defaultProfile.png`;
                                  }}
                                />
                                <div>
                                  <strong>{u.firstname} {u.lastname}</strong>
                                  <span>@{u.username || 'no_username'}</span>
                                </div>
                              </div>
                            </td>
                            <td>{u.email}</td>
                            <td>{formatDate(u.createdAt)}</td>
                            <td>
                              {u.isBanned ? (
                                <span className="adm-pill red">Banned</span>
                              ) : u.isDeactivated ? (
                                <span className="adm-pill amber">Deactivated</span>
                              ) : (
                                <span className="adm-pill green">Active</span>
                              )}
                            </td>
                            <td>
                              <div className="adm-row-actions">
                                <button type="button" className="adm-icon-btn" onClick={() => handleOpenUserDetail(u._id)} title="View details">
                                  <VisibilityOutlinedIcon fontSize="small" />
                                </button>
                                {!isSelf && (
                                  <>
                                    {u.isBanned ? (
                                      <button type="button" className="adm-mini-btn" onClick={() => setActionModal({ type: 'unban', target: u })}>
                                        Unban
                                      </button>
                                    ) : (
                                      <button type="button" className="adm-mini-btn danger" onClick={() => setActionModal({ type: 'ban', target: u })}>
                                        Ban
                                      </button>
                                    )}
                                    {u.isDeactivated ? (
                                      <button type="button" className="adm-mini-btn" onClick={() => setActionModal({ type: 'reactivate', target: u })}>
                                        Reactivate
                                      </button>
                                    ) : (
                                      <button type="button" className="adm-mini-btn" onClick={() => setActionModal({ type: 'deactivate', target: u })}>
                                        Deactivate
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="adm-pagination">
                <span>Page {userPagination.page} of {userPagination.totalPages} ({userPagination.total} total)</span>
                <div>
                  <button
                    type="button"
                    disabled={userPagination.page <= 1}
                    onClick={() => setUserPagination((p) => ({ ...p, page: p.page - 1 }))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={userPagination.page >= userPagination.totalPages}
                    onClick={() => setUserPagination((p) => ({ ...p, page: p.page + 1 }))}
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* POSTS */}
          {activeTab === 'posts' && (
            <div className="adm-section">
              <div className="adm-toolbar">
                <div className="adm-tabs">
                  {POST_MEDIA_TABS.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      className={`adm-tab ${postMediaFilter === t.key ? 'active' : ''}`}
                      onClick={() => {
                        setPostMediaFilter(t.key);
                        setPostPagination((p) => ({ ...p, page: 1 }));
                      }}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <div className="adm-search-box">
                  <SearchIcon fontSize="small" />
                  <input
                    type="text"
                    placeholder="Search caption or author..."
                    value={postSearchInput}
                    onChange={(e) => setPostSearchInput(e.target.value)}
                  />
                </div>
              </div>

              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>Author</th>
                      <th>Caption</th>
                      <th>Media</th>
                      <th>Created</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingPosts ? (
                      <tr><td colSpan={5} className="adm-empty-cell">Loading posts...</td></tr>
                    ) : posts.length === 0 ? (
                      <tr><td colSpan={5} className="adm-empty-cell">No posts found.</td></tr>
                    ) : (
                      posts.map((p) => {
                        const mediaCount = Array.isArray(p.media) && p.media.length > 0 ? p.media.length : p.image ? 1 : 0;
                        return (
                          <tr key={p._id}>
                            <td>@{p.author?.username || p.userId}</td>
                            <td className="adm-truncate-cell">{p.desc || <em>No caption</em>}</td>
                            <td>{mediaCount > 0 ? `${mediaCount} file(s)` : 'Text only'}</td>
                            <td>{formatDate(p.createdAt)}</td>
                            <td>
                              <div className="adm-row-actions">
                                <button type="button" className="adm-icon-btn" onClick={() => setSelectedPost(p)} title="Inspect post">
                                  <VisibilityOutlinedIcon fontSize="small" />
                                </button>
                                <button
                                  type="button"
                                  className="adm-mini-btn danger"
                                  onClick={() => setActionModal({ type: 'remove_post', target: p })}
                                >
                                  <DeleteOutlineIcon style={{ fontSize: 14 }} /> Remove
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="adm-pagination">
                <span>Page {postPagination.page} of {postPagination.totalPages} ({postPagination.total} total)</span>
                <div>
                  <button
                    type="button"
                    disabled={postPagination.page <= 1}
                    onClick={() => setPostPagination((p) => ({ ...p, page: p.page - 1 }))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={postPagination.page >= postPagination.totalPages}
                    onClick={() => setPostPagination((p) => ({ ...p, page: p.page + 1 }))}
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ANALYTICS */}
          {activeTab === 'analytics' && (
            <div className="adm-section">
              <div className="adm-toolbar">
                <div className="adm-tabs">
                  {[7, 30, 90].map((d) => (
                    <button
                      key={d}
                      type="button"
                      className={`adm-tab ${analyticsDays === d ? 'active' : ''}`}
                      onClick={() => setAnalyticsDays(d)}
                    >
                      Last {d} days
                    </button>
                  ))}
                </div>
              </div>

              {loadingAnalytics ? (
                <p className="adm-empty-text">Loading analytics...</p>
              ) : (
                <>
                  <div className="adm-two-col">
                    <div className="adm-panel">
                      <h3>User Growth ({analyticsDays}d)</h3>
                      <TimelineBars data={analytics.timeline} valueKey="users" color="#38bdf8" emptyText="No registrations in this period." />
                    </div>
                    <div className="adm-panel">
                      <h3>Post Creation Trends ({analyticsDays}d)</h3>
                      <TimelineBars data={analytics.timeline} valueKey="posts" color="#8b5cf6" emptyText="No posts in this period." />
                    </div>
                  </div>

                  <div className="adm-two-col">
                    <div className="adm-panel">
                      <h3>Account Status Breakdown</h3>
                      <ul className="adm-mini-list">
                        <li><span>Active Accounts</span><strong>{analytics.accountStatus?.active || 0}</strong></li>
                        <li><span>Banned Accounts</span><strong>{analytics.accountStatus?.banned || 0}</strong></li>
                        <li><span>Deactivated Accounts</span><strong>{analytics.accountStatus?.deactivated || 0}</strong></li>
                      </ul>
                    </div>
                    <div className="adm-panel">
                      <h3>Platform Engagement & Moderation</h3>
                      <ul className="adm-mini-list">
                        <li><span>Total Post Likes</span><strong>{analytics.engagement?.totalLikes || 0}</strong></li>
                        <li><span>Total Active Comments</span><strong>{analytics.engagement?.totalComments || 0}</strong></li>
                        {Object.entries(analytics.moderationBreakdown || {}).map(([act, count]) => (
                          <li key={act}><span>{formatActionLabel(act)}</span><strong>{count}</strong></li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ACTIVITY LOGS */}
          {activeTab === 'logs' && (
            <div className="adm-section">
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>Admin</th>
                      <th>Action</th>
                      <th>Target</th>
                      <th>Reason</th>
                      <th>Date & Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingLogs ? (
                      <tr><td colSpan={5} className="adm-empty-cell">Loading logs...</td></tr>
                    ) : logs.length === 0 ? (
                      <tr><td colSpan={5} className="adm-empty-cell">No activity logs recorded yet.</td></tr>
                    ) : (
                      logs.map((l) => (
                        <tr key={l._id}>
                          <td>{l.adminUsername || l.adminId}</td>
                          <td><span className="adm-pill blue">{formatActionLabel(l.action)}</span></td>
                          <td>{l.targetUsername || l.targetUserId}</td>
                          <td>{l.reason || '—'}</td>
                          <td>{formatDateTime(l.createdAt)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SETTINGS */}
          {activeTab === 'settings' && (
            <div className="adm-section">
              <div className="adm-panel adm-settings-card">
                <h3>Administrator Session</h3>
                <ul className="adm-mini-list">
                  <li><span>Admin Email</span><strong>{currentAdminEmail}</strong></li>
                  <li><span>Session Mode</span><strong>{adminSession ? 'Static Admin JWT' : 'Database Admin User'}</strong></li>
                  <li><span>Backend Authorization</span><strong>JWT + adminMiddleWare</strong></li>
                </ul>
                <div className="adm-settings-actions">
                  <button type="button" className="adm-btn-primary" onClick={handleAdminLogout}>
                    Sign Out of Admin Panel
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* User Detail Modal */}
      {(loadingDetail || detailData) && (
        <div className="adm-modal-backdrop" onClick={() => setDetailData(null)}>
          <div className="adm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="adm-modal-head">
              <h3>User Account Details</h3>
              <button type="button" onClick={() => setDetailData(null)}><CloseIcon fontSize="small" /></button>
            </div>
            {loadingDetail ? (
              <p className="adm-empty-text">Loading...</p>
            ) : (
              detailData?.user && (
                <div className="adm-modal-body">
                  <p><strong>Name:</strong> {detailData.user.firstname} {detailData.user.lastname}</p>
                  <p><strong>Username:</strong> @{detailData.user.username || '—'}</p>
                  <p><strong>Email:</strong> {detailData.user.email}</p>
                  <p><strong>Followers:</strong> {detailData.user.followersCount} • <strong>Following:</strong> {detailData.user.followingCount}</p>
                  <p><strong>Joined:</strong> {formatDateTime(detailData.user.createdAt)}</p>
                  {detailData.user.banReason && <p><strong>Ban Reason:</strong> {detailData.user.banReason}</p>}
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Post Detail Modal */}
      {selectedPost && (
        <div className="adm-modal-backdrop" onClick={() => setSelectedPost(null)}>
          <div className="adm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="adm-modal-head">
              <h3>Post Details</h3>
              <button type="button" onClick={() => setSelectedPost(null)}><CloseIcon fontSize="small" /></button>
            </div>
            <div className="adm-modal-body">
              <p><strong>Author:</strong> @{selectedPost.author?.username || selectedPost.userId}</p>
              <p><strong>Created:</strong> {formatDateTime(selectedPost.createdAt)}</p>
              <p><strong>Caption:</strong> {selectedPost.desc || 'No caption'}</p>
              {selectedPost.image && (
                <img
                  src={resolveMediaUrl(selectedPost.image, 'image')}
                  alt="Post attachment"
                  className="adm-post-preview-img"
                />
              )}
              <div className="adm-modal-actions">
                <button
                  type="button"
                  className="adm-mini-btn danger"
                  onClick={() => setActionModal({ type: 'remove_post', target: selectedPost })}
                >
                  Remove Post
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Action Modal */}
      {actionModal && (
        <div className="adm-modal-backdrop" onClick={() => !actionLoading && setActionModal(null)}>
          <div className="adm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="adm-modal-head">
              <h3>Confirm {formatActionLabel(actionModal.type.toUpperCase())}</h3>
              <button type="button" onClick={() => !actionLoading && setActionModal(null)}><CloseIcon fontSize="small" /></button>
            </div>
            <div className="adm-modal-body">
              <p>
                {actionModal.type === 'remove_post'
                  ? 'Provide a moderation reason to permanently remove this post:'
                  : `Confirm action on @${actionModal.target?.username || actionModal.target?.email}:`}
              </p>
              <textarea
                rows={3}
                className="adm-reason-input"
                placeholder={actionModal.type === 'remove_post' ? 'Reason (required)...' : 'Optional reason...'}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
              />
              <div className="adm-modal-actions">
                <button type="button" className="adm-btn-secondary" onClick={() => setActionModal(null)} disabled={actionLoading}>
                  Cancel
                </button>
                <button type="button" className="adm-btn-primary" onClick={handleConfirmAction} disabled={actionLoading}>
                  {actionLoading ? 'Processing...' : 'Confirm'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminDashboard;
