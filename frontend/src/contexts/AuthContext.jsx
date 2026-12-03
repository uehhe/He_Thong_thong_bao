import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { getMe, login as loginApi } from '../api/authApi.js';
import {
  clearStoredToken,
  getStoredToken,
  setStoredToken
} from '../api/axiosClient.js';
import { useToast } from './ToastContext.jsx';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [admin, setAdmin] = useState(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const { showToast } = useToast();

  const logout = useCallback((silent = false) => {
    clearStoredToken();
    setAdmin(null);
    if (!silent) {
      showToast('Đã đăng xuất khỏi hệ thống', 'info');
    }
  }, [showToast]);

  // Kiểm tra JWT khi khởi động ứng dụng bằng GET /api/auth/me
  useEffect(() => {
    let isMounted = true;

    async function bootstrapAuth() {
      const token = getStoredToken();
      if (!token) {
        if (isMounted) setIsInitializing(false);
        return;
      }

      try {
        const profile = await getMe();
        if (isMounted) {
          setAdmin(profile);
        }
      } catch {
        clearStoredToken();
        if (isMounted) {
          setAdmin(null);
        }
      } finally {
        if (isMounted) {
          setIsInitializing(false);
        }
      }
    }

    bootstrapAuth();
    return () => {
      isMounted = false;
    };
  }, []);

  // Lắng nghe sự kiện JWT hết hạn hoặc bị từ chối từ Axios Response Interceptor
  useEffect(() => {
    const handleUnauthorized = (event) => {
      clearStoredToken();
      setAdmin(null);
      showToast(
        event?.detail?.message || 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại',
        'warning'
      );
    };

    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => {
      window.removeEventListener('auth:unauthorized', handleUnauthorized);
    };
  }, [showToast]);

  const login = useCallback(async ({ email, password }) => {
    const result = await loginApi({ email, password });
    setStoredToken(result.access_token);
    setAdmin(result.admin);
    return result.admin;
  }, []);

  return (
    <AuthContext.Provider
      value={{
        admin,
        isAuthenticated: Boolean(admin),
        isInitializing,
        login,
        logout
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth phải được sử dụng bên trong AuthProvider');
  }
  return ctx;
}
