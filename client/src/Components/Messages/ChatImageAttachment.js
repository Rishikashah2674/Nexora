import React, { useState, useEffect, memo } from 'react';
import { fetchChatMediaBlob } from '../../api/MessageRequest';
import BrokenImageOutlinedIcon from '@mui/icons-material/BrokenImageOutlined';

/**
 * Fetches private conversation image media via authenticated Axios request (Bearer JWT)
 * and manages its temporary Blob object URL lifecycle cleanly.
 */
const ChatImageAttachment = ({ media, caption = '', senderLabel = 'participant', onPreview = null }) => {
  const [objectUrl, setObjectUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const mediaUrl = media?.url || '';

  useEffect(() => {
    let cancelled = false;
    let createdUrl = '';

    if (!mediaUrl) {
      setLoading(false);
      setError(true);
      return undefined;
    }

    setLoading(true);
    setError(false);

    fetchChatMediaBlob(mediaUrl)
      .then(({ data }) => {
        if (cancelled) return;
        if (data && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          createdUrl = URL.createObjectURL(data);
          setObjectUrl(createdUrl);
          setLoading(false);
        } else {
          setError(true);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (createdUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [mediaUrl]);

  if (loading) {
    return (
      <div className="messages-image-skeleton" role="status" aria-live="polite" aria-label="Loading image">
        <div className="messages-spinner" />
      </div>
    );
  }

  if (error || !objectUrl) {
    return (
      <div className="messages-image-error" role="status">
        <BrokenImageOutlinedIcon fontSize="small" />
        <span>Image unavailable</span>
      </div>
    );
  }

  const descriptiveAlt = caption
    ? `Image shared by ${senderLabel}: ${caption}`
    : `Image shared by ${senderLabel}`;

  return (
    <button
      type="button"
      className="messages-image-thumb-btn"
      onClick={() => onPreview && onPreview(objectUrl, media)}
      aria-label={`View full ${descriptiveAlt}`}
    >
      <img
        src={objectUrl}
        alt={descriptiveAlt}
        className="messages-bubble-image"
      />
    </button>
  );
};

export default memo(ChatImageAttachment);
