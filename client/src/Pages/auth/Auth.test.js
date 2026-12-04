import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { legacy_createStore as createStore, applyMiddleware } from 'redux';
import thunk from 'redux-thunk';
import { MemoryRouter } from 'react-router-dom';
import { reducers } from '../../reducers';
import Auth from './Auth';
import * as UserRequest from '../../api/UserRequest';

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

const renderAuth = () => {
  const store = createStore(
    reducers,
    { authReducer: { authData: null, loading: false, error: false } },
    applyMiddleware(thunk)
  );
  return render(
    <Provider store={store}>
      <MemoryRouter>
        <Auth />
      </MemoryRouter>
    </Provider>
  );
};

describe('Auth SignUp Username Availability & Cold-Start Resilience', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('does not falsely mark valid username as Invalid when backend availability check is unreachable', async () => {
    UserRequest.checkUsername.mockRejectedValue(new Error('Network Error'));

    renderAuth();

    fireEvent.click(screen.getByRole('button', { name: /create an account/i }));

    fireEvent.change(screen.getByPlaceholderText('e.g. Alex'), { target: { value: 'mahi' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. Morgan'), { target: { value: 'kansara' } });
    fireEvent.change(screen.getByPlaceholderText('unique_handle'), { target: { value: 'mahi' } });
    fireEvent.change(screen.getByPlaceholderText('name@example.com'), {
      target: { value: 'mahi.kansara1904@gmail.com' }
    });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mahi@1904' } });
    fireEvent.change(screen.getByPlaceholderText('Re-enter your password'), { target: { value: 'mahi@1904' } });

    // Initial 350ms debounce
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    // Automatic 1500ms retry
    await act(async () => {
      jest.advanceTimersByTime(1600);
    });

    expect(UserRequest.checkUsername).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/✕ invalid/i)).not.toBeInTheDocument();
    expect(screen.getByText(/⚠ server offline \/ waking/i)).toBeInTheDocument();

    const submitBtn = screen.getByRole('button', { name: /create account/i });
    expect(submitBtn).toBeEnabled();
  });

  test('marks username Available if retry succeeds while server wakes up', async () => {
    UserRequest.checkUsername
      .mockRejectedValueOnce(new Error('timeout of 45000ms exceeded'))
      .mockResolvedValueOnce({ data: { available: true, username: 'mahi' } });

    renderAuth();

    fireEvent.click(screen.getByRole('button', { name: /create an account/i }));
    fireEvent.change(screen.getByPlaceholderText('unique_handle'), { target: { value: 'mahi' } });

    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await act(async () => {
      jest.advanceTimersByTime(1600);
    });

    expect(UserRequest.checkUsername).toHaveBeenCalledTimes(2);
    expect(screen.getByText('✓ Available')).toBeInTheDocument();
  });
});
