import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Header } from './Header.jsx';
import { Sidebar, SidebarContent } from './Sidebar.jsx';

export function AdminLayout() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="admin-shell d-flex">
      <Sidebar />

      {/* Mobile Offcanvas Sidebar */}
      {mobileMenuOpen && (
        <>
          <div
            className="offcanvas offcanvas-start show admin-sidebar"
            tabIndex="-1"
            role="dialog"
            aria-modal="true"
            style={{ visibility: 'visible' }}
          >
            <div className="d-flex justify-content-end p-2">
              <button
                type="button"
                className="btn-close btn-close-white"
                aria-label="Đóng menu"
                onClick={() => setMobileMenuOpen(false)}
              />
            </div>
            <SidebarContent onNavigate={() => setMobileMenuOpen(false)} />
          </div>
          <div
            className="offcanvas-backdrop fade show d-lg-none"
            onClick={() => setMobileMenuOpen(false)}
          />
        </>
      )}

      <div className="flex-grow-1 d-flex flex-column min-w-0">
        <Header onOpenMobileMenu={() => setMobileMenuOpen(true)} />
        <main className="flex-grow-1 p-3 p-lg-4">
          <div className="container-fluid px-0">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
