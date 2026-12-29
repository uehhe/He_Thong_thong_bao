import { useEffect, useState } from 'react';
import { getHealthReady } from '../../api/healthApi.js';
import { useAuth } from '../../contexts/AuthContext.jsx';

export function Header({ onOpenMobileMenu }) {
  const { admin, logout } = useAuth();
  const [dbReady, setDbReady] = useState(null);

  useEffect(() => {
    let mounted = true;
    getHealthReady()
      .then((data) => {
        if (mounted) setDbReady(Boolean(data?.database?.connected));
      })
      .catch(() => {
        if (mounted) setDbReady(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <header className="admin-header px-3 px-lg-4 py-3 d-flex align-items-center justify-content-between gap-3">
      <div className="d-flex align-items-center gap-2">
        <button
          type="button"
          className="btn btn-outline-secondary d-lg-none"
          aria-label="Mở menu"
          onClick={onOpenMobileMenu}
        >
          <i className="bi bi-list fs-5" />
        </button>
        <div>
          <h6 className="mb-0 fw-semibold text-dark">Hệ Thống Gửi Thông Báo Hàng Loạt</h6>
          <small className="text-muted d-none d-sm-inline">
            Bảng điều khiển quản trị chiến dịch
          </small>
        </div>
      </div>

      <div className="d-flex align-items-center gap-3">
        {dbReady !== null && (
          <span
            className={`badge rounded-pill d-none d-md-inline-flex align-items-center gap-1 ${
              dbReady
                ? 'bg-success-subtle text-success-emphasis border border-success-subtle'
                : 'bg-danger-subtle text-danger-emphasis border border-danger-subtle'
            }`}
          >
            <i className={`bi ${dbReady ? 'bi-database-check' : 'bi-database-x'}`} />
            {dbReady ? 'API & MySQL Sẵn sàng' : 'Mất kết nối API'}
          </span>
        )}

        <div className="d-flex align-items-center gap-2">
          <div className="text-end d-none sm-block d-sm-block">
            <div className="small fw-semibold lh-sm">{admin?.name || 'Admin'}</div>
            <div className="text-muted" style={{ fontSize: '0.75rem' }}>
              {admin?.email}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-outline-danger"
            onClick={() => logout(false)}
          >
            <i className="bi bi-box-arrow-right me-1" />
            <span className="d-none d-sm-inline">Đăng xuất</span>
          </button>
        </div>
      </div>
    </header>
  );
}
