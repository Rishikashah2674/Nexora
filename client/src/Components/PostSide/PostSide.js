import React from 'react';
import './PostSide.css';
import Stories from '../Stories/Stories';
import Posts from '../Posts/Posts';

const PostSide = ({ onOpenCreate, onOpenSearch }) => {
  return (
    <div className="PostSide">
      <Stories />
      <Posts onOpenCreate={onOpenCreate} onOpenSearch={onOpenSearch} />
    </div>
  );
};

export default PostSide;
