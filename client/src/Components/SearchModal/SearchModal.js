import React, { useState, useEffect, useRef } from 'react';
import './SearchModal.css';
import { useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { getAllUser } from '../../api/UserRequest';
import { openOrCreateConversation } from '../../actions/MessageAction';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { getPublicImagesBase } from '../../utils/mediaUtils';

const SearchModal = ({ isOpen, onClose, mode = 'profile' }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [openingUserId, setOpeningUserId] = useState(null);
  const [actionError, setActionError] = useState('');
  const openingInFlightRef = useRef(false);

  const navigate = useNavigate();
  const dispatch = useDispatch();
  const { user: currentUser } = useSelector((state) => state.authReducer.authData || {});
  const serverPublic = getPublicImagesBase();
  const isMessageMode = mode === 'message';

  useEffect(() => {
    if (isOpen) {
      setActionError('');
      setOpeningUserId(null);
      openingInFlightRef.current = false;
      setLoading(true);
      getAllUser()
        .then(({ data }) => {
          setUsers(data || []);
          setLoading(false);
        })
        .catch((err) => {
          console.error("Error fetching users for search:", err);
          setLoading(false);
        });
    } else {
      setActionError('');
      setOpeningUserId(null);
      openingInFlightRef.current = false;
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const filteredUsers = users.filter((u) => {
    if (isMessageMode && currentUser?._id && u._id === currentUser._id) {
      return false;
    }
    const query = searchTerm.toLowerCase();
    const fullName = `${u.firstname || ''} ${u.lastname || ''}`.toLowerCase();
    const username = (u.username || '').toLowerCase();
    const email = (u.email || '').toLowerCase();
    return fullName.includes(query) || username.includes(query) || email.includes(query);
  });

  const handleSelectUser = (userId) => {
    if (!userId || openingInFlightRef.current) return;
    if (isMessageMode) {
      handleMessageUser(null, userId);
      return;
    }
    navigate(`/profile/${userId}`);
    onClose();
  };

  const handleMessageUser = async (e, targetUserId) => {
    if (e) e.stopPropagation();
    if (!targetUserId || openingInFlightRef.current || openingUserId) return;

    openingInFlightRef.current = true;
    setOpeningUserId(targetUserId);
    setActionError('');

    try {
      const conv = await dispatch(openOrCreateConversation(targetUserId));
      if (conv?._id) {
        onClose();
        navigate(`/messages/${conv._id}`);
      } else {
        setActionError('Unable to open conversation. Please try again.');
      }
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        'Unable to start conversation with this user.';
      setActionError(msg);
    } finally {
      openingInFlightRef.current = false;
      setOpeningUserId(null);
    }
  };

  return (
    <div className="search-backdrop" onClick={onClose}>
      <div className="search-modal" onClick={(e) => e.stopPropagation()}>
        <div className="search-header">
          <h3>{isMessageMode ? 'New Message' : 'Search'}</h3>
          <button type="button" className="search-close-btn" onClick={onClose} aria-label="Close search">
            <CloseIcon />
          </button>
        </div>

        <div className="search-input-wrapper">
          <SearchIcon className="search-input-icon" />
          <input
            type="text"
            placeholder={isMessageMode ? 'Search people to message...' : 'Search users on Nexora...'}
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              if (actionError) setActionError('');
            }}
            autoFocus
          />
          {searchTerm && (
            <button
              type="button"
              className="search-clear-btn"
              onClick={() => setSearchTerm('')}
            >
              <CloseIcon style={{ fontSize: 16 }} />
            </button>
          )}
        </div>

        {actionError && (
          <div className="search-action-error" role="alert">
            {actionError}
          </div>
        )}

        <div className="search-results-list">
          {loading ? (
            <div className="search-loading">Searching Nexora...</div>
          ) : filteredUsers.length === 0 ? (
            <div className="search-empty">
              {searchTerm ? "No users found." : "Type a name to search users."}
            </div>
          ) : (
            filteredUsers.map((u) => {
              const isOpeningThisUser = openingUserId === u._id;
              return (
                <div
                  key={u._id}
                  className={`search-user-item ${isOpeningThisUser ? 'opening' : ''} ${openingUserId && !isOpeningThisUser ? 'disabled' : ''}`}
                  onClick={() => handleSelectUser(u._id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectUser(u._id);
                    }
                  }}
                >
                  <img
                    src={u.profilePicture ? serverPublic + u.profilePicture : serverPublic + "defaultProfile.png"}
                    alt={u.firstname}
                    className="search-user-avatar"
                    onError={(e) => {
                      e.target.onerror = null;
                      e.target.src = serverPublic + "defaultProfile.png";
                    }}
                  />
                  <div className="search-user-info">
                    <div className="search-user-name-row">
                      <span className="search-user-name">
                        {u.firstname} {u.lastname}
                      </span>
                      {u.username && (
                        <span className="search-user-handle">@{u.username}</span>
                      )}
                      {u.isPrivate && (
                        <LockOutlinedIcon
                          fontSize="inherit"
                          titleAccess="Private account"
                          aria-label="Private account"
                          style={{ fontSize: 13, color: 'var(--nex-secondary)' }}
                        />
                      )}
                    </div>
                    <span className="search-user-sub">
                      {isOpeningThisUser
                        ? 'Opening conversation...'
                        : u.isPrivateRestricted
                        ? 'Private account'
                        : (u.worksAt ? u.worksAt : (u.followers ? `${u.followers.length} followers` : "Nexora user"))}
                    </span>
                  </div>
                  {!isMessageMode && currentUser?._id && u._id !== currentUser._id && (
                    <button
                      type="button"
                      className="search-msg-btn"
                      onClick={(e) => handleMessageUser(e, u._id)}
                      disabled={Boolean(openingUserId)}
                      title="Send message"
                      aria-label={`Message ${u.firstname || 'user'}`}
                    >
                      <MailOutlineIcon fontSize="small" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export default SearchModal;
