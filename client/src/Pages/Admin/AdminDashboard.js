import React, { useState, useEffect, useCallback } from 'react';
import './AdminDashboard.css';
import { Link, useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import Sidebar from '../../Components/Navigation/Sidebar';
import TopNav from '../../Components/Navigation/TopNav';
import BottomNav from '../../Components/Navigation/BottomNav';
import CreatePostModal from '../../Components/CreatePostModal/CreatePostModal';
import SearchModal from '../../Components/SearchModal/SearchModal';
import ExploreModal from '../../Components/ExploreModal/ExploreModal';
import * as AdminApi from '../../api/AdminRequest';

import AdminPanelSettingsOutlinedIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PersonOffOutlinedIcon from '@mui/icons-material/PersonOffOutlined';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import GppBadOutlinedIcon from '@mui/icons-material/GppBadOutlined';
import { getPublicImagesBase } from '../../utils/mediaUtils';

const STATUS_TABS = [
  { key: 'all', label: 'All Users' },
  { key: 'active', label: 'Active' },
  { key: 'deactivated', label: 'Deactivated' },
  { key: 'banned', label: 'Banned' }
];

const formatActionLabel = (action) => {
  switch (action) {
    case 'PROMOTE_ADMIN':
      return 'Promoted to Admin';
    case 'DEMOTE_ADMIN':
      return 'Demoted to Member';
    case 'BAN_USER':
      return 'Banned Account';
    case 'UNBAN_USER':
      return 'Unbanned Account';
    default:
      return action;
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

const AdminDashboard = () => {
  const navigate = useNavigate();
  const { user } = useSelector((state) => state.authReducer.authData || {});
  const adminSession = AdminApi.getAdminSession();
  const hasAdminAccess = Boolean(adminSession?.admin?.isAdmin === true || user?.isAdmin === true);
  const serverPublic = getPublicImagesBase();

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [exploreModalOpen, setExploreModalOpen] = useState(false);

  const [accessDenied, setAccessDenied] = useState(!hasAdminAccess);

  // Overview stats
  const [overview, setOverview] = useState({
    totalUsers: 0,
    activeUsers: 0,
    deactivatedUsers: 0,
    bannedUsers: 0,
    adminUsers: 0
  });

  // Users directory state
  const [users, setUsers] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 8, total: 0, totalPages: 1 });
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loadingUsers, setLoadingUsers] = useState(false);

  // Activity logs
  const [logs, setLogs] = useState([]);

  // Feedback alerts
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  // User Details Modal
  const [detailData, setDetailData] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Confirmation Action Modal ({ type: 'promote' | 'demote' | 'ban' | 'unban', user })
  const [actionModal, setActionModal] = useState(null);
  const [actionReason, setActionReason] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPagination((prev) => ({ ...prev, page: 1 }));
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchOverviewAndLogs = useCallback(async () => {
    if (!hasAdminAccess) {
      setAccessDenied(true);
      return;
    }
    try {
      const [ovRes, logRes] = await Promise.all([
        AdminApi.getAdminOverview(),
        AdminApi.getAdminLogs(15)
      ]);
      if (ovRes?.data) setOverview(ovRes.data);
      if (Array.isArray(logRes?.data?.logs)) setLogs(logRes.data.logs);
    } catch (err) {
      if (err?.response?.status === 403) {
        setAccessDenied(true);
      } else {
        console.error('Error loading admin overview/logs:', err);
      }
    }
  }, [user?.isAdmin]);

  const fetchUsers = useCallback(
    async (pageNumber = pagination.page) => {
      if (!hasAdminAccess) {
        setAccessDenied(true);
        return;
      }
      setLoadingUsers(true);
      try {
        const { data } = await AdminApi.getAdminUsers({
          page: pageNumber,
          limit: pagination.limit,
          search: debouncedSearch,
          status: statusFilter
        });
        setUsers(Array.isArray(data?.users) ? data.users : []);
        if (data?.pagination) setPagination(data.pagination);
      } catch (err) {
        if (err?.response?.status === 403) {
          setAccessDenied(true);
        } else {
          setFeedback({
            type: 'error',
            text: err?.response?.data?.message || 'Failed to load user directory.'
          });
        }
      } finally {
        setLoadingUsers(false);
      }
    },
    [user?.isAdmin, pagination.page, pagination.limit, debouncedSearch, statusFilter]
  );

  useEffect(() => {
    if (hasAdminAccess) {
      setAccessDenied(false);
      fetchOverviewAndLogs();
    } else {
      setAccessDenied(true);
    }
  }, [hasAdminAccess, fetchOverviewAndLogs]);

  const handleAdminLogout = () => {
    AdminApi.clearAdminSession();
    navigate('/admin/login', { replace: true });
  };

  useEffect(() => {
    if (user?.isAdmin === true) {
      fetchUsers(pagination.page);
    }
  }, [user?.isAdmin, pagination.page, debouncedSearch, statusFilter, fetchUsers]);

  const handleOpenDetails = async (targetUser) => {
    setLoadingDetail(true);
    setDetailData({ user: targetUser, recentLogs: [] });
    try {
      const { data } = await AdminApi.getAdminUserDetails(targetUser._id);
      setDetailData(data);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.response?.data?.message || 'Could not load user details.'
      });
    } finally {
      setLoadingDetail(false);
    }
  };

  const openActionConfirm = (type, targetUser) => {
    setActionReason('');
    setActionModal({ type, user: targetUser });
    setFeedback({ type: '', text: '' });
  };

  const handleConfirmAction = async (e) => {
    e.preventDefault();
    if (!actionModal) return;

    const { type, user: targetUser } = actionModal;
    if (type === 'ban' && actionReason.trim().length < 3) {
      return;
    }

    setActionLoading(true);
    setFeedback({ type: '', text: '' });

    try {
      let response;
      if (type === 'promote') {
        response = await AdminApi.updateUserRole(targetUser._id, true, actionReason.trim());
      } else if (type === 'demote') {
        response = await AdminApi.updateUserRole(targetUser._id, false, actionReason.trim());
      } else if (type === 'ban') {
        response = await AdminApi.banUser(targetUser._id, actionReason.trim());
      } else if (type === 'unban') {
        response = await AdminApi.unbanUser(targetUser._id, actionReason.trim());
      }

      setFeedback({
        type: 'success',
        text: response?.data?.message || 'Action completed successfully.'
      });
      setActionModal(null);
      setActionReason('');

      // Refresh dashboard data immediately after action
      await Promise.all([fetchOverviewAndLogs(), fetchUsers(pagination.page)]);
      if (detailData?.user?._id === targetUser._id) {
        const refreshed = await AdminApi.getAdminUserDetails(targetUser._id);
        setDetailData(refreshed.data);
      }
    } catch (err) {
      if (err?.response?.status === 403) {
        setAccessDenied(true);
        setActionModal(null);
      } else {
        setFeedback({
          type: 'error',
          text: err?.response?.data?.message || 'Unable to complete moderation action.'
        });
        setActionModal(null);
      }
    } finally {
      setActionLoading(false);
    }
  };

  const renderStatusBadges = (u) => {
    return (
      <div className="admin-status-badges">
        {!u.isBanned && !u.isDeactivated && (
          <span className="admin-pill status-active">Active</span>
        )}
        {u.isDeactivated && (
          <span className="admin-pill status-deactivated">Deactivated</span>
        )}
        {u.isBanned && (
          <span className="admin-pill status-banned">Banned</span>
        )}
      </div>
    );
  };

  return (
    <div className="Admin-page-layout">
      <Sidebar
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={() => setSearchModalOpen(true)}
        onOpenExplore={() => setExploreModalOpen(true)}
      />

      <TopNav
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={() => setSearchModalOpen(true)}
      />

      <main className="Admin-main-container">
        {accessDenied ? (
          <div className="Admin-content-wrap">
            <div className="nex-card admin-access-denied">
              <div className="denied-icon-circle">
                <GppBadOutlinedIcon style={{ fontSize: 44 }} />
              </div>
              <h1>Access Denied (403)</h1>
              <p>
                This area is restricted to verified Nexora administrators. Your current account does not
                have administrative privileges.
              </p>
              <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
                <Link to="/admin/login" className="nex-btn-primary">
                  Admin Login
                </Link>
                <Link to="/home" className="nex-btn-secondary">
                  Return to Home Feed
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <div className="Admin-content-wrap">
            {/* Header */}
            <header className="admin-header">
              <div>
                <div className="admin-eyebrow">
                  <AdminPanelSettingsOutlinedIcon fontSize="small" />
                  <span>Governance Console</span>
                </div>
                <h1 className="admin-title">Admin Dashboard</h1>
                <p className="admin-subtitle">
                  Monitor platform health, manage member roles, enforce account moderation, and review audit activity.
                </p>
              </div>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <Link to="/settings" className="nex-btn-secondary">
                  Account Settings
                </Link>
                <button
                  type="button"
                  className="nex-btn-secondary"
                  onClick={handleAdminLogout}
                >
                  Admin Logout
                </button>
              </div>
            </header>

            {feedback.text && (
              <div className={`admin-alert ${feedback.type}`}>
                {feedback.type === 'success' ? (
                  <CheckCircleOutlineIcon fontSize="small" />
                ) : (
                  <ErrorOutlineIcon fontSize="small" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            {/* 1. Overview Stats */}
            <section className="admin-overview-grid" aria-label="Platform Overview">
              <div className="nex-card admin-stat-card">
                <div className="stat-icon-box primary">
                  <PeopleOutlineIcon />
                </div>
                <div>
                  <span className="stat-label">Total Users</span>
                  <div className="stat-value">{overview.totalUsers}</div>
                </div>
              </div>

              <div className="nex-card admin-stat-card">
                <div className="stat-icon-box success">
                  <CheckCircleOutlineIcon />
                </div>
                <div>
                  <span className="stat-label">Active Users</span>
                  <div className="stat-value">{overview.activeUsers}</div>
                </div>
              </div>

              <div className="nex-card admin-stat-card">
                <div className="stat-icon-box warning">
                  <PersonOffOutlinedIcon />
                </div>
                <div>
                  <span className="stat-label">Deactivated</span>
                  <div className="stat-value">{overview.deactivatedUsers}</div>
                </div>
              </div>

              <div className="nex-card admin-stat-card">
                <div className="stat-icon-box danger">
                  <BlockOutlinedIcon />
                </div>
                <div>
                  <span className="stat-label">Banned Users</span>
                  <div className="stat-value">{overview.bannedUsers}</div>
                </div>
              </div>

              <div className="nex-card admin-stat-card">
                <div className="stat-icon-box cyan">
                  <VerifiedUserOutlinedIcon />
                </div>
                <div>
                  <span className="stat-label">Administrators</span>
                  <div className="stat-value">{overview.adminUsers}</div>
                </div>
              </div>
            </section>

            {/* 2. User Management */}
            <section className="nex-card admin-directory-card" aria-labelledby="directory-heading">
              <div className="directory-toolbar">
                <div>
                  <h2 id="directory-heading" className="section-title">User Management</h2>
                  <p className="section-subtitle">
                    {pagination.total} {pagination.total === 1 ? 'account' : 'accounts'} matching current filters
                  </p>
                </div>

                <div className="directory-controls">
                  <div className="admin-search-wrap">
                    <SearchIcon className="admin-search-icon" fontSize="small" />
                    <input
                      type="text"
                      className="nex-input admin-search-input"
                      placeholder="Search username, name, or email..."
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                    />
                  </div>

                  <div className="admin-filter-pills" role="tablist" aria-label="Filter users by status">
                    {STATUS_TABS.map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        aria-selected={statusFilter === tab.key}
                        className={`filter-pill ${statusFilter === tab.key ? 'active' : ''}`}
                        onClick={() => {
                          setStatusFilter(tab.key);
                          setPagination((prev) => ({ ...prev, page: 1 }));
                        }}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {loadingUsers ? (
                <div className="admin-loading-state">Loading user records...</div>
              ) : users.length === 0 ? (
                <div className="admin-empty-state">No users found for this search or filter.</div>
              ) : (
                <div className="admin-table-wrap">
                  <table className="admin-users-table">
                    <thead>
                      <tr>
                        <th>User</th>
                        <th>Email</th>
                        <th>Role</th>
                        <th>Status</th>
                        <th style={{ textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((u) => {
                        const avatarSrc = u.profilePicture
                          ? serverPublic + u.profilePicture
                          : serverPublic + 'defaultProfile.png';
                        const isSelf = u._id === user?._id;
                        return (
                          <tr key={u._id}>
                            <td>
                              <div className="admin-user-cell">
                                <img
                                  src={avatarSrc}
                                  alt={u.firstname}
                                  className="admin-user-avatar"
                                  onError={(e) => {
                                    e.target.onerror = null;
                                    e.target.src = serverPublic + 'defaultProfile.png';
                                  }}
                                />
                                <div className="admin-user-meta">
                                  <span className="admin-user-name">
                                    {u.firstname} {u.lastname}
                                    {isSelf && <span className="you-tag">You</span>}
                                  </span>
                                  <span className="admin-user-handle">
                                    {u.username ? `@${u.username}` : 'Legacy account'}
                                  </span>
                                </div>
                              </div>
                            </td>
                            <td className="admin-email-cell">{u.email}</td>
                            <td>
                              <span className={`admin-pill ${u.isAdmin ? 'role-admin' : 'role-member'}`}>
                                {u.isAdmin ? 'Admin' : 'Member'}
                              </span>
                            </td>
                            <td>{renderStatusBadges(u)}</td>
                            <td>
                              <div className="admin-row-actions">
                                <button
                                  type="button"
                                  className="action-btn-icon"
                                  title="View Details"
                                  onClick={() => handleOpenDetails(u)}
                                >
                                  <VisibilityOutlinedIcon fontSize="small" />
                                </button>

                                {u.isAdmin ? (
                                  <button
                                    type="button"
                                    className="action-btn secondary"
                                    onClick={() => openActionConfirm('demote', u)}
                                  >
                                    Demote
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="action-btn primary"
                                    onClick={() => openActionConfirm('promote', u)}
                                  >
                                    Make Admin
                                  </button>
                                )}

                                {u.isBanned ? (
                                  <button
                                    type="button"
                                    className="action-btn success"
                                    onClick={() => openActionConfirm('unban', u)}
                                  >
                                    Unban
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="action-btn danger"
                                    disabled={isSelf}
                                    title={isSelf ? 'Cannot ban yourself' : 'Ban User'}
                                    onClick={() => openActionConfirm('ban', u)}
                                  >
                                    Ban
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Pagination Controls */}
              <div className="admin-pagination">
                <span className="pagination-info">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <div className="pagination-buttons">
                  <button
                    type="button"
                    className="nex-btn-secondary page-btn"
                    disabled={pagination.page <= 1 || loadingUsers}
                    onClick={() => setPagination((p) => ({ ...p, page: Math.max(1, p.page - 1) }))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="nex-btn-secondary page-btn"
                    disabled={pagination.page >= pagination.totalPages || loadingUsers}
                    onClick={() =>
                      setPagination((p) => ({ ...p, page: Math.min(p.totalPages, p.page + 1) }))
                    }
                  >
                    Next
                  </button>
                </div>
              </div>
            </section>

            {/* 3. Recent Admin Activity Log */}
            <section className="nex-card admin-logs-card" aria-labelledby="audit-heading">
              <div className="logs-header">
                <HistoryOutlinedIcon fontSize="small" />
                <h2 id="audit-heading" className="section-title">Recent Moderation & Role Activity</h2>
              </div>

              {logs.length === 0 ? (
                <p className="admin-empty-state" style={{ padding: '20px 0' }}>
                  No administrative actions have been recorded yet.
                </p>
              ) : (
                <div className="admin-logs-list">
                  {logs.map((entry) => (
                    <div key={entry._id} className="admin-log-item">
                      <div className="log-main">
                        <span className={`admin-pill log-${entry.action.toLowerCase()}`}>
                          {formatActionLabel(entry.action)}
                        </span>
                        <span className="log-summary">
                          <strong>@{entry.adminUsername || entry.adminId}</strong> acted on{' '}
                          <strong>@{entry.targetUsername || entry.targetUserId}</strong>
                        </span>
                        {entry.reason && <span className="log-reason">Reason: “{entry.reason}”</span>}
                      </div>
                      <span className="log-time">{formatDateTime(entry.createdAt)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {/* User Details Modal */}
      {detailData && (
        <div className="admin-modal-backdrop" onClick={() => setDetailData(null)}>
          <div className="admin-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="admin-modal-header">
              <h3>Account Details</h3>
              <button type="button" className="admin-modal-close" onClick={() => setDetailData(null)}>
                <CloseIcon fontSize="small" />
              </button>
            </div>
            <div className="admin-modal-body">
              <div className="detail-identity-row">
                <img
                  src={
                    detailData.user.profilePicture
                      ? serverPublic + detailData.user.profilePicture
                      : serverPublic + 'defaultProfile.png'
                  }
                  alt={detailData.user.firstname}
                  className="detail-avatar"
                  onError={(e) => {
                    e.target.onerror = null;
                    e.target.src = serverPublic + 'defaultProfile.png';
                  }}
                />
                <div>
                  <h4 className="detail-name">
                    {detailData.user.firstname} {detailData.user.lastname}
                  </h4>
                  <div className="detail-handle">
                    {detailData.user.username ? `@${detailData.user.username}` : 'No username set'}
                  </div>
                  <div style={{ marginTop: 6 }}>{renderStatusBadges(detailData.user)}</div>
                </div>
              </div>

              <div className="detail-grid">
                <div className="detail-field">
                  <span className="df-label">Email</span>
                  <span className="df-value">{detailData.user.email}</span>
                </div>
                <div className="detail-field">
                  <span className="df-label">Role</span>
                  <span className="df-value">{detailData.user.isAdmin ? 'Administrator' : 'Standard Member'}</span>
                </div>
                <div className="detail-field">
                  <span className="df-label">Privacy</span>
                  <span className="df-value">{detailData.user.isPrivate ? 'Private' : 'Public'}</span>
                </div>
                <div className="detail-field">
                  <span className="df-label">Joined</span>
                  <span className="df-value">{formatDate(detailData.user.createdAt)}</span>
                </div>
                <div className="detail-field">
                  <span className="df-label">Followers / Following</span>
                  <span className="df-value">
                    {detailData.user.followersCount ?? 0} / {detailData.user.followingCount ?? 0}
                  </span>
                </div>
                <div className="detail-field">
                  <span className="df-label">Deactivated</span>
                  <span className="df-value">
                    {detailData.user.isDeactivated
                      ? `Yes (${formatDate(detailData.user.deactivatedAt)})`
                      : 'No'}
                  </span>
                </div>
              </div>

              {detailData.user.isBanned && (
                <div className="detail-ban-box">
                  <strong>Banned Account</strong>
                  <div>Banned On: {formatDateTime(detailData.user.bannedAt)}</div>
                  <div>Reason: {detailData.user.banReason || 'No reason recorded'}</div>
                </div>
              )}

              <div className="detail-logs-section">
                <h5>Account Audit History</h5>
                {loadingDetail ? (
                  <p className="admin-empty-state">Loading history...</p>
                ) : !detailData.recentLogs || detailData.recentLogs.length === 0 ? (
                  <p className="admin-empty-state" style={{ padding: '10px 0' }}>
                    No prior moderation events for this user.
                  </p>
                ) : (
                  <div className="detail-logs-list">
                    {detailData.recentLogs.map((log) => (
                      <div key={log._id} className="detail-log-row">
                        <span>{formatActionLabel(log.action)}</span>
                        {log.reason && <span className="dl-reason">({log.reason})</span>}
                        <span className="dl-date">{formatDateTime(log.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Action Modal */}
      {actionModal && (
        <div className="admin-modal-backdrop" onClick={() => !actionLoading && setActionModal(null)}>
          <div className="admin-modal-card confirm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="admin-modal-header">
              <h3>
                {actionModal.type === 'promote' && 'Promote to Administrator'}
                {actionModal.type === 'demote' && 'Demote Administrator'}
                {actionModal.type === 'ban' && 'Ban User Account'}
                {actionModal.type === 'unban' && 'Unban User Account'}
              </h3>
              <button
                type="button"
                className="admin-modal-close"
                disabled={actionLoading}
                onClick={() => setActionModal(null)}
              >
                <CloseIcon fontSize="small" />
              </button>
            </div>

            <form className="admin-modal-body" onSubmit={handleConfirmAction}>
              <p className="confirm-text">
                {actionModal.type === 'promote' &&
                  `Grant full administrator privileges to @${actionModal.user.username || actionModal.user.firstname}?`}
                {actionModal.type === 'demote' &&
                  `Revoke administrator privileges from @${actionModal.user.username || actionModal.user.firstname}? The last active administrator cannot be demoted.`}
                {actionModal.type === 'ban' &&
                  `Ban @${actionModal.user.username || actionModal.user.firstname}? They will immediately lose access, be prevented from logging in, and their account will be hidden without deleting records.`}
                {actionModal.type === 'unban' &&
                  `Lift the ban for @${actionModal.user.username || actionModal.user.firstname}? If the account was also deactivated by the user, it will remain deactivated.`}
              </p>

              <div className="confirm-field">
                <label className="settings-label">
                  {actionModal.type === 'ban' ? 'Ban Reason (Required)' : 'Audit Note (Optional)'}
                </label>
                <textarea
                  className="nex-input admin-textarea"
                  rows="3"
                  placeholder={
                    actionModal.type === 'ban'
                      ? 'Specify policy violation or reason for ban...'
                      : 'Optional note for the audit log...'
                  }
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  required={actionModal.type === 'ban'}
                />
              </div>

              <div className="confirm-actions">
                <button
                  type="button"
                  className="nex-btn-secondary"
                  disabled={actionLoading}
                  onClick={() => setActionModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={actionModal.type === 'ban' || actionModal.type === 'demote' ? 'nex-btn-danger' : 'nex-btn-primary'}
                  disabled={actionLoading || (actionModal.type === 'ban' && actionReason.trim().length < 3)}
                >
                  {actionLoading ? 'Processing...' : 'Confirm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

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

export default AdminDashboard;
