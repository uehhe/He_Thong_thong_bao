import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { extractApiErrorMessage } from '../api/axiosClient.js';
import { listCampaigns, startCampaign } from '../api/campaignsApi.js';
import { ConfirmModal } from '../components/common/ConfirmModal.jsx';
import { PaginationBar } from '../components/common/PaginationBar.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/common/StateFeedback.jsx';
import { StatusBadge } from '../components/common/StatusBadge.jsx';
import { useToast } from '../contexts/ToastContext.jsx';
import { formatDateTime } from '../utils/formatDate.js';

export function CampaignListPage() {
  const { showToast } = useToast();

  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const [startTarget, setStartTarget] = useState(null);
  const [isStarting, setIsStarting] = useState(false);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const data = await listCampaigns({ page, limit: 15, q, status: statusFilter });
      setItems(data.items);
      setPagination(data.pagination);
    } catch (error) {
      setErrorMsg(extractApiErrorMessage(error, 'Không thể tải danh sách chiến dịch'));
    } finally {
      setIsLoading(false);
    }
  }, [page, q, statusFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function handleSearchSubmit(e) {
    e.preventDefault();
    setPage(1);
    setQ(searchInput.trim());
  }

  async function handleConfirmStart() {
    if (!startTarget) return;
    setIsStarting(true);
    try {
      const res = await startCampaign(startTarget.id);
      showToast(res.message || 'Đã đưa chiến dịch vào hàng đợi xử lý', 'success');
      setStartTarget(null);
      await loadData();
    } catch (error) {
      showToast(extractApiErrorMessage(error, 'Không thể khởi chạy chiến dịch'), 'error');
    } finally {
      setIsStarting(false);
    }
  }

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
        <div>
          <h4 className="fw-bold mb-1">Danh sách chiến dịch</h4>
          <p className="text-muted small mb-0">
            Theo dõi trạng thái, thống kê lượt gửi và khởi chạy chiến dịch thông báo
          </p>
        </div>
        <Link to="/campaigns/new" className="btn btn-primary">
          <i className="bi bi-plus-circle-fill me-2" />
          Tạo chiến dịch mới
        </Link>
      </div>

      {/* Bộ lọc */}
      <div className="card border-0 shadow-sm mb-3">
        <div className="card-body">
          <form onSubmit={handleSearchSubmit} className="row g-2 align-items-end">
            <div className="col-12 col-md-5">
              <label htmlFor="campaign-search" className="form-label small text-muted mb-1">
                Tìm kiếm theo tên chiến dịch
              </label>
              <input
                id="campaign-search"
                type="text"
                className="form-control"
                placeholder="Nhập tên chiến dịch..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>
            <div className="col-12 col-md-4">
              <label htmlFor="campaign-status" className="form-label small text-muted mb-1">
                Lọc trạng thái
              </label>
              <select
                id="campaign-status"
                className="form-select"
                value={statusFilter}
                onChange={(e) => {
                  setPage(1);
                  setStatusFilter(e.target.value);
                }}
              >
                <option value="">Tất cả trạng thái</option>
                <option value="DRAFT">DRAFT</option>
                <option value="QUEUED">QUEUED</option>
                <option value="PROCESSING">PROCESSING</option>
                <option value="COMPLETED">COMPLETED</option>
                <option value="COMPLETED_WITH_ERRORS">COMPLETED_WITH_ERRORS</option>
                <option value="CANCELLED">CANCELLED</option>
              </select>
            </div>
            <div className="col-12 col-md-3 d-flex gap-2">
              <button type="submit" className="btn btn-primary flex-grow-1">
                <i className="bi bi-search me-1" />
                Tìm kiếm
              </button>
              <button
                type="button"
                className="btn btn-outline-secondary"
                onClick={() => {
                  setSearchInput('');
                  setQ('');
                  setStatusFilter('');
                  setPage(1);
                }}
              >
                Đặt lại
              </button>
            </div>
          </form>
        </div>
      </div>

      <div className="card table-card bg-white">
        <div className="card-body">
          {isLoading ? (
            <LoadingState message="Đang tải danh sách chiến dịch..." />
          ) : errorMsg ? (
            <ErrorState message={errorMsg} onRetry={loadData} />
          ) : items.length === 0 ? (
            <EmptyState
              icon="bi-megaphone"
              title="Chưa có chiến dịch phù hợp"
              description="Tạo chiến dịch mới để bắt đầu gửi thông báo tới người nhận."
              action={
                <Link to="/campaigns/new" className="btn btn-sm btn-primary">
                  Tạo chiến dịch mới
                </Link>
              }
            />
          ) : (
            <>
              <div className="table-responsive">
                <table className="table table-hover align-middle mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>ID</th>
                      <th>Tên chiến dịch & Tiêu đề</th>
                      <th>Trạng thái</th>
                      <th className="text-center">Tổng</th>
                      <th className="text-center">Sent</th>
                      <th className="text-center">Pending</th>
                      <th className="text-center">Failed</th>
                      <th>Tỷ lệ</th>
                      <th>Ngày tạo</th>
                      <th className="text-end">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((c) => (
                      <tr key={c.id}>
                        <td className="text-muted">#{c.id}</td>
                        <td>
                          <Link to={`/campaigns/${c.id}`} className="fw-semibold text-decoration-none">
                            {c.name}
                          </Link>
                          <div className="small text-muted">{c.subject}</div>
                        </td>
                        <td>
                          <StatusBadge status={c.status} />
                        </td>
                        <td className="text-center fw-medium">{c.stats?.total_deliveries || 0}</td>
                        <td className="text-center text-success fw-semibold">{c.stats?.sent || 0}</td>
                        <td className="text-center text-secondary">
                          {(c.stats?.pending || 0) + (c.stats?.processing || 0)}
                        </td>
                        <td className="text-center text-danger fw-semibold">{c.stats?.failed || 0}</td>
                        <td>{c.stats?.success_rate || 0}%</td>
                        <td className="small text-muted">{formatDateTime(c.created_at)}</td>
                        <td className="text-end">
                          <div className="btn-group btn-group-sm">
                            {c.status === 'DRAFT' && (
                              <button
                                type="button"
                                className="btn btn-success"
                                onClick={() => setStartTarget(c)}
                              >
                                <i className="bi bi-play-fill me-1" />
                                Khởi chạy
                              </button>
                            )}
                            <Link to={`/campaigns/${c.id}`} className="btn btn-outline-primary">
                              Chi tiết
                            </Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar pagination={pagination} onPageChange={setPage} />
            </>
          )}
        </div>
      </div>

      <ConfirmModal
        show={Boolean(startTarget)}
        title="Khởi chạy chiến dịch"
        message={`Xác nhận đưa chiến dịch "${startTarget?.name}" (${startTarget?.stats?.total_deliveries || 0} người nhận) vào hàng đợi gửi thông báo?`}
        confirmLabel="Khởi chạy ngay"
        confirmVariant="success"
        isSubmitting={isStarting}
        onConfirm={handleConfirmStart}
        onCancel={() => setStartTarget(null)}
      />
    </div>
  );
}
