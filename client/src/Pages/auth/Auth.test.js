import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { legacy_createStore as createStore, applyMiddleware } from 'redux';
import thunk from 'redux-thunk';
import { MemoryRouter } from 'react-router-dom';
import { reducers } from '../../reducers';
import Auth from './Auth';
import * as UserRequest from '../../api/UserRequest';
import * as AuthRequest from '../../api/AuthRequest';

jest.mock('../../api/ApiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn()
  }
}));

jest.mock('../../api/UserRequest', () => ({
  checkUsername: jest.fn()
}));

jest.mock('../../api/AuthRequest', () => ({
  logIn: jest.fn(),
  signUp: jest.fn(),
  forgotPassword: jest.fn(),
  resetPassword: jest.fn(),
  checkServerHealth: jest.fn(() => Promise.resolve({ data: { status: 'ok' } }))
}));

const renderAuth = (initialAuthState = {}) => {
  const store = createStore(
    reducers,
    {
      authReducer: {
        authData: null,
        loading: false,
        error: false,
        errorMessage: '',
        ...initialAuthState
      }
    },
    applyMiddleware(thunk)
  );
  return {
    store,
    ...render(
      <Provider store={store}>
        <MemoryRouter>
          <Auth />
        </MemoryRouter>
      </Provider>
    )
  };
};

describe('Auth SignUp & Login Production Resilience', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    AuthRequest.checkServerHealth.mockResolvedValue({ data: { status: 'ok' } });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('retries username check safely, blocks submit when backend is unavailable, and supports manual Retry check', async () => {
    UserRequest.checkUsername
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValueOnce({ data: { available: true, username: 'mahi' } });

    renderAuth();

    fireEvent.click(screen.getByRole('button', { name: /create an account/i }));

    fireEvent.change(screen.getByPlaceholderText('e.g. Alex'), { target: { value: 'mahi' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. Morgan'), { target: { value: 'kansara' } });
    fireEvent.change(screen.getByPlaceholderText('unique_handle'), { target: { value: '@mahi' } });
    fireEvent.change(screen.getByPlaceholderText('name@example.com'), {
      target: { value: 'mahi.kansara1904@gmail.com' }
    });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mahi@1904' } });
    fireEvent.change(screen.getByPlaceholderText('Re-enter your password'), { target: { value: 'mahi@1904' } });

    // Debounce + 2 automatic retries (350ms -> 1500ms -> 3000ms)
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await act(async () => {
      jest.advanceTimersByTime(1600);
    });
    await act(async () => {
      jest.advanceTimersByTime(3100);
    });

    expect(UserRequest.checkUsername).toHaveBeenCalledTimes(3);
    expect(UserRequest.checkUsername).toHaveBeenCalledWith('mahi');
    expect(screen.queryByText(/✕ invalid/i)).not.toBeInTheDocument();
    expect(screen.getByText(/⚠ server unavailable/i)).toBeInTheDocument();

    // Never allow silent registration while username check failed
    const submitBtn = screen.getByRole('button', { name: /create account/i });
    expect(submitBtn).toBeDisabled();

    // Clicking manual Retry check re-runs verification and enables submit when server recovers
    fireEvent.click(screen.getByRole('button', { name: /retry check/i }));
    await act(async () => {
      jest.advanceTimersByTime(400);
    });

    expect(UserRequest.checkUsername).toHaveBeenCalledTimes(4);
    expect(screen.getByText('✓ Available')).toBeInTheDocument();
    expect(submitBtn).toBeEnabled();
  });

  test('marks username Available if cold-start retry succeeds and submits signup once without duplicates', async () => {
    UserRequest.checkUsername
      .mockRejectedValueOnce({ code: 'ECONNABORTED', message: 'timeout of 45000ms exceeded' })
      .mockResolvedValueOnce({ data: { available: true, username: 'mahi' } });

    AuthRequest.signUp.mockResolvedValue({
      data: {
        user: { _id: 'u_mahi', username: 'mahi', email: 'mahi.kansara1904@gmail.com' },
        token: 'jwt-token-mahi'
      }
    });

    const { store } = renderAuth();

    fireEvent.click(screen.getByRole('button', { name: /create an account/i }));
    fireEvent.change(screen.getByPlaceholderText('e.g. Alex'), { target: { value: 'Mahi' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. Morgan'), { target: { value: 'Kansara' } });
    fireEvent.change(screen.getByPlaceholderText('unique_handle'), { target: { value: 'mahi' } });
    fireEvent.change(screen.getByPlaceholderText('name@example.com'), {
      target: { value: 'mahi.kansara1904@gmail.com' }
    });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mahi@1904' } });
    fireEvent.change(screen.getByPlaceholderText('Re-enter your password'), { target: { value: 'mahi@1904' } });

    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await act(async () => {
      jest.advanceTimersByTime(1600);
    });

    expect(screen.getByText('✓ Available')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /create account/i }));
    });

    expect(AuthRequest.signUp).toHaveBeenCalledTimes(1);
    expect(store.getState().authReducer.authData?.token).toBe('jwt-token-mahi');
  });

  test('handles login with email or username, wrong password error, and resets loading on failure', async () => {
    AuthRequest.logIn
      .mockRejectedValueOnce({
        response: { status: 401, data: { message: 'Invalid email, username, or password.' } }
      })
      .mockResolvedValueOnce({
        data: {
          user: { _id: 'u_mahi', username: 'mahi', email: 'mahi@example.com' },
          token: 'login-jwt-123'
        }
      });

    const { store } = renderAuth();

    fireEvent.change(screen.getByPlaceholderText('Email or @username'), {
      target: { value: '@mahi' }
    });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
      target: { value: 'WrongPass1!' }
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    });

    expect(screen.getByText('Invalid email, username, or password.')).toBeInTheDocument();
    expect(store.getState().authReducer.loading).toBe(false);

    fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
      target: { value: 'CorrectPass1!' }
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    });

    expect(AuthRequest.logIn).toHaveBeenCalledTimes(2);
    expect(store.getState().authReducer.authData?.token).toBe('login-jwt-123');
    expect(JSON.parse(localStorage.getItem('profile'))?.token).toBe('login-jwt-123');
  });
});
