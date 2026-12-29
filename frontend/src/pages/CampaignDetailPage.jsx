import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { extractApiErrorMessage } from '../api/axiosClient.js';
import {
  getCampaignById,
  listCampaignDeliveries,
  retryFailedDeliveries,
  startCampaign
} from '../api/campaignsApi.js';
import { DeliveryBreakdownChart } from '../components/charts/DeliveryBreakdownChart.jsx';
import { ConfirmModal } from '../components/common/ConfirmModal.jsx';
import { PaginationBar } from '../components/common/PaginationBar.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/common/StateFeedback.jsx';
import { StatusBadge } from '../components/common/StatusBadge.jsx';
import { useToast } from '../contexts/ToastContext.jsx';
import { formatDateTime } from '../utils/formatDate.js';

export function CampaignDetailPage() {
  const { id } = useParams();
  const { showToast } = useToast();

  const [campaign, setCampaign] = useState(null);
  const [isLoadingCampaign, setIsLoadingCampaign] = useState(true);
  const [campaignError, setCampaignError] = useState('');

  // Danh sách Delivery
  const [deliveries, setDeliveries] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [isLoadingDeliveries, setIsLoadingDeliveries] = useState(true);
  const [deliveriesError, setDeliveriesError] = useState('');

  // Modal xác nhận Start / Retry Failed & Modal chi tiết Delivery
  const [confirmAction, setConfirmAction] = useState(null); // 'start' | 'retry' | null
  const [isActionSubmitting, setIsActionSubmitting] = useState(false);
  const [selectedDelivery, setSelectedDelivery] = useState(null);

  const isPollingRef = useRef(false);

  const loadCampaign = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoadingCampaign(true);
      setCampaignError('');
      try {
        const data = await getCampaignById(id);
        setCampaign(data);
        return data;
      } catch (error) {
        setCampaignError(extractApiErrorMessage(error, 'Không thể tải thông tin chiến dịch'));
        return null;
      } finally {
        if (!silent) setIsLoadingCampaign(false);
      }
    },
    [id]
  );

  const loadDeliveries = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoadingDeliveries(true);
      setDeliveriesError('');
      try {
        const data = await listCampaignDeliveries(id, {
          page,
          limit: 20,
          status: statusFilter,
          q
        });
        setDeliveries(data.items);
        setPagination(data.pagination);
      } catch (error) {
        setDeliveriesError(extractApiErrorMessage(error, 'Không thể tải danh sách Delivery'));
      } finally {
        if (!silent) setIsLoadingDeliveries(false);
      }
    },
    [id, page, statusFilter, q]
  );

  useEffect(() => {
    loadCampaign(false);
  }, [loadCampaign]);

  useEffect(() => {
    loadDeliveries(false);
  }, [loadDeliveries]);

  const isPollingActive =
    campaign?.status === 'QUEUED' || campaign?.status === 'PROCESSING';

  // Polling tiến độ thực tế mỗi 3 giây khi chiến dịch đang QUEUED hoặc PROCESSING
  useEffect(() => {
    if (!isPollingActive) return undefined;

    const timer = setInterval(async () => {
      if (isPollingRef.current) return;
      isPollingRef.current = true;
      try {
        await Promise.all([loadCampaign(true), loadDeliveries(true)]);
      } finally {
        isPollingRef.current = false;
      }
    }, 3000);

    return () => clearInterval(timer);
  }, [isPollingActive, loadCampaign, loadDeliveries]);

  async function handleConfirmAction() {
    if (!confirmAction) return;
    setIsActionSubmitting(true);
    try {
      if (confirmAction === 'start') {
        const res = await startCampaign(id);
        showToast(res.message || 'Chiến dịch đã được đưa vào hàng đợi xử lý', 'success');
      } else if (confirmAction === 'retry') {
        const res = await retryFailedDeliveries(id);
        showToast(
          res.retried_count > 0
            ? `Đã đưa ${res.retried_count} Job thất bại vào hàng đợi chạy lại`
            : res.message || 'Không có Job thất bại cần chạy lại',
          res.retried_count > 0 ? 'success' : 'info'
        );
      }
      setConfirmAction(null);
      await Promise.all([loadCampaign(true), loadDeliveries(true)]);
    } catch (error) {
      showToast(extractApiErrorMessage(error, 'Thao tác thất bại'), 'error');
    } finally {
      setIsActionSubmitting(false);
    }
  }

  if (isLoadingCampaign) {
    return <LoadingState message="Đang tải chi tiết chiến dịch..." />;
  }

  if (campaignError) {
    return <ErrorState message={campaignError} onRetry={() => loadCampaign(false)} />;
  }

  if (!campaign) return null;

  const stats = campaign.stats || {
    total_deliveries: 0,
    pending: 0,
    processing: 0,
    sent: 0,
    failed: 0,
    success_rate: 0
  };
  const completedCount = stats.sent + stats.failed;
  const progressPercent =
    stats.total_deliveries > 0
      ? Math.round((completedCount / stats.total_deliveries) * 100)
      : 0;

  return (
    <div>
      {/* Header */}
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-4">
        <div>
          <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
            <h4 className="fw-bold mb-0">{campaign.name}</h4>
            <StatusBadge status={campaign.status} />
            {isPollingActive && (
              <span className="badge bg-primary-subtle text-primary-emphasis">
                <span className="spinner-grow spinner-grow-sm me-1" aria-hidden="true" />
                Đang theo dõi tiến độ
              </span>
            )}
          </div>
          <p className="text-muted small mb-0">
            Tiêu đề: <strong>{campaign.subject}</strong> · Tạo bởi:{' '}
            <strong>{campaign.creator?.name}</strong> ({campaign.creator?.email})
          </p>
        </div>

        <div className="d-flex flex-wrap gap-2">
          <Link to="/campaigns" className="btn btn-outline-secondary">
            <i className="bi bi-arrow-left me-1" />
            Quay lại
          </Link>
          <button
            type="button"
            className="btn btn-outline-primary"
            onClick={() => Promise.all([loadCampaign(true), loadDeliveries(true)])}
          >
            <i className="bi bi-arrow-clockwise me-1" />
            Làm mới
          </button>
          {campaign.status === 'DRAFT' && (
            <button
              type="button"
              className="btn btn-success"
              onClick={() => setConfirmAction('start')}
            >
              <i className="bi bi-play-fill me-1" />
              Khởi chạy chiến dịch
            </button>
          )}
          {stats.failed > 0 && (
            <button
              type="button"
              className="btn btn-warning"
              onClick={() => setConfirmAction('retry')}
            >
              <i className="bi bi-arrow-repeat me-1" />
              Chạy lại Job thất bại ({stats.failed})
            </button>
          )}
        </div>
      </div>

      {/* Metadata + Chart */}
      <div className="row g-4 mb-4">
        <div className="col-12 col-lg-7">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-body">
              <div className="row g-2 mb-3 text-center">
                <div className="col-6 col-sm-3">
                  <div className="p-2 rounded bg-light border">
                    <div className="small text-muted">Tổng Job</div>
                    <div className="fs-4 fw-bold">{stats.total_deliveries}</div>
                  </div>
                </div>
                <div className="col-6 col-sm-3">
                  <div className="p-2 rounded bg-success-subtle border border-success-subtle">
                    <div className="small text-success-emphasis">Sent</div>
                    <div className="fs-4 fw-bold text-success">{stats.sent}</div>
                  </div>
                </div>
                <div className="col-6 col-sm-3">
                  <div className="p-2 rounded bg-secondary-subtle border border-secondary-subtle">
                    <div className="small text-secondary-emphasis">Pending / Proc</div>
                    <div className="fs-4 fw-bold">{stats.pending + stats.processing}</div>
                  </div>
                </div>
                <div className="col-6 col-sm-3">
                  <div className="p-2 rounded bg-danger-subtle border border-danger-subtle">
                    <div className="small text-danger-emphasis">Failed</div>
                    <div className="fs-4 fw-bold text-danger">{stats.failed}</div>
                  </div>
                </div>
              </div>

              <div className="mb-3">
                <div className="d-flex justify-content-between small mb-1">
                  <span>Tiến độ hoàn tất ({completedCount}/{stats.total_deliveries})</span>
                  <strong>{progressPercent}% · Thành công: {stats.success_rate}%</strong>
                </div>
                <div className="progress" style={{ height: '10px' }}>
                  <div
                    className="progress-bar bg-success"
                    style={{
                      width:
                        stats.total_deliveries > 0
                          ? `${(stats.sent / stats.total_deliveries) * 100}%`
                          : '0%'
                    }}
                  />
                  <div
                    className="progress-bar bg-danger"
                    style={{
                      width:
                        stats.total_deliveries > 0
                          ? `${(stats.failed / stats.total_deliveries) * 100}%`
                          : '0%'
                    }}
                  />
                </div>
              </div>

              <div className="row g-2 small text-muted mb-3">
                <div className="col-12 col-sm-4">
                  <strong>Tạo lúc:</strong> {formatDateTime(campaign.created_at)}
                </div>
                <div className="col-12 col-sm-4">
                  <strong>Bắt đầu:</strong> {formatDateTime(campaign.started_at)}
                </div>
                <div className="col-12 col-sm-4">
                  <strong>Hoàn tất:</strong> {formatDateTime(campaign.finished_at)}
                </div>
              </div>

              <div>
                <div className="small fw-semibold text-muted mb-1">Nội dung thông báo:</div>
                <div
                  className="p-3 rounded bg-light border small"
                  style={{ whiteSpace: 'pre-wrap' }}
                >
                  {campaign.content}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="col-12 col-lg-5">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-header bg-white py-3">
              <h6 className="fw-semibold mb-0">Biểu đồ trạng thái gửi</h6>
            </div>
            <div className="card-body d-flex flex-column justify-content-center">
              <DeliveryBreakdownChart
                sent={stats.sent}
                pending={stats.pending}
                processing={stats.processing}
                failed={stats.failed}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Bộ lọc Delivery */}
      <div className="card border-0 shadow-sm mb-3">
        <div className="card-body">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setQ(searchInput.trim());
            }}
            className="row g-2 align-items-end"
          >
            <div className="col-12 col-md-5">
              <label htmlFor="delivery-search" className="form-label small text-muted mb-1">
                Tìm theo email hoặc tên người nhận
              </label>
              <input
                id="delivery-search"
                type="text"
                className="form-control"
                placeholder="Nhập email hoặc tên..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>
            <div className="col-12 col-md-4">
              <label htmlFor="delivery-status" className="form-label small text-muted mb-1">
                Lọc trạng thái Job
              </label>
              <select
                id="delivery-status"
                className="form-select"
                value={statusFilter}
                onChange={(e) => {
                  setPage(1);
                  setStatusFilter(e.target.value);
                }}
              >
                <option value="">Tất cả trạng thái</option>
                <option value="PENDING">PENDING</option>
                <option value="PROCESSING">PROCESSING</option>
                <option value="SENT">SENT</option>
                <option value="FAILED">FAILED</option>
              </select>
            </div>
            <div className="col-12 col-md-3 d-flex gap-2">
              <button type="submit" className="btn btn-primary flex-grow-1">
                <i className="bi bi-search me-1" />
                Tra cứu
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

      {/* Bảng danh sách Delivery */}
      <div className="card table-card bg-white">
        <div className="card-header bg-white py-3">
          <h6 className="fw-semibold mb-0">Danh sách người nhận & trạng thái từng Delivery</h6>
        </div>
        <div className="card-body">
          {isLoadingDeliveries ? (
            <LoadingState message="Đang tải danh sách Delivery..." />
          ) : deliveriesError ? (
            <ErrorState message={deliveriesError} onRetry={() => loadDeliveries(false)} />
          ) : deliveries.length === 0 ? (
            <EmptyState
              icon="bi-envelope-slash"
              title="Không có bản ghi Delivery phù hợp"
              description="Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc trạng thái."
            />
          ) : (
            <>
              <div className="table-responsive">
                <table className="table table-hover align-middle mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>ID</th>
                      <th>Người nhận</th>
                      <th>Trạng thái</th>
                      <th className="text-center">Lần thử</th>
                      <th className="text-center">Retry</th>
                      <th>Thời gian gửi</th>
                      <th>Lỗi gần nhất</th>
                      <th className="text-end">Chi tiết</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deliveries.map((d) => (
                      <tr key={d.id}>
                        <td className="text-muted">#{d.id}</td>
                        <td>
                          <div className="fw-medium">{d.recipient_name}</div>
                          <small className="text-muted">
                            <code>{d.recipient_email}</code>
                          </small>
                        </td>
                        <td>
                          <StatusBadge status={d.status} />
                        </td>
                        <td className="text-center">{d.attempt_count}</td>
                        <td className="text-center">
                          {d.retry_count} / {d.max_retries}
                        </td>
                        <td className="small text-muted">{formatDateTime(d.sent_at)}</td>
                        <td className="small text-danger" style={{ maxWidth: '240px' }}>
                          {d.error_message ? (
                            <span className="text-truncate d-inline-block" style={{ maxWidth: '220px' }}>
                              {d.error_message}
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="text-end">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-primary"
                            onClick={() => setSelectedDelivery(d)}
                          >
                            <i className="bi bi-eye me-1" />
                            Xem
                          </button>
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

      {/* Modal Chi tiết Delivery (hiển thị chính xác các trường Backend cung cấp) */}
      {selectedDelivery && (
        <>
          <div className="modal fade show d-block" tabIndex="-1" role="dialog" aria-modal="true">
            <div className="modal-dialog modal-lg modal-dialog-centered">
              <div className="modal-content shadow">
                <div className="modal-header">
                  <h5 className="modal-title fw-semibold">
                    Chi tiết Delivery #{selectedDelivery.id}
                  </h5>
                  <button
                    type="button"
                    className="btn-close"
                    aria-label="Đóng"
                    onClick={() => setSelectedDelivery(null)}
                  />
                </div>
                <div className="modal-body">
                  <div className="row g-3">
                    <div className="col-12 col-md-6">
                      <div className="small text-muted">Tên người nhận (recipient_name)</div>
                      <div className="fw-semibold">{selectedDelivery.recipient_name}</div>
                    </div>
                    <div className="col-12 col-md-6">
                      <div className="small text-muted">Email (recipient_email)</div>
                      <div>
                        <code>{selectedDelivery.recipient_email}</code>
                      </div>
                    </div>
                    <div className="col-6 col-md-3">
                      <div className="small text-muted">Trạng thái (status)</div>
                      <div className="mt-1">
                        <StatusBadge status={selectedDelivery.status} />
                      </div>
                    </div>
                    <div className="col-6 col-md-3">
                      <div className="small text-muted">Số lần thử (attempt_count)</div>
                      <div className="fw-semibold">{selectedDelivery.attempt_count}</div>
                    </div>
                    <div className="col-6 col-md-3">
                      <div className="small text-muted">Số lần retry (retry_count)</div>
                      <div className="fw-semibold">{selectedDelivery.retry_count}</div>
                    </div>
                    <div className="col-6 col-md-3">
                      <div className="small text-muted">Giới hạn retry (max_retries)</div>
                      <div className="fw-semibold">{selectedDelivery.max_retries}</div>
                    </div>
                    <div className="col-12 col-md-6">
                      <div className="small text-muted">Thời điểm khả dụng (available_at)</div>
                      <div className="small">{formatDateTime(selectedDelivery.available_at)}</div>
                    </div>
                    <div className="col-12 col-md-6">
                      <div className="small text-muted">Thời điểm gửi thành công (sent_at)</div>
                      <div className="small">{formatDateTime(selectedDelivery.sent_at)}</div>
                    </div>
                    <div className="col-12 col-md-6">
                      <div className="small text-muted">Thời điểm tạo (created_at)</div>
                      <div className="small">{formatDateTime(selectedDelivery.created_at)}</div>
                    </div>
                    <div className="col-12 col-md-6">
                      <div className="small text-muted">Cập nhật gần nhất (updated_at)</div>
                      <div className="small">{formatDateTime(selectedDelivery.updated_at)}</div>
                    </div>
                    <div className="col-12">
                      <div className="small text-muted mb-1">Thông báo lỗi (error_message)</div>
                      <div className="p-2 rounded bg-light border small text-break">
                        {selectedDelivery.error_message || 'Không có lỗi'}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setSelectedDelivery(null)}
                  >
                    Đóng
                  </button>
                </div>
              </div>
            </div>
          </div>
          <div className="modal-backdrop fade show" />
        </>
      )}

      <ConfirmModal
        show={Boolean(confirmAction)}
        title={confirmAction === 'start' ? 'Xác nhận khởi chạy chiến dịch' : 'Xác nhận chạy lại Job thất bại'}
        message={
          confirmAction === 'start'
            ? `Đưa "${campaign.name}" (${stats.total_deliveries} người nhận) vào hàng đợi gửi thông báo?`
            : `Đưa ${stats.failed} Job FAILED của "${campaign.name}" về trạng thái PENDING để gửi lại?`
        }
        confirmLabel={confirmAction === 'start' ? 'Khởi chạy' : 'Chạy lại ngay'}
        confirmVariant={confirmAction === 'start' ? 'success' : 'warning'}
        isSubmitting={isActionSubmitting}
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
