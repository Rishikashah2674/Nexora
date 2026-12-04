import React from 'react'
import './LogoSearch.css'
import Logo from '../../Img/file_0000000030008208931deea213bd64d2.png';
import SearchIcon from '@mui/icons-material/Search';

const LogoSearch = () => {
  return (
    <div className='LogoSearch'>

      <img src={Logo} alt="" />

      <div className="Search">
        <input type="text" placeholder='#Search' />

        <div className="s-icon">
          <SearchIcon />
        </div>
      </div>

    </div>
  )
}

export default LogoSearch
