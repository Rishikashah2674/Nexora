import React, { useEffect, useState, useMemo } from 'react';
import './Posts.css';
import Post from '../Post/Post';
import { useDispatch, useSelector } from 'react-redux';
import { getTimelinePosts } from '../../actions/PostAction';
import { fetchActiveStories } from '../../actions/StoryAction';
import { useParams } from 'react-router-dom';
import PhotoCameraOutlinedIcon from '@mui/icons-material/PhotoCameraOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';

const FEED_PAGE_SIZE = 10;

const Posts = ({ onOpenCreate, onOpenSearch }) => {
  const params = useParams();
  const dispatch = useDispatch();
  const { user } = useSelector((state) => state.authReducer.authData || {});
  const {
    posts: rawPosts,
    loading,
    loadingMore,
    hasMore,
    nextCursor,
    feedError,
    feedMoreError
  } = useSelector((state) => state.postReducer);

  const [refreshing, setRefreshing] = useState(false);

  const followingList = useMemo(
    () => (Array.isArray(user?.following) ? user.following.map(String) : []),
    [user?.following]
  );
  const followingKey = followingList.join(',');

  useEffect(() => {
    if (user?._id) {
      dispatch(getTimelinePosts(user._id, { limit: FEED_PAGE_SIZE }));
    }
  }, [user?._id, followingKey, dispatch]);

  const handleRefreshFeed = async () => {
    if (!user?._id || refreshing || loading) return;
    setRefreshing(true);
    try {
      await Promise.allSettled([
        dispatch(getTimelinePosts(user._id, { limit: FEED_PAGE_SIZE })),
        dispatch(fetchActiveStories({ scope: 'following' }))
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  let posts = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const p of rawPosts || []) {
      if (p && p._id) {
        const key = String(p._id);
        if (seen.has(key)) continue;
        seen.add(key);
      }
      list.push(p);
    }
    return list;
  }, [rawPosts]);

  if (params.id) {
    posts = posts.filter((post) => post.userId === params.id);
  }

  const handleLoadMore = () => {
    if (!user?._id || loadingMore || !hasMore || !nextCursor) return;
    dispatch(
      getTimelinePosts(user._id, {
        limit: FEED_PAGE_SIZE,
        cursor: nextCursor,
        append: true
      })
    );
  };

  if (loading && posts.length === 0) {
    return (
      <div className="posts-skeleton-feed" aria-label="Loading posts">
        {[1, 2].map((n) => (
          <div key={n} className="post-skeleton-card">
            <div className="skeleton-header">
              <div className="skeleton-circle"></div>
              <div className="skeleton-line-wrap">
                <div className="skeleton-line short"></div>
                <div className="skeleton-line tiny"></div>
              </div>
            </div>
            <div className="skeleton-media"></div>
            <div className="skeleton-footer">
              <div className="skeleton-line full"></div>
              <div className="skeleton-line medium"></div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (feedError && posts.length === 0) {
    return (
      <div className="posts-empty-state">
        <h3 className="empty-title">Could Not Load Feed</h3>
        <p className="empty-subtitle">{feedError}</p>
        <button
          type="button"
          className="nex-btn-primary"
          onClick={handleRefreshFeed}
          style={{ marginTop: 14 }}
        >
          Retry
        </button>
      </div>
    );
  }

  if (posts.length === 0) {
    const isNotFollowingAnyone = !params.id && followingList.length === 0;
    return (
      <div className="posts-empty-state">
        <div className="empty-icon-circle">
          <PhotoCameraOutlinedIcon style={{ fontSize: 44 }} />
        </div>
        <h3 className="empty-title">
          {isNotFollowingAnyone ? 'Your Following Feed is Empty' : 'No Posts Yet'}
        </h3>
        <p className="empty-subtitle">
          {params.id
            ? "This user hasn't posted anything yet."
            : isNotFollowingAnyone
            ? "Follow creators and friends to see their latest posts and stories here, or share your first post."
            : "Posts shared by you and the accounts you follow will appear here."}
        </p>
        {!params.id && (
          <div className="empty-state-actions">
            {isNotFollowingAnyone && onOpenSearch && (
              <button
                type="button"
                className="nex-btn-primary"
                onClick={onOpenSearch}
              >
                <SearchIcon fontSize="small" />
                <span>Find People</span>
              </button>
            )}
            {onOpenCreate && (
              <button
                type="button"
                className={isNotFollowingAnyone && onOpenSearch ? 'nex-btn-secondary' : 'nex-btn-primary'}
                onClick={onOpenCreate}
              >
                Share your first post
              </button>
            )}
            <button
              type="button"
              className="nex-btn-secondary feed-refresh-btn"
              onClick={handleRefreshFeed}
              disabled={refreshing || loading}
              aria-label="Refresh feed"
            >
              <RefreshIcon fontSize="small" />
              <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="Posts">
      {!params.id && (
        <div className="feed-toolbar">
          <div className="feed-toolbar-copy">
            <span className="feed-toolbar-title">Following Feed</span>
            <span className="feed-toolbar-sub">Newest posts from you & people you follow</span>
          </div>
          <button
            type="button"
            className="nex-btn-secondary feed-refresh-btn"
            onClick={handleRefreshFeed}
            disabled={refreshing || loading}
            aria-label="Refresh feed"
          >
            <RefreshIcon fontSize="small" className={refreshing ? 'spinning' : ''} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      )}

      {posts.map((post, id) => (
        <Post data={post} key={post._id || id} id={id} />
      ))}

      {/* Incremental Pagination Controls */}
      {!params.id && (
        <div className="feed-pagination-footer">
          {feedMoreError && (
            <div className="feed-more-error" role="alert">
              <span>{feedMoreError}</span>
              <button
                type="button"
                className="nex-btn-secondary feed-retry-btn"
                onClick={handleLoadMore}
                disabled={loadingMore}
              >
                Retry
              </button>
            </div>
          )}

          {loadingMore ? (
            <div className="feed-loading-more">
              <span className="feed-spinner" />
              <span>Loading more posts...</span>
            </div>
          ) : hasMore ? (
            <button
              type="button"
              className="nex-btn-secondary feed-load-more-btn"
              onClick={handleLoadMore}
              disabled={loadingMore}
            >
              Load More Posts
            </button>
          ) : (
            <p className="feed-end-message">You are all caught up — no more posts to show.</p>
          )}
        </div>
      )}
    </div>
  );
};

export default Posts;
