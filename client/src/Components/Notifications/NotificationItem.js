import React from 'react';
import { resolveMediaUrl } from '../../utils/mediaUtils';
import FavoriteIcon from '@mui/icons-material/Favorite';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import ReplyIcon from '@mui/icons-material/Reply';
import PersonAddIcon from '@mui/icons-material/PersonAdd';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DoneIcon from '@mui/icons-material/Done';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import MailOutlineIcon from '@mui/icons-material/MailOutline';

export const formatNotificationTime = (isoDate) => {
  if (!isoDate) return 'Recently';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return 'Recently';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const getTypeBadge = (type) => {
  switch (type) {
    case 'like':
      return { icon: <FavoriteIcon style={{ fontSize: 13 }} />, className: 'type-like' };
    case 'comment':
      return { icon: <ChatBubbleOutlineIcon style={{ fontSize: 13 }} />, className: 'type-comment' };
    case 'reply':
      return { icon: <ReplyIcon style={{ fontSize: 13 }} />, className: 'type-reply' };
    case 'follow':
      return { icon: <PersonAddIcon style={{ fontSize: 13 }} />, className: 'type-follow' };
    case 'follow_request':
      return { icon: <PersonAddIcon style={{ fontSize: 13 }} />, className: 'type-follow' };
    case 'follow_request_accepted':
      return { icon: <PersonAddIcon style={{ fontSize: 13 }} />, className: 'type-follow' };
    case 'message':
      return { icon: <MailOutlineIcon style={{ fontSize: 13 }} />, className: 'type-message' };
    case 'story_like':
      return { icon: <FavoriteIcon style={{ fontSize: 13 }} />, className: 'type-like' };
    default:
      return { icon: <FavoriteIcon style={{ fontSize: 13 }} />, className: 'type-like' };
  }
};

const ACTION_TEXT_BY_TYPE = {
  like: 'liked your post.',
  comment: 'commented on your post.',
  reply: 'replied to your comment.',
  follow: 'started following you.',
  follow_request: 'requested to follow you.',
  follow_request_accepted: 'accepted your follow request.',
  message: 'sent you a message.',
  story_like: 'liked your story.'
};

export const getNotificationTargetRoute = (notification) => {
  if (!notification) return '/notifications';

  if (notification.type === 'story_like') {
    return '/home';
  }

  if (notification.type === 'follow_request') {
    return '/notifications';
  }

  if (notification.type === 'message') {
    return notification.conversationId
      ? `/messages/${notification.conversationId}`
      : '/messages';
  }

  if (notification.type === 'follow' || notification.type === 'follow_request_accepted') {
    if (!notification.sender?.isUnavailable && notification.senderId) {
      return `/profile/${notification.senderId}`;
    }
    return '/notifications';
  }

  if (notification.postId && !notification.isPostUnavailable) {
    return `/post/${notification.postId}`;
  }

  if (!notification.sender?.isUnavailable && notification.senderId) {
    return `/profile/${notification.senderId}`;
  }

  return '/notifications';
};

const NotificationItem = ({
  notification,
  onSelect,
  onMarkRead = null,
  onDelete = null,
  showControls = false,
  compact = false
}) => {
  const serverPublic = process.env.REACT_APP_PUBLIC_FOLDER || 'http://localhost:5000/images/';

  const sender = notification.sender || {};
  const isSenderUnavailable = Boolean(sender.isUnavailable);
  const senderName = isSenderUnavailable
    ? 'Unavailable User'
    : `${sender.firstname || ''} ${sender.lastname || ''}`.trim() || 'Nexora Member';
  const senderHandle = !isSenderUnavailable && sender.username ? `@${sender.username}` : '';

  const avatarSrc =
    !isSenderUnavailable && sender.profilePicture
      ? serverPublic + sender.profilePicture
      : serverPublic + 'defaultProfile.png';

  const typeBadge = getTypeBadge(notification.type);
  const actionDescription =
    notification.message && notification.message !== ACTION_TEXT_BY_TYPE[notification.type]
      ? notification.message
      : ACTION_TEXT_BY_TYPE[notification.type] || 'interacted with your account.';

  const leadMedia = notification.post?.leadMedia || null;

  return (
    <div
      role="button"
      tabIndex={0}
      className={`nex-notif-item ${!notification.isRead ? 'unread' : ''} ${compact ? 'compact' : ''}`}
      onClick={() => onSelect && onSelect(notification)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (onSelect) onSelect(notification);
        }
      }}
    >
      <div className="nex-notif-avatar-wrap">
        <img
          src={avatarSrc}
          alt={senderName}
          className="nex-notif-avatar"
          onError={(e) => {
            e.target.onerror = null;
            e.target.src = serverPublic + 'defaultProfile.png';
          }}
        />
        <span className={`nex-notif-type-dot ${typeBadge.className}`}>
          {typeBadge.icon}
        </span>
      </div>

      <div className="nex-notif-content">
        <p className="nex-notif-text">
          <strong className={isSenderUnavailable ? 'unavailable' : ''}>{senderName}</strong>
          {senderHandle && <span className="nex-notif-handle"> {senderHandle}</span>}{' '}
          <span>{actionDescription}</span>
        </p>

        <div className="nex-notif-meta">
          <span
            className="nex-notif-time"
            title={notification.createdAt ? new Date(notification.createdAt).toLocaleString() : ''}
          >
            {formatNotificationTime(notification.createdAt)}
          </span>
          {notification.isPostUnavailable && (
            <span className="nex-notif-unavailable-tag">• Post unavailable</span>
          )}
        </div>
      </div>

      {leadMedia && (
        <div className="nex-notif-thumb-wrap">
          {leadMedia.type === 'video' ? (
            <div className="nex-notif-video-thumb">
              <PlayCircleOutlineIcon fontSize="small" />
            </div>
          ) : (
            <img
              src={resolveMediaUrl(leadMedia)}
              alt="Related post preview"
              className="nex-notif-thumb-img"
              onError={(e) => {
                e.target.style.display = 'none';
              }}
            />
          )}
        </div>
      )}

      {!notification.isRead && <span className="nex-notif-unread-dot" aria-label="Unread" />}

      {showControls && (
        <div className="nex-notif-row-controls" onClick={(e) => e.stopPropagation()}>
          {!notification.isRead && onMarkRead && (
            <button
              type="button"
              className="nex-notif-row-btn"
              onClick={() => onMarkRead(notification._id)}
              title="Mark as read"
              aria-label="Mark notification as read"
            >
              <DoneIcon fontSize="small" />
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className="nex-notif-row-btn danger"
              onClick={() => onDelete(notification._id)}
              title="Delete notification"
              aria-label="Delete notification"
            >
              <DeleteOutlineIcon fontSize="small" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default NotificationItem;
