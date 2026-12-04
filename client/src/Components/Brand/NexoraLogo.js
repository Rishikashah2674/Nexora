import React from 'react';
import nexoraLogo from '../../Img/file_0000000030008208931deea213bd64d2.png';
import './NexoraLogo.css';

const NexoraLogo = ({ variant = 'sidebar', className = '' }) => {
  return (
    <span className={`nexora-brand-logo nexora-brand-logo--${variant} ${className}`.trim()}>
      <img
        src={nexoraLogo}
        alt="Nexora"
        className="nexora-brand-logo-img"
      />
    </span>
  );
};

export default NexoraLogo;
