import axios from 'axios';

export const TOKEN_STORAGE_KEY = 'notification_admin_token';
export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api';

let unauthorizedNotified = false;

export function getStoredToken() {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token) {
  unauthorizedNotified = false;
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
}

export function clearStoredToken() {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
}

/**
 * Chuẩn hóa thông báo lỗi trả về từ Backend Campaign API hoặc lỗi mạng.
 */
export function extractApiErrorMessage(error, fallback = 'Đã xảy ra lỗi không xác định') {
  const apiError = error?.response?.data?.error;
  if (apiError?.message) {
    if (Array.isArray(apiError.details) && apiError.details.length > 0) {
      const firstDetail = apiError.details[0]?.message;
      if (firstDetail) {
        return `${apiError.message}: ${firstDetail}`;
      }
    }
    return apiError.message;
  }
  if (error?.code === 'ERR_NETWORK' || !error?.response) {
    return 'Không thể kết nối tới Backend API (http://localhost:3000/api)';
  }
  return error?.message || fallback;
}

const axiosClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json'
  }
});

// Tự động đính kèm JWT Bearer token vào mỗi request
axiosClient.interceptors.request.use(
  (config) => {
    const token = getStoredToken();
    if (token) {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Tự động xử lý khi JWT hết hạn / không hợp lệ (401) hoặc tài khoản bị vô hiệu hóa (403 ADMIN_DISABLED)
axiosClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const errorCode = error?.response?.data?.error?.code;
    const requestUrl = String(error?.config?.url || '');
    const isLoginRequest = requestUrl.includes('/auth/login');

    if (!isLoginRequest && (status === 401 || (status === 403 && errorCode === 'ADMIN_DISABLED'))) {
      clearStoredToken();
      if (!unauthorizedNotified) {
        unauthorizedNotified = true;
        window.dispatchEvent(
          new CustomEvent('auth:unauthorized', {
            detail: {
              code: errorCode || 'UNAUTHORIZED',
              message:
                errorCode === 'ADMIN_DISABLED'
                  ? 'Tài khoản quản trị viên đã bị vô hiệu hóa'
                  : 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ, vui lòng đăng nhập lại'
            }
          })
        );
      }
    }

    return Promise.reject(error);
  }
);

export default axiosClient;
