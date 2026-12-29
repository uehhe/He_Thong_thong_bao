import { beforeEach, describe, expect, test, vi } from 'vitest';
import axiosClient, {
  clearStoredToken,
  getStoredToken,
  setStoredToken
} from '../api/axiosClient.js';

describe('Axios JWT Interceptors', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test('Request interceptor tự động đính kèm Authorization Bearer token', async () => {
    setStoredToken('sample.jwt.token');

    const requestHandler = axiosClient.interceptors.request.handlers[0].fulfilled;
    const config = await requestHandler({ url: '/campaigns', headers: {} });

    expect(config.headers.Authorization).toBe('Bearer sample.jwt.token');
  });

  test('Response interceptor xóa token và phát sự kiện auth:unauthorized khi gặp 401', async () => {
    setStoredToken('expired.jwt.token');
    const listener = vi.fn();
    window.addEventListener('auth:unauthorized', listener);

    const responseRejected = axiosClient.interceptors.response.handlers[0].rejected;

    await expect(
      responseRejected({
        config: { url: '/campaigns' },
        response: {
          status: 401,
          data: {
            success: false,
            error: {
              code: 'TOKEN_EXPIRED',
              message: 'Phiên đăng nhập đã hết hạn'
            }
          }
        }
      })
    ).rejects.toBeTruthy();

    expect(getStoredToken()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);

    window.removeEventListener('auth:unauthorized', listener);
    clearStoredToken();
  });

  test('Không phát auth:unauthorized khi lỗi 401 phát sinh từ /auth/login', async () => {
    const listener = vi.fn();
    window.addEventListener('auth:unauthorized', listener);

    const responseRejected = axiosClient.interceptors.response.handlers[0].rejected;

    await expect(
      responseRejected({
        config: { url: '/auth/login' },
        response: {
          status: 401,
          data: { error: { code: 'INVALID_CREDENTIALS', message: 'Sai mật khẩu' } }
        }
      })
    ).rejects.toBeTruthy();

    expect(listener).not.toHaveBeenCalled();
    window.removeEventListener('auth:unauthorized', listener);
  });
});
