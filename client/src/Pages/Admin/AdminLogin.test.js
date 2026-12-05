import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AdminLogin from './AdminLogin';
import * as AdminRequest from '../../api/AdminRequest';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate
  };
});

jest.mock('../../api/ApiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn()
  }
}));

describe('AdminLogin Separate Portal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
  });

  test('shows error on invalid credentials and redirects on successful admin login', async () => {
    const spy = jest.spyOn(AdminRequest, 'adminLogin');
    spy.mockRejectedValueOnce({
      response: { status: 401, data: { message: 'Invalid admin email or password.' } }
    });
    spy.mockResolvedValueOnce({
      data: {
        admin: { id: 'static-admin', email: 'admin@nexora.com', isAdmin: true, isStaticAdmin: true },
        token: 'static-admin-jwt'
      }
    });

    render(
      <MemoryRouter>
        <AdminLogin />
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText(/admin email id/i), {
      target: { value: 'admin@nexora.com' }
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'wrongpass' }
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /sign in to admin dashboard/i }));
    });

    expect(screen.getByText('Invalid admin email or password.')).toBeInTheDocument();
    expect(AdminRequest.getAdminSession()).toBeNull();

    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'CorrectAdminPass1!' }
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /sign in to admin dashboard/i }));
    });

    expect(AdminRequest.getAdminSession()?.token).toBe('static-admin-jwt');
    expect(mockNavigate).toHaveBeenCalledWith('/admin', { replace: true });

    AdminRequest.clearAdminSession();
    expect(AdminRequest.getAdminSession()).toBeNull();
  });
});
