import React, { useState, useEffect } from 'react';
import './UserFollow.css';
import { useDispatch, useSelector } from 'react-redux';
import { followUser, unFollowUser } from '../../actions/UserAction';
import { Link } from 'react-router-dom';
import { getPublicImagesBase } from '../../utils/mediaUtils';

const UserFollow = ({ person }) => {
  const dispatch = useDispatch();
  const { user } = useSelector((state) => state.authReducer.authData || {});
  const isUserFollowing =
    (user?.following || []).map(String).includes(String(person?._id || '')) ||
    (person.followers || []).map(String).includes(String(user?._id || ''));
  const [following, setFollowing] = useState(isUserFollowing);
  const [requested, setRequested] = useState(Boolean(person.hasRequestedFollow));

  useEffect(() => {
    setFollowing(
      (user?.following || []).map(String).includes(String(person?._id || '')) ||
        (person.followers || []).map(String).includes(String(user?._id || ''))
    );
    setRequested(Boolean(person.hasRequestedFollow));
  }, [person?._id, person?.followers, person?.hasRequestedFollow, user?._id, user?.following]);

  const serverPublic = getPublicImagesBase();

  const handleFollow = async (e) => {
    e.preventDefault();
    if (!user?._id) return;

    try {
      if (following) {
        await dispatch(unFollowUser(person._id, user));
        setFollowing(false);
      } else if (requested) {
        await dispatch(unFollowUser(person._id, user));
        setRequested(false);
      } else {
        const res = await dispatch(followUser(person._id, user));
        if (res?.status === 'requested') {
          setRequested(true);
        } else {
          setFollowing(true);
        }
      }
    } catch (err) {
      console.error("Follow toggle failed:", err);
    }
  };

  const profileImg = person.profilePicture
    ? serverPublic + person.profilePicture
    : serverPublic + "defaultProfile.png";

  return (
    <div className="ig-user-follow-item">
      <Link to={`/profile/${person._id}`} className="uf-user-link">
        <img
          src={profileImg}
          alt={person.firstname}
          className="uf-avatar"
          onError={(e) => {
            e.target.onerror = null;
            e.target.src = serverPublic + "defaultProfile.png";
          }}
        />
        <div className="uf-info">
          <span className="uf-username">
            {person.username ? `@${person.username}` : `${person.firstname} ${person.lastname}`}
          </span>
          <span className="uf-sub">
            {person.username ? `${person.firstname} ${person.lastname}` : "Suggested for you"}
          </span>
        </div>
      </Link>

      <button
        type="button"
        className={`uf-btn ${following || requested ? 'following' : 'follow'}`}
        onClick={handleFollow}
      >
        {following
          ? "Following"
          : requested
          ? "Requested"
          : "Follow"}
      </button>
    </div>
  );
};

export default UserFollow;
