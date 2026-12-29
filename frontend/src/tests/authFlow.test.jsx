import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import * as authApi from '../api/authApi.js';
import { ProtectedRoute } from '../components/common/ProtectedRoute.jsx';
import { AuthProvider } from '../contexts/AuthContext.jsx';
import { ToastProvider } from '../contexts/ToastContext.jsx';
import { LoginPage } from '../pages/LoginPage.jsx';

vi.mock('../api/authApi.js', () => ({
  login: vi.fn(),
  getMe: vi.fn()
}));

describe('Auth Flow & ProtectedRoute', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  test('Chuyển hướng về /login khi chưa đăng nhập', async () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <ToastProvider>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route element={<ProtectedRoute />}>
                <Route path="/dashboard" element={<div>Dashboard Secret</div>} />
              </Route>
            </Routes>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText(/Đăng nhập cổng quản trị/i)).toBeInTheDocument();
    expect(screen.queryByText('Dashboard Secret')).not.toBeInTheDocument();
  });

  test('Đăng nhập thành công điều hướng tới /dashboard và hiển thị thông tin', async () => {
    authApi.login.mockResolvedValue({
      access_token: 'valid.token.123',
      admin: { id: 1, name: 'Admin Demo', email: 'admin@example.test', status: 'ACTIVE' }
    });

    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/login']}>
        <ToastProvider>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route element={<ProtectedRoute />}>
                <Route path="/dashboard" element={<div>Dashboard Content</div>} />
              </Route>
            </Routes>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText(/Email quản trị/i), 'admin@example.test');
    await user.type(screen.getByLabelText(/Mật khẩu/i), 'Secret123!');
    await user.click(screen.getByRole('button', { name: /Đăng nhập/i }));

    await waitFor(() => {
      expect(screen.getByText('Dashboard Content')).toBeInTheDocument();
    });
    expect(localStorage.getItem('notification_admin_token')).toBe('valid.token.123');
  });
});
