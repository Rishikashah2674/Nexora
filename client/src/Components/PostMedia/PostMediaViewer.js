import React, { useState, useEffect } from 'react';
import './PostMediaViewer.css';
import { resolveMediaUrl } from '../../utils/mediaUtils';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import ZoomOutMapIcon from '@mui/icons-material/ZoomOutMap';
import FavoriteIcon from '@mui/icons-material/Favorite';
import BrokenImageOutlinedIcon from '@mui/icons-material/BrokenImageOutlined';
import VideocamOffOutlinedIcon from '@mui/icons-material/VideocamOffOutlined';

const PostMediaViewer = ({
  media = [],
  desc = '',
  onDoubleClick = null,
  showHeartAnim = false,
  allowZoom = true,
  compact = false
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [failedMap, setFailedMap] = useState({});
  const [zoomOpen, setZoomOpen] = useState(false);

  const mediaSignature = (media || []).map((m) => m.filename).join('|');

  useEffect(() => {
    setActiveIndex(0);
    setFailedMap({});
  }, [mediaSignature]);

  useEffect(() => {
    if (!zoomOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setZoomOpen(false);
      } else if (e.key === 'ArrowLeft' && media.length > 1) {
        setActiveIndex((prev) => (prev - 1 + media.length) % media.length);
      } else if (e.key === 'ArrowRight' && media.length > 1) {
        setActiveIndex((prev) => (prev + 1) % media.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomOpen, media.length]);

  if (!Array.isArray(media) || media.length === 0) {
    return null;
  }

  const safeIndex = Math.min(activeIndex, media.length - 1);
  const currentItem = media[safeIndex];
  const currentUrl = resolveMediaUrl(currentItem);
  const isVideo = currentItem?.type === 'video';
  const hasFailed = Boolean(failedMap[safeIndex]);

  const markFailed = (idx) => {
    setFailedMap((prev) => ({ ...prev, [idx]: true }));
  };

  const handlePrev = (e) => {
    e.stopPropagation();
    setActiveIndex((prev) => (prev - 1 + media.length) % media.length);
  };

  const handleNext = (e) => {
    e.stopPropagation();
    setActiveIndex((prev) => (prev + 1) % media.length);
  };

  if (isVideo) {
    const inferredMime =
      currentItem.mimeType ||
      (/\.webm$/i.test(currentItem.filename || '') ? 'video/webm' : 'video/mp4');

    return (
      <div className={`pmv-container ${compact ? 'compact' : ''}`}>
        {hasFailed ? (
          <div className="pmv-fallback">
            <VideocamOffOutlinedIcon style={{ fontSize: 38 }} />
            <span>Video unavailable or unsupported format</span>
          </div>
        ) : (
          <video
            key={currentUrl}
            className="pmv-video"
            controls
            playsInline
            preload="metadata"
            onError={() => markFailed(safeIndex)}
          >
            <source src={currentUrl} type={inferredMime} />
            Your browser does not support HTML5 video playback.
          </video>
        )}
      </div>
    );
  }

  return (
    <>
      <div
        className={`pmv-container ${compact ? 'compact' : ''}`}
        onDoubleClick={onDoubleClick || undefined}
      >
        <div className="pmv-stage">
          {hasFailed ? (
            <div className="pmv-fallback">
              <BrokenImageOutlinedIcon style={{ fontSize: 38 }} />
              <span>Image file unavailable</span>
            </div>
          ) : (
            <img
              src={currentUrl}
              alt={desc ? `${desc} (${safeIndex + 1})` : `Post media ${safeIndex + 1}`}
              className="pmv-image"
              onError={() => markFailed(safeIndex)}
            />
          )}

          {showHeartAnim && (
            <div className="floating-heart">
              <FavoriteIcon style={{ fontSize: 90 }} />
            </div>
          )}

          {media.length > 1 && (
            <div className="pmv-counter-pill">
              {safeIndex + 1} / {media.length}
            </div>
          )}

          {allowZoom && !hasFailed && (
            <button
              type="button"
              className="pmv-zoom-btn"
              onClick={(e) => {
                e.stopPropagation();
                setZoomOpen(true);
              }}
              aria-label="View full size image"
              title="View full size"
            >
              <ZoomOutMapIcon fontSize="small" />
            </button>
          )}

          {media.length > 1 && (
            <>
              <button
                type="button"
                className="pmv-nav-btn prev"
                onClick={handlePrev}
                aria-label="Previous image"
              >
                <ChevronLeftIcon />
              </button>
              <button
                type="button"
                className="pmv-nav-btn next"
                onClick={handleNext}
                aria-label="Next image"
              >
                <ChevronRightIcon />
              </button>
            </>
          )}
        </div>

        {media.length > 1 && (
          <div className="pmv-thumbs-bar" onClick={(e) => e.stopPropagation()}>
            {media.map((item, idx) => (
              <button
                key={`${item.filename}-${idx}`}
                type="button"
                className={`pmv-thumb-btn ${idx === safeIndex ? 'active' : ''}`}
                onClick={() => setActiveIndex(idx)}
                aria-label={`View image ${idx + 1} of ${media.length}`}
              >
                {failedMap[idx] ? (
                  <BrokenImageOutlinedIcon fontSize="small" />
                ) : (
                  <img
                    src={resolveMediaUrl(item)}
                    alt={`Thumbnail ${idx + 1}`}
                    onError={() => markFailed(idx)}
                  />
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {zoomOpen && !hasFailed && (
        <div
          className="pmv-zoom-backdrop"
          onClick={() => setZoomOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Full size image viewer"
        >
          <button
            type="button"
            className="pmv-zoom-close"
            onClick={() => setZoomOpen(false)}
            aria-label="Close full size viewer"
          >
            <CloseIcon />
          </button>

          {media.length > 1 && (
            <button
              type="button"
              className="pmv-zoom-nav prev"
              onClick={handlePrev}
              aria-label="Previous image"
            >
              <ChevronLeftIcon fontSize="large" />
            </button>
          )}

          <div className="pmv-zoom-stage" onClick={(e) => e.stopPropagation()}>
            <img
              src={currentUrl}
              alt={desc || `Image ${safeIndex + 1}`}
              className="pmv-zoom-img"
            />
            {media.length > 1 && (
              <div className="pmv-zoom-caption">
                {safeIndex + 1} / {media.length}
              </div>
            )}
          </div>

          {media.length > 1 && (
            <button
              type="button"
              className="pmv-zoom-nav next"
              onClick={handleNext}
              aria-label="Next image"
            >
              <ChevronRightIcon fontSize="large" />
            </button>
          )}
        </div>
      )}
    </>
  );
};

export default PostMediaViewer;
