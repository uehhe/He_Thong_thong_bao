import { NavLink } from 'react-router-dom';

const NAV_ITEMS = [
  { to: '/dashboard', icon: 'bi-speedometer2', label: 'Dashboard' },
  { to: '/recipients', icon: 'bi-people-fill', label: 'Người nhận', end: true },
  { to: '/recipients/import', icon: 'bi-file-earmark-spreadsheet', label: 'Nhập danh sách CSV' },
  { to: '/campaigns', icon: 'bi-megaphone-fill', label: 'Chiến dịch', end: true },
  { to: '/campaigns/new', icon: 'bi-plus-circle-fill', label: 'Tạo chiến dịch' }
];

export function SidebarContent({ onNavigate = null }) {
  return (
    <div className="d-flex flex-column h-100 p-3">
      <div className="d-flex align-items-center gap-2 px-2 pb-3 mb-3 border-bottom border-secondary border-opacity-25">
        <div className="rounded-2 bg-primary text-white p-2 d-inline-flex">
          <i className="bi bi-send-check-fill" />
        </div>
        <div>
          <div className="fw-bold text-white lh-sm">Notification</div>
          <small className="text-secondary">Admin Client</small>
        </div>
      </div>

      <nav className="nav flex-column gap-1 flex-grow-1" aria-label="Điều hướng quản trị">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={() => onNavigate?.()}
            className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
          >
            <i className={`bi ${item.icon}`} />
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="pt-3 border-top border-secondary border-opacity-25 px-2">
        <small className="text-secondary d-block">Đề tài 11 – Phát triển Ứng dụng Phân tán</small>
      </div>
    </div>
  );
}

export function Sidebar() {
  return (
    <aside className="admin-sidebar d-none d-lg-flex flex-column">
      <SidebarContent />
    </aside>
  );
}
