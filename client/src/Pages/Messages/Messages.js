import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import './Messages.css';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import Sidebar from '../../Components/Navigation/Sidebar';
import TopNav from '../../Components/Navigation/TopNav';
import BottomNav from '../../Components/Navigation/BottomNav';
import CreatePostModal from '../../Components/CreatePostModal/CreatePostModal';
import SearchModal from '../../Components/SearchModal/SearchModal';
import ExploreModal from '../../Components/ExploreModal/ExploreModal';
import ChatImageAttachment from '../../Components/Messages/ChatImageAttachment';
import {
  fetchConversations,
  loadConversationDetails,
  selectConversation,
  fetchMessages,
  sendChatMessage,
  sendImageChatMessage,
  deleteChatMessage,
  markConversationAsRead
} from '../../actions/MessageAction';
import {
  joinConversationRoom,
  leaveConversationRoom,
  emitTypingStart,
  emitTypingStop
} from '../../services/socketClient';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_IMAGE_EXTENSIONS,
  MAX_IMAGE_SIZE_BYTES,
  formatFileSize
} from '../../utils/mediaUtils';

import SearchIcon from '@mui/icons-material/Search';
import SendIcon from '@mui/icons-material/Send';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import EditNoteOutlinedIcon from '@mui/icons-material/EditNoteOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import CloseIcon from '@mui/icons-material/Close';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';

const MAX_MESSAGE_LENGTH = 5000;
const MESSAGES_PAGE_SIZE = 25;

const formatShortActivity = (isoDate) => {
  if (!isoDate) return '';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));
  if (diffMins < 1) return 'Now';
  if (diffMins < 60) return `${diffMins}m`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

const formatBubbleTimestamp = (isoDate) => {
  if (!isoDate) return '';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const Messages = () => {
  const { conversationId: routeConvId } = useParams();
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const { user } = useSelector((state) => state.authReducer.authData || {});
  const {
    conversations = [],
    conversationsLoading = false,
    conversationsError = null,
    selectedConversationId = null,
    openError = null,
    messagesByConversationId = {},
    sending = false,
    sendError = null,
    uploadingImage = false,
    uploadProgress = 0,
    deletingMessageIds = {},
    deleteError = null,
    socketStatus = 'idle',
    onlineUserIds = {},
    typingByConversationId = {}
  } = useSelector((state) => state.messageReducer || {});

  const serverPublic = process.env.REACT_APP_PUBLIC_FOLDER || 'http://localhost:5000/images/';

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [searchModalMode, setSearchModalMode] = useState('profile');
  const [exploreModalOpen, setExploreModalOpen] = useState(false);

  const openGlobalSearch = () => {
    setSearchModalMode('profile');
    setSearchModalOpen(true);
  };

  const openMessageSearch = () => {
    setSearchModalMode('message');
    setSearchModalOpen(true);
  };
  const [inboxFilter, setInboxFilter] = useState('');
  const [draftText, setDraftText] = useState('');
  const [localError, setLocalError] = useState('');
  const [selectedImage, setSelectedImage] = useState(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [lightboxMedia, setLightboxMedia] = useState(null);
  const [newMessagesBelowCount, setNewMessagesBelowCount] = useState(0);

  const threadBodyRef = useRef(null);
  const messagesEndRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const scrollAnchorRef = useRef(null);
  const prevFirstMsgIdRef = useRef(null);
  const lastScrolledMsgIdRef = useRef(null);
  const lastFetchedConvRef = useRef(null);
  const lastMarkedReadKeyRef = useRef(null);
  const sendingInFlightRef = useRef(false);
  const draftInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const isTypingRef = useRef(false);

  const activeConvId = routeConvId || selectedConversationId || null;
  const activeConversation = conversations.find((c) => c._id === activeConvId) || null;
  const msgBucket = activeConvId ? messagesByConversationId[activeConvId] : null;
  const messages = useMemo(() => msgBucket?.items || [], [msgBucket?.items]);

  const stopLocalTyping = useCallback((convId) => {
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    if (isTypingRef.current && convId) {
      isTypingRef.current = false;
      emitTypingStop(convId);
    } else {
      isTypingRef.current = false;
    }
  }, []);

  const clearSelectedImage = useCallback(() => {
    setImagePreviewUrl((prev) => {
      if (prev && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(prev);
      }
      return '';
    });
    setSelectedImage(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  useEffect(() => {
    return () => {
      if (imagePreviewUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(imagePreviewUrl);
      }
    };
  }, [imagePreviewUrl]);

  useEffect(() => {
    setConfirmDeleteId(null);
    setLightboxMedia(null);
    setNewMessagesBelowCount(0);
    isNearBottomRef.current = true;
    scrollAnchorRef.current = null;
    prevFirstMsgIdRef.current = null;
    lastScrolledMsgIdRef.current = null;
    clearSelectedImage();
  }, [activeConvId, clearSelectedImage]);

  // Close open image lightbox cleanly if the viewed message is soft-deleted
  useEffect(() => {
    if (!lightboxMedia?.messageId) return;
    const viewed = messages.find((m) => m && String(m._id) === String(lightboxMedia.messageId));
    if (viewed?.isDeleted) {
      setLightboxMedia(null);
    }
  }, [messages, lightboxMedia]);

  useEffect(() => {
    if (!lightboxMedia) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setLightboxMedia(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [lightboxMedia]);

  // Load conversation inbox on mount
  useEffect(() => {
    if (user?._id) {
      dispatch(fetchConversations()).catch(() => {});
    }
  }, [user?._id, dispatch]);

  // Synchronize URL :conversationId -> Redux selection + load details/messages
  useEffect(() => {
    if (!user?._id) return;
    if (!routeConvId) {
      dispatch(selectConversation(null));
      return;
    }

    dispatch(selectConversation(routeConvId));

    const known = conversations.some((c) => c._id === routeConvId);
    if (!known) {
      dispatch(loadConversationDetails(routeConvId)).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeConvId, user?._id, dispatch]);

  // Fetch latest messages whenever a conversation becomes active (including navigating from a notification)
  useEffect(() => {
    setLocalError('');
    if (!user?._id || !activeConvId) {
      lastFetchedConvRef.current = null;
      return;
    }
    if (lastFetchedConvRef.current !== activeConvId && !msgBucket?.loading) {
      lastFetchedConvRef.current = activeConvId;
      dispatch(fetchMessages(activeConvId, { limit: MESSAGES_PAGE_SIZE })).catch(() => {});
    }
  }, [user?._id, activeConvId, msgBucket?.loading, dispatch]);

  // Join active conversation socket room and leave + clear typing on switch/unmount
  useEffect(() => {
    if (!user?._id || !activeConvId) return undefined;
    joinConversationRoom(activeConvId);
    return () => {
      stopLocalTyping(activeConvId);
      leaveConversationRoom(activeConvId);
    };
  }, [user?._id, activeConvId, stopLocalTyping]);

  // Mark incoming unread messages in the active conversation as read once viewed
  useEffect(() => {
    if (!user?._id || !activeConvId || msgBucket?.loading) return;
    const myId = String(user._id);
    const unreadIncomingIds = messages
      .filter((m) => m && String(m.senderId) !== myId && !m.readAt)
      .map((m) => m._id)
      .join(',');
    const unreadCount = activeConversation?.unreadCount || 0;
    if (!unreadIncomingIds && unreadCount <= 0) return;

    const readKey = `${activeConvId}:${unreadIncomingIds}:${unreadCount}`;
    if (lastMarkedReadKeyRef.current === readKey) return;
    lastMarkedReadKeyRef.current = readKey;

    dispatch(markConversationAsRead(activeConvId));
  }, [user?._id, activeConvId, messages, msgBucket?.loading, activeConversation?.unreadCount, dispatch]);

  // Preserve visual scroll anchor when prepending older messages
  useLayoutEffect(() => {
    const firstId = messages[0]?._id || null;
    const container = threadBodyRef.current;
    if (
      firstId &&
      prevFirstMsgIdRef.current &&
      firstId !== prevFirstMsgIdRef.current &&
      scrollAnchorRef.current &&
      container
    ) {
      const { prevScrollHeight, prevScrollTop } = scrollAnchorRef.current;
      const heightDiff = container.scrollHeight - prevScrollHeight;
      if (heightDiff > 0) {
        container.scrollTop = prevScrollTop + heightDiff;
      }
      scrollAnchorRef.current = null;
    }
    prevFirstMsgIdRef.current = firstId;
  }, [messages]);

  // Scroll to bottom only on initial open, own send, or when user is already near bottom
  useEffect(() => {
    if (!activeConvId || messages.length === 0) {
      lastScrolledMsgIdRef.current = null;
      setNewMessagesBelowCount(0);
      return;
    }
    const lastMsg = messages[messages.length - 1];
    const lastId = lastMsg?._id;
    if (lastId && lastId !== lastScrolledMsgIdRef.current) {
      const isInitialLoad = lastScrolledMsgIdRef.current === null;
      const isOwnMsg = Boolean(user?._id && String(lastMsg.senderId) === String(user._id));
      lastScrolledMsgIdRef.current = lastId;

      if (isInitialLoad || isNearBottomRef.current || isOwnMsg) {
        setNewMessagesBelowCount(0);
        isNearBottomRef.current = true;
        messagesEndRef.current?.scrollIntoView({
          behavior: isInitialLoad ? 'auto' : 'smooth',
          block: 'end'
        });
      } else {
        setNewMessagesBelowCount((prev) => prev + 1);
      }
    }
  }, [activeConvId, messages, user?._id]);

  const filteredConversations = conversations.filter((conv) => {
    const q = inboxFilter.trim().toLowerCase();
    if (!q) return true;
    const other = conv.otherParticipant || {};
    const name = `${other.firstname || ''} ${other.lastname || ''}`.toLowerCase();
    const username = (other.username || '').toLowerCase();
    const lastText = (conv.lastMessage?.text || '').toLowerCase();
    return name.includes(q) || username.includes(q) || lastText.includes(q);
  });

  const handleOpenConversation = (convId) => {
    dispatch(selectConversation(convId));
    navigate(`/messages/${convId}`);
  };

  const handleLoadOlder = useCallback(() => {
    if (!activeConvId || !msgBucket?.hasMore || msgBucket?.loadingOlder || !msgBucket?.nextCursor) {
      return;
    }
    if (threadBodyRef.current) {
      scrollAnchorRef.current = {
        prevScrollHeight: threadBodyRef.current.scrollHeight,
        prevScrollTop: threadBodyRef.current.scrollTop
      };
    }
    dispatch(
      fetchMessages(activeConvId, {
        limit: MESSAGES_PAGE_SIZE,
        cursor: msgBucket.nextCursor,
        appendOlder: true
      })
    ).catch(() => {
      scrollAnchorRef.current = null;
    });
  }, [activeConvId, msgBucket?.hasMore, msgBucket?.loadingOlder, msgBucket?.nextCursor, dispatch]);

  const handleThreadScroll = () => {
    const el = threadBodyRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= 100;
    isNearBottomRef.current = nearBottom;
    if (nearBottom && newMessagesBelowCount > 0) {
      setNewMessagesBelowCount(0);
    }
    if (
      el.scrollTop <= 48 &&
      msgBucket?.hasMore &&
      !msgBucket?.loadingOlder &&
      !msgBucket?.olderError
    ) {
      handleLoadOlder();
    }
  };

  const handleJumpToLatest = () => {
    isNearBottomRef.current = true;
    setNewMessagesBelowCount(0);
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  };

  const handleImagePick = (e) => {
    const file = e.target?.files?.[0];
    if (!file) return;

    const mime = (file.type || '').toLowerCase();
    const name = file.name || '';
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mime) || !ALLOWED_IMAGE_EXTENSIONS.test(name)) {
      clearSelectedImage();
      setLocalError('Unsupported image format. Please choose a JPG, JPEG, PNG, or WebP image.');
      return;
    }

    if (file.size > MAX_IMAGE_SIZE_BYTES) {
      clearSelectedImage();
      setLocalError(`"${file.name}" exceeds the 5 MB image size limit.`);
      return;
    }

    setLocalError('');
    setSelectedImage(file);
    setImagePreviewUrl((prev) => {
      if (prev && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(prev);
      }
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        return URL.createObjectURL(file);
      }
      return '';
    });
  };

  const handleSend = async (e) => {
    if (e) e.preventDefault();
    if (!activeConvId || sending || sendingInFlightRef.current) return;

    const trimmed = draftText.trim();
    if (!trimmed && !selectedImage) {
      setLocalError('Please enter a message or select an image before sending.');
      return;
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      setLocalError(`Message cannot exceed ${MAX_MESSAGE_LENGTH} characters.`);
      return;
    }

    sendingInFlightRef.current = true;
    setLocalError('');
    stopLocalTyping(activeConvId);
    try {
      if (selectedImage) {
        await dispatch(sendImageChatMessage(activeConvId, selectedImage, trimmed));
        clearSelectedImage();
      } else {
        await dispatch(sendChatMessage(activeConvId, trimmed));
      }
      setDraftText('');
      draftInputRef.current?.focus();
    } catch (_err) {
      // Preserve draftText/image and surface sendError from Redux
    } finally {
      sendingInFlightRef.current = false;
    }
  };

  const handleConfirmDeleteMessage = async (messageId) => {
    if (!messageId) return;
    setLocalError('');
    try {
      await dispatch(deleteChatMessage(messageId));
      setConfirmDeleteId(null);
    } catch (_err) {
      setConfirmDeleteId(null);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const renderParticipantMeta = (participant = {}) => {
    const isUnavailable = Boolean(participant.isUnavailable);
    const fullName = isUnavailable
      ? 'Unavailable User'
      : `${participant.firstname || ''} ${participant.lastname || ''}`.trim() || 'Nexora Member';
    const handle = !isUnavailable && participant.username ? `@${participant.username}` : '';
    const avatarSrc =
      !isUnavailable && participant.profilePicture
        ? serverPublic + participant.profilePicture
        : serverPublic + 'defaultProfile.png';
    return { isUnavailable, fullName, handle, avatarSrc };
  };

  const activeParticipant = renderParticipantMeta(activeConversation?.otherParticipant || {});
  const activePeerId = activeConversation?.otherParticipant?._id
    ? String(activeConversation.otherParticipant._id)
    : null;
  const isPeerOnline = Boolean(
    !activeParticipant.isUnavailable && activePeerId && onlineUserIds[activePeerId]
  );
  const isPeerTyping = Boolean(
    !activeParticipant.isUnavailable &&
      activeConvId &&
      activePeerId &&
      typingByConversationId?.[activeConvId]?.[activePeerId]
  );
  const activePeerFirstName =
    activeConversation?.otherParticipant?.firstname ||
    activeParticipant.fullName.split(' ')[0] ||
    'User';
  const isChatOpenMobile = Boolean(routeConvId);

  const getReceiptLabel = (msg) => {
    if (msg?.readAt) return 'Seen';
    if (msg?.deliveredAt) return 'Delivered';
    return 'Sent';
  };

  return (
    <div className="Messages-page-layout">
      <Sidebar
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={openGlobalSearch}
        onOpenExplore={() => setExploreModalOpen(true)}
      />

      <TopNav
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={openGlobalSearch}
      />

      <main className="Messages-main-container">
        <div className={`nex-card messages-shell ${isChatOpenMobile ? 'chat-active-mobile' : ''}`}>
          {/* Left Inbox Pane */}
          <aside className="messages-inbox-pane" aria-label="Conversations inbox">
            <div className="messages-inbox-header">
              <div className="messages-inbox-title-wrap">
                <h1>Messages</h1>
                {(socketStatus === 'connecting' || socketStatus === 'reconnecting' || socketStatus === 'error') && (
                  <span className={`messages-conn-status ${socketStatus}`} role="status" aria-live="polite">
                    {socketStatus === 'connecting'
                      ? 'Connecting...'
                      : socketStatus === 'reconnecting'
                      ? 'Reconnecting...'
                      : 'Connection lost'}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="nex-btn-secondary messages-new-btn"
                onClick={openMessageSearch}
                title="Start a new conversation"
              >
                <EditNoteOutlinedIcon fontSize="small" />
                <span>New</span>
              </button>
            </div>

            <div className="messages-filter-wrap">
              <SearchIcon className="messages-filter-icon" fontSize="small" />
              <input
                type="text"
                placeholder="Search conversations..."
                value={inboxFilter}
                onChange={(e) => setInboxFilter(e.target.value)}
                aria-label="Filter conversations"
              />
            </div>

            <div className="messages-inbox-list">
              {conversationsError && conversations.length > 0 && (
                <div className="messages-inline-error" role="alert">
                  <span>{conversationsError}</span>
                  <button
                    type="button"
                    className="nex-btn-secondary"
                    onClick={() => dispatch(fetchConversations()).catch(() => {})}
                  >
                    Retry
                  </button>
                </div>
              )}

              {conversationsLoading && conversations.length === 0 ? (
                <div className="messages-state-box" role="status" aria-live="polite">
                  <div className="messages-spinner" />
                  <span>Loading inbox...</span>
                </div>
              ) : conversationsError && conversations.length === 0 ? (
                <div className="messages-state-box error" role="alert">
                  <p>{conversationsError}</p>
                  <button
                    type="button"
                    className="nex-btn-secondary"
                    onClick={() => dispatch(fetchConversations()).catch(() => {})}
                  >
                    Retry
                  </button>
                </div>
              ) : filteredConversations.length === 0 ? (
                <div className="messages-state-box empty">
                  <ChatBubbleOutlineIcon style={{ fontSize: 36, opacity: 0.55 }} />
                  <p>
                    {inboxFilter.trim()
                      ? 'No conversations match your filter.'
                      : 'No conversations yet.'}
                  </p>
                  {!inboxFilter.trim() && (
                    <button
                      type="button"
                      className="nex-btn-primary"
                      onClick={openMessageSearch}
                    >
                      Find People to Message
                    </button>
                  )}
                </div>
              ) : (
                filteredConversations.map((conv) => {
                  const meta = renderParticipantMeta(conv.otherParticipant);
                  const peerId = conv.otherParticipant?._id ? String(conv.otherParticipant._id) : null;
                  const isRowOnline = Boolean(!meta.isUnavailable && peerId && onlineUserIds[peerId]);
                  const isRowTyping = Boolean(
                    !meta.isUnavailable &&
                      peerId &&
                      typingByConversationId?.[conv._id]?.[peerId]
                  );
                  const unreadCount = conv.unreadCount || 0;
                  const isActive = conv._id === activeConvId;
                  const lastText = conv.lastMessage?.text;
                  const sentByMe =
                    conv.lastMessage?.senderId &&
                    user?._id &&
                    conv.lastMessage.senderId.toString() === user._id.toString();

                  return (
                    <button
                      key={conv._id}
                      type="button"
                      className={`messages-conv-row ${isActive ? 'active' : ''}`}
                      onClick={() => handleOpenConversation(conv._id)}
                      aria-current={isActive ? 'true' : undefined}
                    >
                      <div className="messages-avatar-presence-wrap">
                        <img
                          src={meta.avatarSrc}
                          alt={meta.fullName}
                          className="messages-conv-avatar"
                          onError={(e) => {
                            e.target.onerror = null;
                            e.target.src = serverPublic + 'defaultProfile.png';
                          }}
                        />
                        {!meta.isUnavailable && (
                          <span
                            className={`messages-presence-dot ${isRowOnline ? 'online' : 'offline'}`}
                            title={isRowOnline ? 'Online' : 'Offline'}
                          />
                        )}
                      </div>
                      <div className="messages-conv-body">
                        <div className="messages-conv-top">
                          <span className="messages-conv-name-group">
                            <span className="messages-conv-name">{meta.fullName}</span>
                            {meta.handle && (
                              <span className="messages-conv-handle">{meta.handle}</span>
                            )}
                          </span>
                          <span className="messages-conv-time">
                            {formatShortActivity(conv.lastMessageAt)}
                          </span>
                        </div>
                        <div className="messages-conv-bottom">
                          <span className={`messages-conv-preview ${isRowTyping ? 'typing' : ''}`}>
                            {isRowTyping
                              ? 'Typing...'
                              : lastText
                              ? `${sentByMe ? 'You: ' : ''}${lastText}`
                              : meta.handle || 'Start chatting...'}
                          </span>
                          {unreadCount > 0 && (
                            <span className="messages-conv-unread-badge" aria-label={`${unreadCount} unread messages`}>
                              {unreadCount > 99 ? '99+' : unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Chat Thread Pane */}
          <section className="messages-chat-pane" aria-label="Active conversation">
            {!activeConvId ? (
              <div className="messages-chat-empty-shell">
                <div className="messages-empty-icon-circle">
                  <ChatBubbleOutlineIcon style={{ fontSize: 42 }} />
                </div>
                <h2>Your Nexora Messages</h2>
                <p>Select a conversation from the left or start a new one-to-one chat.</p>
                <button
                  type="button"
                  className="nex-btn-primary"
                  onClick={openMessageSearch}
                >
                  Start New Conversation
                </button>
              </div>
            ) : !conversationsLoading && !activeConversation && openError ? (
              <div className="messages-state-box error" role="alert">
                <p>{openError}</p>
                <button
                  type="button"
                  className="nex-btn-secondary"
                  onClick={() => navigate('/messages')}
                >
                  Back to Messages
                </button>
              </div>
            ) : (
              <>
                <header className="messages-chat-header">
                  <div className="messages-chat-header-left">
                    <button
                      type="button"
                      className="messages-mobile-back-btn"
                      onClick={() => navigate('/messages')}
                      aria-label="Back to inbox"
                    >
                      <ArrowBackIcon fontSize="small" />
                    </button>

                    <div className="messages-avatar-presence-wrap">
                      <img
                        src={activeParticipant.avatarSrc}
                        alt={activeParticipant.fullName}
                        className="messages-chat-avatar"
                        onError={(e) => {
                          e.target.onerror = null;
                          e.target.src = serverPublic + 'defaultProfile.png';
                        }}
                      />
                      {!activeParticipant.isUnavailable && (
                        <span
                          className={`messages-presence-dot ${isPeerOnline ? 'online' : 'offline'}`}
                          title={isPeerOnline ? 'Online' : 'Offline'}
                        />
                      )}
                    </div>

                    <div className="messages-chat-peer">
                      {!activeParticipant.isUnavailable && activeConversation?.otherParticipant?._id ? (
                        <Link
                          to={`/profile/${activeConversation.otherParticipant._id}`}
                          className="messages-peer-name-link"
                        >
                          {activeParticipant.fullName}
                        </Link>
                      ) : (
                        <span className="messages-peer-name-link unavailable">
                          {activeParticipant.fullName}
                        </span>
                      )}
                      <div className="messages-peer-subline">
                        {activeParticipant.handle && (
                          <span className="messages-peer-handle">{activeParticipant.handle}</span>
                        )}
                        {!activeParticipant.isUnavailable && (
                          <span className={`messages-peer-presence-text ${isPeerTyping ? 'typing' : isPeerOnline ? 'online' : 'offline'}`}>
                            {isPeerTyping ? 'Typing...' : isPeerOnline ? 'Online' : 'Offline'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </header>

                <div
                  ref={threadBodyRef}
                  className="messages-thread-body"
                  onScroll={handleThreadScroll}
                >
                  {msgBucket?.hasMore && (
                    <div className="messages-load-older-wrap">
                      <button
                        type="button"
                        className="nex-btn-secondary messages-load-older-btn"
                        onClick={handleLoadOlder}
                        disabled={msgBucket.loadingOlder}
                      >
                        {msgBucket.loadingOlder ? 'Loading older...' : 'Load Older Messages'}
                      </button>
                    </div>
                  )}

                  {msgBucket?.olderError && (
                    <div className="messages-inline-error" role="alert">
                      <span>{msgBucket.olderError}</span>
                      <button
                        type="button"
                        className="nex-btn-secondary"
                        onClick={handleLoadOlder}
                      >
                        Retry
                      </button>
                    </div>
                  )}

                  {msgBucket?.loading && messages.length === 0 ? (
                    <div className="messages-state-box" role="status" aria-live="polite">
                      <div className="messages-spinner" />
                      <span>Loading messages...</span>
                    </div>
                  ) : msgBucket?.error && messages.length === 0 ? (
                    <div className="messages-state-box error" role="alert">
                      <p>{msgBucket.error}</p>
                      <button
                        type="button"
                        className="nex-btn-secondary"
                        onClick={() =>
                          dispatch(fetchMessages(activeConvId, { limit: MESSAGES_PAGE_SIZE })).catch(() => {})
                        }
                      >
                        Retry
                      </button>
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="messages-state-box empty">
                      <span>No messages yet. Say hello to start the conversation!</span>
                    </div>
                  ) : (
                    <div className="messages-bubbles-stack">
                      {messages.map((msg) => {
                        const isMine = Boolean(
                          user?._id && msg.senderId && msg.senderId.toString() === user._id.toString()
                        );
                        const isDeleted = Boolean(msg.isDeleted);
                        const isDeleting = Boolean(deletingMessageIds[msg._id]);
                        const isConfirming = confirmDeleteId === msg._id;

                        return (
                          <div
                            key={msg._id}
                            className={`messages-bubble-row ${isMine ? 'mine' : 'theirs'}`}
                          >
                            {isMine && !isDeleted && (
                              <div className="messages-bubble-actions">
                                {isConfirming ? (
                                  <div className="messages-delete-confirm-pill" role="group" aria-label="Confirm delete message">
                                    <button
                                      type="button"
                                      className="messages-delete-confirm-yes"
                                      onClick={() => handleConfirmDeleteMessage(msg._id)}
                                      disabled={isDeleting}
                                    >
                                      {isDeleting ? 'Deleting...' : 'Delete'}
                                    </button>
                                    <button
                                      type="button"
                                      className="messages-delete-confirm-no"
                                      onClick={() => setConfirmDeleteId(null)}
                                      disabled={isDeleting}
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    className="messages-delete-trigger-btn"
                                    onClick={() => setConfirmDeleteId(msg._id)}
                                    aria-label="Delete message"
                                    title="Delete for everyone"
                                  >
                                    <DeleteOutlineIcon style={{ fontSize: 16 }} />
                                  </button>
                                )}
                              </div>
                            )}

                            <div className={`messages-bubble ${isMine ? 'mine' : 'theirs'} ${isDeleted ? 'deleted' : ''}`}>
                              {isDeleted ? (
                                <p className="messages-bubble-deleted-text">
                                  <BlockOutlinedIcon style={{ fontSize: 14 }} />
                                  <span>This message was deleted</span>
                                </p>
                              ) : (
                                <>
                                  {msg.messageType === 'image' && msg.media && (
                                    <ChatImageAttachment
                                      media={msg.media}
                                      caption={msg.content || ''}
                                      senderLabel={isMine ? 'you' : activeParticipant.fullName}
                                      onPreview={(src) =>
                                        setLightboxMedia({
                                          src,
                                          messageId: msg._id,
                                          caption: msg.content || '',
                                          filename: msg.media?.filename || 'Image'
                                        })
                                      }
                                    />
                                  )}
                                  {msg.content && (
                                    <p className="messages-bubble-text">{msg.content}</p>
                                  )}
                                </>
                              )}
                              <div className="messages-bubble-meta">
                                <span className="messages-bubble-time">
                                  {formatBubbleTimestamp(msg.createdAt)}
                                </span>
                                {isMine && !isDeleted && (
                                  <span className={`messages-receipt-label ${msg.readAt ? 'seen' : msg.deliveredAt ? 'delivered' : 'sent'}`}>
                                    {getReceiptLabel(msg)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      {isPeerTyping && (
                        <div className="messages-typing-indicator" role="status" aria-live="polite">
                          <span>{activePeerFirstName} is typing...</span>
                        </div>
                      )}
                      <div ref={messagesEndRef} />
                    </div>
                  )}
                </div>

                {newMessagesBelowCount > 0 && (
                  <div className="messages-jump-bottom-wrap">
                    <button
                      type="button"
                      className="messages-jump-bottom-btn"
                      onClick={handleJumpToLatest}
                      aria-label={`Jump to ${newMessagesBelowCount} new message${newMessagesBelowCount > 1 ? 's' : ''}`}
                    >
                      <KeyboardArrowDownIcon fontSize="small" />
                      <span>
                        {newMessagesBelowCount} new message{newMessagesBelowCount > 1 ? 's' : ''}
                      </span>
                    </button>
                  </div>
                )}

                {(localError || sendError || deleteError) && (
                  <div className="messages-send-error-banner" role="alert">
                    <ErrorOutlineIcon fontSize="small" />
                    <span>{localError || sendError || deleteError}</span>
                  </div>
                )}

                {selectedImage && (
                  <div className="messages-attachment-preview-bar">
                    <div className="messages-attachment-thumb-wrap">
                      {imagePreviewUrl ? (
                        <img
                          src={imagePreviewUrl}
                          alt="Selected attachment preview"
                          className="messages-attachment-thumb"
                        />
                      ) : (
                        <div className="messages-attachment-thumb placeholder">
                          <ImageOutlinedIcon fontSize="small" />
                        </div>
                      )}
                      <div className="messages-attachment-meta">
                        <span className="messages-attachment-name">{selectedImage.name}</span>
                        <span className="messages-attachment-size">
                          {uploadingImage
                            ? `Uploading ${uploadProgress}%...`
                            : formatFileSize(selectedImage.size)}
                        </span>
                      </div>
                    </div>

                    {uploadingImage ? (
                      <div className="messages-upload-progress-track" aria-label="Upload progress">
                        <div
                          className="messages-upload-progress-fill"
                          style={{ width: `${uploadProgress}%` }}
                        />
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="messages-attachment-cancel-btn"
                        onClick={clearSelectedImage}
                        aria-label="Remove selected image"
                        title="Remove image"
                      >
                        <CloseIcon fontSize="small" />
                      </button>
                    )}
                  </div>
                )}

                <form className="messages-composer" onSubmit={handleSend}>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    style={{ display: 'none' }}
                    onChange={handleImagePick}
                    aria-label="Choose image file"
                  />

                  <button
                    type="button"
                    className="messages-attach-btn"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={sending || activeParticipant.isUnavailable}
                    aria-label="Attach image"
                    title="Attach image (JPG, PNG, WebP up to 5 MB)"
                  >
                    <ImageOutlinedIcon fontSize="small" />
                  </button>

                  <textarea
                    ref={draftInputRef}
                    className="messages-composer-input"
                    placeholder={
                      activeParticipant.isUnavailable
                        ? 'This account is unavailable'
                        : selectedImage
                        ? 'Add a caption (optional)...'
                        : 'Type a message... (Enter to send, Shift+Enter for new line)'
                    }
                    value={draftText}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setDraftText(nextVal);
                      if (localError) setLocalError('');
                      if (!activeConvId) return;
                      if (nextVal.trim()) {
                        if (!isTypingRef.current) {
                          isTypingRef.current = true;
                          emitTypingStart(activeConvId);
                        }
                        if (typingTimeoutRef.current) {
                          clearTimeout(typingTimeoutRef.current);
                        }
                        typingTimeoutRef.current = setTimeout(() => {
                          stopLocalTyping(activeConvId);
                        }, 1800);
                      } else {
                        stopLocalTyping(activeConvId);
                      }
                    }}
                    onKeyDown={handleKeyDown}
                    maxLength={MAX_MESSAGE_LENGTH}
                    disabled={sending || activeParticipant.isUnavailable}
                    rows={1}
                  />

                  <button
                    type="submit"
                    className="nex-btn-primary messages-send-btn"
                    disabled={
                      sending ||
                      (!draftText.trim() && !selectedImage) ||
                      activeParticipant.isUnavailable
                    }
                    aria-label="Send message"
                  >
                    <SendIcon fontSize="small" />
                    <span>{uploadingImage ? 'Uploading...' : sending ? 'Sending...' : 'Send'}</span>
                  </button>
                </form>
              </>
            )}
          </section>
        </div>
      </main>

      <BottomNav
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={openGlobalSearch}
        onOpenExplore={() => setExploreModalOpen(true)}
      />

      <CreatePostModal isOpen={createModalOpen} onClose={() => setCreateModalOpen(false)} />
      <SearchModal
        isOpen={searchModalOpen}
        mode={searchModalMode}
        onClose={() => setSearchModalOpen(false)}
      />
      <ExploreModal isOpen={exploreModalOpen} onClose={() => setExploreModalOpen(false)} />

      {lightboxMedia && (
        <div
          className="messages-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          onClick={() => setLightboxMedia(null)}
        >
          <div className="messages-lightbox-content" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="messages-lightbox-close"
              onClick={() => setLightboxMedia(null)}
              aria-label="Close image preview"
            >
              <CloseIcon />
            </button>
            <img
              src={lightboxMedia.src}
              alt={lightboxMedia.filename || 'Chat image preview'}
              className="messages-lightbox-img"
            />
            {lightboxMedia.caption && (
              <p className="messages-lightbox-caption">{lightboxMedia.caption}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default Messages;
