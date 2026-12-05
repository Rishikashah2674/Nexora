import React, { useEffect } from 'react';
import './App.css';
import { useSelector, useStore } from 'react-redux';
import { Routes, Route, Navigate } from 'react-router-dom';
import { connectSocket, disconnectSocket } from './services/socketClient';
import Auth from './Pages/auth/Auth';
import ForgotPassword from './Pages/auth/ForgotPassword';
import ResetPassword from './Pages/auth/ResetPassword';
import Home from './Pages/home/Home';
import Profile from './Pages/profile/Profile';
import Settings from './Pages/Settings/Settings';
import AdminDashboard from './Pages/Admin/AdminDashboard';
import AdminLogin from './Pages/Admin/AdminLogin';
import { getAdminSession } from './api/AdminRequest';
import PostDetail from './Pages/PostDetail/PostDetail';
import Notifications from './Pages/Notifications/Notifications';
import Messages from './Pages/Messages/Messages';

function App() {
  const user = useSelector((state) => state.authReducer.authData);
  const store = useStore();
  const authUserId = user?.user?._id || null;
  const authToken = user?.token || null;

  useEffect(() => {
    if (authUserId && authToken) {
      connectSocket({
        token: authToken,
        userId: authUserId,
        dispatch: store.dispatch,
        getState: store.getState
      });
    } else {
      disconnectSocket(store.dispatch);
    }

    return () => {
      disconnectSocket();
    };
  }, [authUserId, authToken, store]);

  return (
    <div className="App">
      <Routes>
        <Route
          path="/"
          element={user ? <Navigate to="/home" /> : <Navigate to="/auth" />}
        />
        <Route
          path="/home"
          element={user ? <Home /> : <Navigate to="/auth" />}
        />
        <Route
          path="/auth"
          element={user ? <Navigate to="/home" /> : <Auth />}
        />
        <Route
          path="/forgot-password"
          element={<ForgotPassword />}
        />
        <Route
          path="/reset-password/:token"
          element={<ResetPassword />}
        />
        <Route
          path="/profile/:id"
          element={user ? <Profile /> : <Navigate to="/auth" />}
        />
        <Route
          path="/settings"
          element={user ? <Settings /> : <Navigate to="/auth" />}
        />
        <Route
          path="/admin/login"
          element={<AdminLogin />}
        />
        <Route
          path="/admin"
          element={
            user || getAdminSession()?.token ? (
              <AdminDashboard />
            ) : (
              <Navigate to="/admin/login" />
            )
          }
        />
        <Route
          path="/post/:id"
          element={<PostDetail />}
        />
        <Route
          path="/notifications"
          element={user ? <Notifications /> : <Navigate to="/auth" />}
        />
        <Route
          path="/messages"
          element={user ? <Messages /> : <Navigate to="/auth" />}
        />
        <Route
          path="/messages/:conversationId"
          element={user ? <Messages /> : <Navigate to="/auth" />}
        />
        <Route
          path="*"
          element={<Navigate to={user ? "/home" : "/auth"} />}
        />
      </Routes>
    </div>
  );
}

export default App;
