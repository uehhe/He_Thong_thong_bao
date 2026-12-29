import { createContext, useCallback, useContext, useState } from 'react';

const ToastContext = createContext(null);

const VARIANT_STYLES = {
  success: { bg: 'text-bg-success', icon: 'bi-check-circle-fill', title: 'Thành công' },
  error: { bg: 'text-bg-danger', icon: 'bi-exclamation-triangle-fill', title: 'Lỗi' },
  warning: { bg: 'text-bg-warning', icon: 'bi-exclamation-circle-fill', title: 'Cảnh báo' },
  info: { bg: 'text-bg-primary', icon: 'bi-info-circle-fill', title: 'Thông báo' }
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message, variant = 'info', durationMs = 4000) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, message, variant }]);
      if (durationMs > 0) {
        setTimeout(() => removeToast(id), durationMs);
      }
    },
    [removeToast]
  );

  return (
    <ToastContext.Provider value={{ showToast, removeToast }}>
      {children}
      <div
        className="toast-container position-fixed top-0 end-0 p-3 toast-stack"
        aria-live="polite"
        aria-atomic="true"
      >
        {toasts.map((toast) => {
          const style = VARIANT_STYLES[toast.variant] || VARIANT_STYLES.info;
          return (
            <div key={toast.id} className={`toast show border-0 shadow ${style.bg}`} role="alert">
              <div className="d-flex align-items-center justify-content-between p-3 gap-2">
                <div className="d-flex align-items-center gap-2">
                  <i className={`bi ${style.icon}`} />
                  <div>
                    <strong className="me-1">{style.title}:</strong>
                    <span>{toast.message}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-close btn-close-white"
                  aria-label="Đóng"
                  onClick={() => removeToast(toast.id)}
                />
              </div>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast phải được sử dụng bên trong ToastProvider');
  }
  return ctx;
}
