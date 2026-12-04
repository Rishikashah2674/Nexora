import React, { useState, useEffect, useRef } from 'react';
import './Profile.css';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { useSelector, useDispatch } from 'react-redux';
import * as UserApi from '../../api/UserRequest';
import * as PostApi from '../../api/PostRequest';
import { followUser, unFollowUser } from '../../actions/UserAction';
import { getSavedPosts, toggleLikePost, toggleBookmarkPost } from '../../actions/PostAction';
import Post from '../../Components/Post/Post';

// Navigation & Modals
import Sidebar from '../../Components/Navigation/Sidebar';
import TopNav from '../../Components/Navigation/TopNav';
import BottomNav from '../../Components/Navigation/BottomNav';
import ProfileModal from '../../Components/ProfileModal/ProfileModal';
import CreatePostModal from '../../Components/CreatePostModal/CreatePostModal';
import SearchModal from '../../Components/SearchModal/SearchModal';
import ExploreModal from '../../Components/ExploreModal/ExploreModal';
import EditPostModal from '../../Components/EditPostModal/EditPostModal';
import DeletePostModal from '../../Components/EditPostModal/DeletePostModal';
import PostMediaViewer from '../../Components/PostMedia/PostMediaViewer';
import CommentSection from '../../Components/Comments/CommentSection';
import { getNormalizedPostMedia, resolveMediaUrl } from '../../utils/mediaUtils';

// Material-UI Icons
import GridOnIcon from '@mui/icons-material/GridOn';
import BookmarkBorderOutlinedIcon from '@mui/icons-material/BookmarkBorderOutlined';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import CameraAltOutlinedIcon from '@mui/icons-material/CameraAltOutlined';
import FavoriteIcon from '@mui/icons-material/Favorite';
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import CloseIcon from '@mui/icons-material/Close';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import PersonOffOutlinedIcon from '@mui/icons-material/PersonOffOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import CollectionsOutlinedIcon from '@mui/icons-material/CollectionsOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import { openOrCreateConversation } from '../../actions/MessageAction';

const Profile = () => {
  const params = useParams();
  const profileUserId = params.id;
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const { user, token } = useSelector((state) => state.authReducer.authData || {});
  const {
    posts: reduxPosts = [],
    savedPosts = [],
    savedLoading = false,
    savedError = null,
  } = useSelector((state) => state.postReducer || {});
  const commentBuckets = useSelector((state) => state.commentReducer?.byPostId || {});
  const serverPublic = process.env.REACT_APP_PUBLIC_FOLDER || "http://localhost:5000/images/";

  const [profileUser, setProfileUser] = useState({});
  const [profilePosts, setProfilePosts] = useState([]);
  const [profileUnavailable, setProfileUnavailable] = useState(false);
  const [modalOpened, setModalOpened] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [exploreModalOpen, setExploreModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('posts');
  const [selectedPost, setSelectedPost] = useState(null);
  const [editingPost, setEditingPost] = useState(null);
  const [deletingPost, setDeletingPost] = useState(null);
  const [lightboxLikePending, setLightboxLikePending] = useState(false);
  const [lightboxBookmarkPending, setLightboxBookmarkPending] = useState(false);

  const isOwnProfile = profileUserId === user?._id;
  const currentUserId = user?._id;
  const currentUserRef = useRef(user);
  currentUserRef.current = user;
  const reduxPostsRef = useRef(reduxPosts);
  reduxPostsRef.current = reduxPosts;
  const savedPostIds = Array.isArray(user?.savedPosts) ? user.savedPosts : [];
  const [isFollowing, setIsFollowing] = useState(false);
  const [hasRequested, setHasRequested] = useState(false);
  const [followRequests, setFollowRequests] = useState([]);

  useEffect(() => {
    let active = true;
    const fetchProfileAndPosts = async () => {
      setProfileUnavailable(false);

      if (isOwnProfile) {
        setProfileUser(currentUserRef.current || {});
        setIsFollowing(false);
        setHasRequested(false);
        setProfilePosts((reduxPostsRef.current || []).filter((p) => p.userId === profileUserId));

        try {
          const [{ data: freshUser }, { data: ownPosts }, { data: reqList }] = await Promise.all([
            UserApi.getUser(profileUserId),
            PostApi.getUserPosts(profileUserId),
            UserApi.getFollowRequests(profileUserId)
          ]);
          if (!active) return;
          if (freshUser) setProfileUser(freshUser);
          if (Array.isArray(ownPosts)) setProfilePosts(ownPosts);
          setFollowRequests(Array.isArray(reqList) ? reqList : []);
        } catch (err) {
          console.error("Error refreshing own profile:", err);
        }
      } else {
        setFollowRequests([]);
        try {
          const { data } = await UserApi.getUser(profileUserId);
          if (!active) return;
          setProfileUser(data);
          setIsFollowing((data.followers || []).includes(currentUserId));
          setHasRequested(Boolean(data.hasRequestedFollow));

          if (data.isPrivateRestricted) {
            setProfilePosts([]);
          } else {
            try {
              const { data: userPostsData } = await PostApi.getUserPosts(profileUserId);
              if (active) setProfilePosts(Array.isArray(userPostsData) ? userPostsData : []);
            } catch (_postErr) {
              if (active) setProfilePosts([]);
            }
          }
        } catch (err) {
          if (active && err?.response?.status === 404) {
            setProfileUnavailable(true);
            setProfileUser({});
            setProfilePosts([]);
          } else {
            console.error("Error fetching user profile:", err);
          }
        }
      }
    };

    fetchProfileAndPosts();
    return () => {
      active = false;
    };
  }, [currentUserId, profileUserId, isOwnProfile]);

  useEffect(() => {
    if (!isOwnProfile && activeTab === 'saved') {
      setActiveTab('posts');
    }
  }, [isOwnProfile, activeTab, profileUserId]);

  useEffect(() => {
    if (isOwnProfile && activeTab === 'saved') {
      dispatch(getSavedPosts());
    }
  }, [isOwnProfile, activeTab, dispatch]);

  useEffect(() => {
    const merged = [...(reduxPosts || []), ...(savedPosts || [])];
    if (merged.length === 0) return;
    const reduxMap = new Map(merged.map((p) => [p._id, p]));
    setProfilePosts((prev) =>
      prev.map((post) => (reduxMap.has(post._id) ? reduxMap.get(post._id) : post))
    );
    setSelectedPost((prev) =>
      prev && reduxMap.has(prev._id) ? reduxMap.get(prev._id) : prev
    );
  }, [reduxPosts, savedPosts]);

  const handleFollowToggle = async () => {
    if (!user?._id || !profileUser?._id) return;
    try {
      if (isFollowing) {
        await dispatch(unFollowUser(profileUser._id, user));
        setIsFollowing(false);
        setProfileUser((prev) => ({
          ...prev,
          followers: (prev.followers || []).filter((id) => id !== user._id),
          followersCount: Math.max(0, (prev.followersCount ?? (prev.followers || []).length) - 1)
        }));
      } else if (hasRequested) {
        await dispatch(unFollowUser(profileUser._id, user));
        setHasRequested(false);
      } else {
        const res = await dispatch(followUser(profileUser._id, user));
        if (res?.status === 'requested') {
          setHasRequested(true);
        } else {
          setIsFollowing(true);
          setProfileUser((prev) => ({
            ...prev,
            followers: [...(prev.followers || []), user._id],
            followersCount: (prev.followersCount ?? (prev.followers || []).length) + 1
          }));
        }
      }
    } catch (err) {
      console.error("Follow action failed:", err);
    }
  };

  const handleAcceptFollowRequest = async (requesterId) => {
    try {
      await UserApi.acceptFollowRequest(user._id, requesterId);
      setFollowRequests((prev) => prev.filter((r) => r._id !== requesterId));
      const updatedFollowers = [...(profileUser.followers || []), requesterId];
      setProfileUser((prev) => ({ ...prev, followers: updatedFollowers }));
      dispatch({
        type: 'UPDATING_SUCCESS',
        data: { user: { ...user, followers: updatedFollowers }, token }
      });
    } catch (err) {
      console.error("Failed to accept follow request:", err);
    }
  };

  const handleRejectFollowRequest = async (requesterId) => {
    try {
      await UserApi.rejectFollowRequest(user._id, requesterId);
      setFollowRequests((prev) => prev.filter((r) => r._id !== requesterId));
    } catch (err) {
      console.error("Failed to reject follow request:", err);
    }
  };

  const followersCount = profileUser.isPrivateRestricted
    ? profileUser.followersCount || 0
    : (profileUser.followers || []).length;

  const followingCount = profileUser.isPrivateRestricted
    ? profileUser.followingCount || 0
    : (profileUser.following || []).length;

  const profileImg = profileUser.profilePicture
    ? serverPublic + profileUser.profilePicture
    : serverPublic + "defaultProfile.png";

  const coverImg = profileUser.coverPicture
    ? serverPublic + profileUser.coverPicture
    : serverPublic + "defaultCover.jpg";

  return (
    <div className="Profile-page-layout">
      <Sidebar
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={() => setSearchModalOpen(true)}
        onOpenExplore={() => setExploreModalOpen(true)}
      />

      <TopNav
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={() => setSearchModalOpen(true)}
      />

      <main className="Profile-main-container">
        {profileUnavailable ? (
          <div className="Profile-content-wrap">
            <div className="profile-empty-posts" style={{ marginTop: 60 }}>
              <div className="pe-icon-wrap">
                <PersonOffOutlinedIcon style={{ fontSize: 44 }} />
              </div>
              <h3>Account Unavailable</h3>
              <p>This account does not exist or has been deactivated by its owner.</p>
              <Link to="/home" className="nex-btn-primary" style={{ marginTop: 16 }}>
                Back to Home
              </Link>
            </div>
          </div>
        ) : (
          <div className="Profile-content-wrap">
            {/* Nexora Profile Cover Banner */}
            <div className="profile-banner-container">
              <div className="profile-banner-wrap">
                <img
                  src={coverImg}
                  alt={`${profileUser.firstname || 'User'}'s Cover Banner`}
                  className="profile-cover-img"
                  onError={(e) => {
                    e.target.onerror = null;
                    e.target.src = serverPublic + "defaultCover.jpg";
                  }}
                />
                <div className="profile-banner-gradient" />
                {isOwnProfile && (
                  <button
                    type="button"
                    className="profile-banner-edit-btn"
                    onClick={() => setModalOpened(true)}
                    title="Update Cover Banner"
                  >
                    <CameraAltOutlinedIcon fontSize="small" />
                    <span>Edit Cover</span>
                  </button>
                )}
              </div>
            </div>

            {/* Profile Header Card */}
            <header className="profile-header">
              <div className="profile-avatar-column">
                <div className="profile-avatar-outer">
                  <img
                    src={profileImg}
                    alt={profileUser.firstname || 'Profile avatar'}
                    className="profile-big-avatar"
                    onError={(e) => {
                      e.target.onerror = null;
                      e.target.src = serverPublic + "defaultProfile.png";
                    }}
                  />
                  {isOwnProfile && (
                    <button
                      type="button"
                      className="profile-avatar-edit-badge"
                      onClick={() => setModalOpened(true)}
                      title="Change Profile Picture"
                    >
                      <CameraAltOutlinedIcon style={{ fontSize: 16 }} />
                    </button>
                  )}
                </div>
              </div>

              <div className="profile-details-column">
                {/* Row 1: Identity & Actions */}
                <div className="profile-actions-row">
                  <div className="profile-identity-title">
                    <h1 className="profile-fullname">
                      {profileUser.firstname} {profileUser.lastname}
                    </h1>
                    {profileUser.username ? (
                      <span className="profile-handle">@{profileUser.username}</span>
                    ) : isOwnProfile ? (
                      <button
                        type="button"
                        className="profile-claim-handle-pill"
                        onClick={() => setModalOpened(true)}
                        title="Set your username"
                      >
                        + Set @username
                      </button>
                    ) : null}

                    {profileUser.isPrivate && (
                      <span className="profile-private-pill" title="Private Account">
                        <LockOutlinedIcon style={{ fontSize: 13 }} />
                        Private
                      </span>
                    )}
                  </div>

                  <div className="profile-action-buttons">
                    {isOwnProfile ? (
                      <>
                        <button
                          type="button"
                          className="nex-btn-secondary edit-profile-btn"
                          onClick={() => setModalOpened(true)}
                        >
                          Edit Profile
                        </button>
                        <Link
                          to="/settings"
                          className="nex-btn-secondary profile-settings-link"
                          aria-label="Account Settings"
                          title="Account Security & Settings"
                        >
                          <SettingsOutlinedIcon fontSize="small" />
                          <span>Settings</span>
                        </Link>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className={isFollowing || hasRequested ? "nex-btn-secondary" : "nex-btn-primary"}
                          onClick={handleFollowToggle}
                        >
                          {isFollowing
                            ? "Following"
                            : hasRequested
                              ? "Requested"
                              : "Follow"}
                        </button>
                        {!profileUser.isPrivateRestricted && (
                          <button
                            type="button"
                            className="nex-btn-secondary profile-message-btn"
                            onClick={async () => {
                              try {
                                const conv = await dispatch(openOrCreateConversation(profileUser._id));
                                if (conv?._id) {
                                  navigate(`/messages/${conv._id}`);
                                }
                              } catch (_err) {
                                // Handled via Redux
                              }
                            }}
                            title="Send Message"
                          >
                            <MailOutlineIcon fontSize="small" />
                            <span>Message</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Row 2: Real Database Stats Counter */}
                <div className="profile-stats-row">
                  {!profileUser.isPrivateRestricted && (
                    <span className="stat-item">
                      <b>{profilePosts.length}</b> {profilePosts.length === 1 ? 'post' : 'posts'}
                    </span>
                  )}
                  <span className="stat-item">
                    <b>{followersCount}</b> {followersCount === 1 ? 'follower' : 'followers'}
                  </span>
                  <span className="stat-item">
                    <b>{followingCount}</b> following
                  </span>
                </div>

                {/* Row 3: Bio & Metadata (Basic bio stays visible on private profiles; detailed metadata hidden when restricted) */}
                {(profileUser.about || !profileUser.isPrivateRestricted) && (
                  <div className="profile-bio-box">
                    {!profileUser.isPrivateRestricted && profileUser.worksAt && (
                      <p className="profile-bio-text">{profileUser.worksAt}</p>
                    )}

                    {profileUser.about && (
                      <p className="profile-about-text">{profileUser.about}</p>
                    )}

                    {!profileUser.isPrivateRestricted && (
                      <div className="profile-chips">
                        {profileUser.livesin && (
                          <span className="profile-chip">📍 {profileUser.livesin}</span>
                        )}
                        {profileUser.country && (
                          <span className="profile-chip">🌍 {profileUser.country}</span>
                        )}
                        {profileUser.relationship && (
                          <span className="profile-chip">❤️ {profileUser.relationship}</span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </header>

            {/* Pending Follow Requests Banner on Own Profile */}
            {isOwnProfile && followRequests.length > 0 && (
              <section className="nex-card profile-requests-card">
                <div className="profile-requests-header">
                  <LockOutlinedIcon fontSize="small" />
                  <span>Follow Requests ({followRequests.length})</span>
                </div>
                <div className="profile-requests-list">
                  {followRequests.map((reqUser) => (
                    <div key={reqUser._id} className="profile-request-row">
                      <Link to={`/profile/${reqUser._id}`} className="pr-user">
                        <img
                          src={
                            reqUser.profilePicture
                              ? serverPublic + reqUser.profilePicture
                              : serverPublic + 'defaultProfile.png'
                          }
                          alt={reqUser.firstname}
                          className="pr-avatar"
                          onError={(e) => {
                            e.target.onerror = null;
                            e.target.src = serverPublic + 'defaultProfile.png';
                          }}
                        />
                        <div>
                          <div className="pr-name">{reqUser.firstname} {reqUser.lastname}</div>
                          {reqUser.username && <div className="pr-handle">@{reqUser.username}</div>}
                        </div>
                      </Link>
                      <div className="pr-actions">
                        <button
                          type="button"
                          className="nex-btn-primary pr-btn"
                          onClick={() => handleAcceptFollowRequest(reqUser._id)}
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          className="nex-btn-secondary pr-btn"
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

            {/* Restricted Private Account Notice */}
            {profileUser.isPrivateRestricted ? (
              <div className="profile-private-notice">
                <div className="pe-icon-wrap">
                  <LockOutlinedIcon style={{ fontSize: 40 }} />
                </div>
                <h3>This Account is Private</h3>
                <p>
                  {hasRequested
                    ? "Your follow request has been sent. You'll see their posts and details once approved."
                    : "Request to follow this account to see their posts, photos, and profile details."}
                </p>
              </div>
            ) : (
              <>
                {/* Profile Tabs */}
                <div className="profile-tabs-bar">
                  <button
                    type="button"
                    className={`profile-tab ${activeTab === 'posts' ? 'active' : ''}`}
                    onClick={() => setActiveTab('posts')}
                  >
                    <GridOnIcon fontSize="small" />
                    <span>POSTS</span>
                  </button>

                  {isOwnProfile && (
                    <button
                      type="button"
                      className={`profile-tab ${activeTab === 'saved' ? 'active' : ''}`}
                      onClick={() => setActiveTab('saved')}
                    >
                      <BookmarkBorderOutlinedIcon fontSize="small" />
                      <span>SAVED</span>
                    </button>
                  )}
                </div>

                {/* Posts Grid Area */}
                <div className="profile-grid-area">
                  {activeTab === 'saved' ? (
                    <div className="profile-saved-section">
                      {savedLoading && savedPosts.length === 0 ? (
                        <div className="profile-empty-posts">
                          <div className="profile-saved-spinner" />
                          <h3>Loading Saved Posts...</h3>
                          <p>Fetching posts you have bookmarked.</p>
                        </div>
                      ) : savedError ? (
                        <div className="profile-empty-posts">
                          <h3>Could not load saved posts</h3>
                          <p>{savedError}</p>
                          <button
                            type="button"
                            className="profile-retry-btn"
                            onClick={() => dispatch(getSavedPosts())}
                          >
                            Retry
                          </button>
                        </div>
                      ) : savedPosts.length === 0 ? (
                        <div className="profile-empty-posts">
                          <div className="pe-icon-wrap">
                            <BookmarkBorderOutlinedIcon style={{ fontSize: 44 }} />
                          </div>
                          <h3>No Saved Posts Yet</h3>
                          <p>Save posts and photos that you want to revisit anytime.</p>
                        </div>
                      ) : (
                        <div className="profile-saved-list">
                          {savedPosts.map((post) => (
                            <Post
                              key={post._id}
                              data={post}
                              onPostUpdated={(updated) => {
                                setProfilePosts((prev) =>
                                  prev.map((p) => (p._id === updated._id ? updated : p))
                                );
                              }}
                              onPostDeleted={(deletedId) => {
                                setProfilePosts((prev) =>
                                  prev.filter((p) => p._id !== deletedId)
                                );
                              }}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  ) : profilePosts.length === 0 ? (
                    <div className="profile-empty-posts">
                      <div className="pe-icon-wrap">
                        <CameraAltOutlinedIcon style={{ fontSize: 44 }} />
                      </div>
                      <h3>No Posts Yet</h3>
                      <p>
                        {isOwnProfile
                          ? "Capture and share moments with friends on Nexora."
                          : "When this user shares moments, they will appear here."}
                      </p>
                      {isOwnProfile && (
                        <button
                          type="button"
                          className="nex-btn-primary"
                          style={{ marginTop: 14 }}
                          onClick={() => setCreateModalOpen(true)}
                        >
                          Share your first post
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="profile-posts-grid">
                      {profilePosts.map((post) => {
                        const postMedia = getNormalizedPostMedia(post);
                        const leadMedia = postMedia[0] || null;
                        const isVideoPost = leadMedia?.type === 'video';
                        return (
                          <div
                            key={post._id}
                            className="profile-post-card"
                            onClick={() => setSelectedPost(post)}
                          >
                            {isVideoPost ? (
                              <>
                                <video
                                  src={resolveMediaUrl(leadMedia)}
                                  muted
                                  playsInline
                                  preload="metadata"
                                  className="profile-post-thumb"
                                />
                                <span className="profile-media-type-badge" title="Video post">
                                  <PlayCircleOutlineIcon fontSize="small" />
                                </span>
                              </>
                            ) : leadMedia ? (
                              <>
                                <img
                                  src={resolveMediaUrl(leadMedia)}
                                  alt={post.desc || "Post thumbnail"}
                                  className="profile-post-thumb"
                                />
                                {postMedia.length > 1 && (
                                  <span
                                    className="profile-media-type-badge"
                                    title={`${postMedia.length} images`}
                                  >
                                    <CollectionsOutlinedIcon style={{ fontSize: 16 }} />
                                    <span>{postMedia.length}</span>
                                  </span>
                                )}
                              </>
                            ) : (
                              <div className="profile-text-post-thumb">
                                <p>{post.desc}</p>
                              </div>
                            )}
                            <div className="profile-post-overlay">
                              <span className="post-overlay-stat">
                                <FavoriteIcon fontSize="small" />
                                {(post.likes || []).length}
                              </span>
                              <span className="post-overlay-stat">
                                <ChatBubbleOutlineIcon fontSize="small" />
                                {commentBuckets[post._id]?.fetchedOnce
                                  ? commentBuckets[post._id].totalCommentsCount
                                  : post.commentsCount || 0}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </main>

      {/* Post Detail Lightbox Modal */}
      {selectedPost && (
        <div className="post-lightbox-backdrop" onClick={() => setSelectedPost(null)}>
          <div className="post-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-image-side">
              {(() => {
                const selectedMedia = getNormalizedPostMedia(selectedPost);
                if (selectedMedia.length > 0) {
                  return (
                    <PostMediaViewer
                      media={selectedMedia}
                      desc={selectedPost.desc}
                      compact
                      allowZoom={false}
                    />
                  );
                }
                return (
                  <div className="lightbox-text-only">
                    <p>{selectedPost.desc}</p>
                  </div>
                );
              })()}
            </div>
            <div className="lightbox-info-side">
              <div className="lightbox-header">
                <div className="lightbox-author">
                  <img src={profileImg} alt="" className="lightbox-avatar" />
                  <div className="lightbox-author-details">
                    <span className="lightbox-author-name">
                      {profileUser.firstname} {profileUser.lastname}
                    </span>
                    {profileUser.username && (
                      <span className="lightbox-author-handle">@{profileUser.username}</span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  className="lightbox-close"
                  onClick={() => setSelectedPost(null)}
                >
                  <CloseIcon />
                </button>
              </div>

              <div className="lightbox-scroll-body">
                <div className="lightbox-caption-box">
                  <span className="lightbox-caption-user">
                    {profileUser.username ? `@${profileUser.username}` : `${profileUser.firstname} ${profileUser.lastname}`}
                  </span>
                  <p>{selectedPost.desc || "No caption."}</p>
                  <div className="lightbox-meta-row">
                    {selectedPost.createdAt && (
                      <span>{new Date(selectedPost.createdAt).toLocaleDateString()}</span>
                    )}
                    {selectedPost.isEdited && <span className="lightbox-edited-pill">• Edited</span>}
                  </div>
                </div>

                <CommentSection
                  postId={selectedPost._id}
                  initialCount={selectedPost.commentsCount || 0}
                  compact
                />
              </div>

              <div className="lightbox-stats-footer">
                {(() => {
                  const isSelectedLiked = Boolean(
                    user?._id &&
                      Array.isArray(selectedPost.likes) &&
                      selectedPost.likes.map(String).includes(user._id.toString())
                  );
                  const isSelectedSaved = savedPostIds.includes(selectedPost._id);

                  const handleLightboxLike = async () => {
                    if (!user?._id || lightboxLikePending) return;
                    setLightboxLikePending(true);
                    const nextLiked = !isSelectedLiked;
                    const patchLikes = (likes = []) =>
                      nextLiked
                        ? likes.includes(user._id)
                          ? likes
                          : [...likes, user._id]
                        : likes.filter((id) => id !== user._id);

                    setSelectedPost((prev) =>
                      prev && prev._id === selectedPost._id ? { ...prev, likes: patchLikes(prev.likes) } : prev
                    );
                    setProfilePosts((prev) =>
                      prev.map((p) =>
                        p._id === selectedPost._id ? { ...p, likes: patchLikes(p.likes) } : p
                      )
                    );

                    try {
                      const result = await dispatch(
                        toggleLikePost(selectedPost._id, user._id, isSelectedLiked)
                      );
                      if (result && Array.isArray(result.likes)) {
                        setSelectedPost((prev) =>
                          prev && prev._id === selectedPost._id ? { ...prev, likes: result.likes } : prev
                        );
                        setProfilePosts((prev) =>
                          prev.map((p) =>
                            p._id === selectedPost._id ? { ...p, likes: result.likes } : p
                          )
                        );
                      }
                    } catch {
                      const rollbackLikes = (likes = []) =>
                        isSelectedLiked
                          ? likes.includes(user._id)
                            ? likes
                            : [...likes, user._id]
                          : likes.filter((id) => id !== user._id);
                      setSelectedPost((prev) =>
                        prev && prev._id === selectedPost._id
                          ? { ...prev, likes: rollbackLikes(prev.likes) }
                          : prev
                      );
                      setProfilePosts((prev) =>
                        prev.map((p) =>
                          p._id === selectedPost._id ? { ...p, likes: rollbackLikes(p.likes) } : p
                        )
                      );
                    } finally {
                      setLightboxLikePending(false);
                    }
                  };

                  const handleLightboxBookmark = async () => {
                    if (!user?._id || lightboxBookmarkPending) return;
                    setLightboxBookmarkPending(true);
                    try {
                      await dispatch(toggleBookmarkPost(selectedPost._id, isSelectedSaved));
                    } catch {
                      // Rollback handled in AuthReducer
                    } finally {
                      setLightboxBookmarkPending(false);
                    }
                  };

                  return (
                    <>
                      <div className="lightbox-likes">
                        <button
                          type="button"
                          className={`lightbox-like-btn ${isSelectedLiked ? 'liked heart-animated' : ''}`}
                          onClick={handleLightboxLike}
                          disabled={lightboxLikePending}
                          aria-label={isSelectedLiked ? 'Unlike post' : 'Like post'}
                          aria-pressed={isSelectedLiked}
                        >
                          {isSelectedLiked ? (
                            <FavoriteIcon className="nex-heart-icon liked" style={{ color: '#ef4444', fontSize: 20 }} />
                          ) : (
                            <FavoriteBorderIcon className="nex-heart-icon" style={{ fontSize: 20 }} />
                          )}
                          <span>{(selectedPost.likes || []).length} likes</span>
                        </button>
                      </div>

                      <div className="lightbox-footer-actions">
                        <button
                          type="button"
                          className={`lightbox-action-btn ${isSelectedSaved ? 'active' : ''}`}
                          onClick={handleLightboxBookmark}
                          disabled={lightboxBookmarkPending}
                          title={isSelectedSaved ? "Remove from saved" : "Save post"}
                        >
                          {isSelectedSaved ? <BookmarkIcon fontSize="small" /> : <BookmarkBorderOutlinedIcon fontSize="small" />}
                          <span>{isSelectedSaved ? "Saved" : "Save"}</span>
                        </button>
                        <Link
                          to={`/post/${selectedPost._id}`}
                          className="lightbox-link-btn"
                          onClick={() => setSelectedPost(null)}
                        >
                          Open
                        </Link>
                        {user?._id === selectedPost.userId && (
                          <button
                            type="button"
                            className="lightbox-action-btn"
                            onClick={() => setEditingPost(selectedPost)}
                            title="Edit post"
                          >
                            <EditOutlinedIcon fontSize="small" />
                            <span>Edit</span>
                          </button>
                        )}
                        {(user?._id === selectedPost.userId || user?.isAdmin === true) && (
                          <button
                            type="button"
                            className="lightbox-action-btn danger"
                            onClick={() => setDeletingPost(selectedPost)}
                            title="Delete post"
                          >
                            <DeleteOutlineIcon fontSize="small" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      <BottomNav
        onOpenCreate={() => setCreateModalOpen(true)}
        onOpenSearch={() => setSearchModalOpen(true)}
        onOpenExplore={() => setExploreModalOpen(true)}
      />

      {/* Modals */}
      {isOwnProfile && (
        <ProfileModal
          modalOpened={modalOpened}
          setModalOpened={setModalOpened}
          data={user}
          onUpdateSuccess={(updatedData) => {
            setProfileUser((prev) => ({ ...prev, ...updatedData }));
          }}
        />
      )}

      <EditPostModal
        isOpen={Boolean(editingPost)}
        post={editingPost}
        onClose={() => setEditingPost(null)}
        onUpdated={(updated) => {
          setProfilePosts((prev) => prev.map((p) => (p._id === updated._id ? updated : p)));
          setSelectedPost((prev) => (prev?._id === updated._id ? updated : prev));
        }}
      />

      <DeletePostModal
        isOpen={Boolean(deletingPost)}
        post={deletingPost}
        onClose={() => setDeletingPost(null)}
        onDeleted={(deletedId) => {
          setProfilePosts((prev) => prev.filter((p) => p._id !== deletedId));
          setSelectedPost((prev) => (prev?._id === deletedId ? null : prev));
        }}
      />

      <CreatePostModal
        isOpen={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
      />

      <SearchModal
        isOpen={searchModalOpen}
        onClose={() => setSearchModalOpen(false)}
      />

      <ExploreModal
        isOpen={exploreModalOpen}
        onClose={() => setExploreModalOpen(false)}
      />
    </div>
  );
};

export default Profile;
