import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { extractApiErrorMessage } from '../api/axiosClient.js';
import { listCampaigns } from '../api/campaignsApi.js';
import { getHealthReady } from '../api/healthApi.js';
import { listRecipients } from '../api/recipientsApi.js';
import { CampaignStatsBarChart } from '../components/charts/CampaignStatsBarChart.jsx';
import { DeliveryBreakdownChart } from '../components/charts/DeliveryBreakdownChart.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/common/StateFeedback.jsx';
import { StatusBadge } from '../components/common/StatusBadge.jsx';
import { formatDateTime } from '../utils/formatDate.js';

export function DashboardPage() {
  const [campaigns, setCampaigns] = useState([]);
  const [totalCampaigns, setTotalCampaigns] = useState(0);
  const [recipientSummary, setRecipientSummary] = useState({
    total: 0,
    eligible: 0,
    unsubscribed: 0
  });
  const [dbHealth, setDbHealth] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const isFetchingRef = useRef(false);

  const loadDashboard = useCallback(async (isBackgroundPoll = false) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;

    if (!isBackgroundPoll) {
      setIsLoading(true);
    }
    setErrorMsg('');

    try {
      const [campRes, allRecRes, eligibleRecRes, unsubRecRes, healthRes] = await Promise.all([
        listCampaigns({ page: 1, limit: 100 }),
        listRecipients({ page: 1, limit: 1, status: 'all' }),
        listRecipients({ page: 1, limit: 1, status: 'eligible' }),
        listRecipients({ page: 1, limit: 1, status: 'unsubscribed' }),
        getHealthReady().catch(() => null)
      ]);

      setCampaigns(campRes.items || []);
      setTotalCampaigns(campRes.pagination?.total || 0);
      setRecipientSummary({
        total: allRecRes.pagination?.total || 0,
        eligible: eligibleRecRes.pagination?.total || 0,
        unsubscribed: unsubRecRes.pagination?.total || 0
      });
      setDbHealth(healthRes);
    } catch (error) {
      setErrorMsg(extractApiErrorMessage(error, 'Không thể tải dữ liệu Dashboard'));
    } finally {
      isFetchingRef.current = false;
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard(false);
  }, [loadDashboard]);

  const hasActiveCampaigns = useMemo(
    () => campaigns.some((c) => c.status === 'QUEUED' || c.status === 'PROCESSING'),
    [campaigns]
  );

  // Tự động cập nhật Dashboard nếu có chiến dịch đang QUEUED hoặc PROCESSING
  useEffect(() => {
    if (!hasActiveCampaigns) return undefined;
    const timer = setInterval(() => {
      loadDashboard(true);
    }, 4000);
    return () => clearInterval(timer);
  }, [hasActiveCampaigns, loadDashboard]);

  const aggregate = useMemo(() => {
    let sent = 0;
    let pending = 0;
    let processing = 0;
    let failed = 0;
    let total = 0;

    for (const c of campaigns) {
      sent += Number(c.stats?.sent || 0);
      pending += Number(c.stats?.pending || 0);
      processing += Number(c.stats?.processing || 0);
      failed += Number(c.stats?.failed || 0);
      total += Number(c.stats?.total_deliveries || 0);
    }

    const successRate = total > 0 ? ((sent / total) * 100).toFixed(1) : '0.0';
    return { sent, pending, processing, failed, total, successRate };
  }, [campaigns]);

  if (isLoading) {
    return <LoadingState message="Đang tải thống kê thực tế từ hệ thống..." />;
  }

  if (errorMsg) {
    return <ErrorState message={errorMsg} onRetry={() => loadDashboard(false)} />;
  }

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
        <div>
          <h4 className="fw-bold mb-1">Dashboard Tổng Quan</h4>
          <p className="text-muted small mb-0">
            Số liệu thống kê trực tiếp từ MySQL {dbHealth?.database?.version || '8.4'}
            {hasActiveCampaigns && (
              <span className="ms-2 badge bg-primary-subtle text-primary-emphasis">
                <i className="bi bi-arrow-repeat me-1" />
                Đang tự động cập nhật tiến độ
              </span>
            )}
          </p>
        </div>
        <div className="d-flex gap-2">
          <button
            type="button"
            className="btn btn-outline-secondary"
            onClick={() => loadDashboard(false)}
          >
            <i className="bi bi-arrow-clockwise me-1" />
            Làm mới
          </button>
          <Link to="/campaigns/new" className="btn btn-primary">
            <i className="bi bi-plus-circle me-2" />
            Tạo chiến dịch mới
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="row g-3 mb-4">
        <div className="col-12 col-sm-6 col-xl-3">
          <div className="card kpi-card bg-white h-100">
            <div className="card-body d-flex align-items-center justify-content-between">
              <div>
                <div className="text-muted small">Tổng chiến dịch</div>
                <div className="fs-3 fw-bold">{totalCampaigns}</div>
                <small className="text-muted">Tổng {aggregate.total} lượt gửi</small>
              </div>
              <span className="kpi-icon bg-primary-subtle text-primary">
                <i className="bi bi-megaphone-fill" />
              </span>
            </div>
          </div>
        </div>

        <div className="col-12 col-sm-6 col-xl-3">
          <div className="card kpi-card bg-white h-100">
            <div className="card-body d-flex align-items-center justify-content-between">
              <div>
                <div className="text-muted small">Người nhận</div>
                <div className="fs-3 fw-bold">{recipientSummary.total}</div>
                <small className="text-success">
                  {recipientSummary.eligible} đủ điều kiện · {recipientSummary.unsubscribed} hủy ĐK
                </small>
              </div>
              <span className="kpi-icon bg-info-subtle text-info">
                <i className="bi bi-people-fill" />
              </span>
            </div>
          </div>
        </div>

        <div className="col-12 col-sm-6 col-xl-3">
          <div className="card kpi-card bg-white h-100">
            <div className="card-body d-flex align-items-center justify-content-between">
              <div>
                <div className="text-muted small">Đã gửi thành công (Sent)</div>
                <div className="fs-3 fw-bold text-success">{aggregate.sent}</div>
                <small className="text-muted">Tỷ lệ thành công: {aggregate.successRate}%</small>
              </div>
              <span className="kpi-icon bg-success-subtle text-success">
                <i className="bi bi-check2-circle" />
              </span>
            </div>
          </div>
        </div>

        <div className="col-12 col-sm-6 col-xl-3">
          <div className="card kpi-card bg-white h-100">
            <div className="card-body d-flex align-items-center justify-content-between">
              <div>
                <div className="text-muted small">Cần xử lý (Pending / Failed)</div>
                <div className="fs-3 fw-bold text-danger">
                  {aggregate.pending + aggregate.processing}{' '}
                  <span className="fs-6 text-muted">/</span> {aggregate.failed}
                </div>
                <small className="text-muted">
                  Chờ xử lý: {aggregate.pending + aggregate.processing} · Lỗi: {aggregate.failed}
                </small>
              </div>
              <span className="kpi-icon bg-danger-subtle text-danger">
                <i className="bi bi-exclamation-triangle-fill" />
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="row g-4 mb-4">
        <div className="col-12 col-lg-7">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-header bg-white border-bottom py-3">
              <h6 className="fw-semibold mb-0">So sánh kết quả các chiến dịch gần nhất</h6>
            </div>
            <div className="card-body">
              <CampaignStatsBarChart campaigns={campaigns} />
            </div>
          </div>
        </div>

        <div className="col-12 col-lg-5">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-header bg-white border-bottom py-3">
              <h6 className="fw-semibold mb-0">Tỷ lệ Sent / Pending / Processing / Failed</h6>
            </div>
            <div className="card-body">
              <DeliveryBreakdownChart
                sent={aggregate.sent}
                pending={aggregate.pending}
                processing={aggregate.processing}
                failed={aggregate.failed}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Recent Campaigns */}
      <div className="card table-card bg-white">
        <div className="card-header bg-white border-bottom py-3 d-flex justify-content-between align-items-center">
          <h6 className="fw-semibold mb-0">Chiến dịch gần đây</h6>
          <Link to="/campaigns" className="btn btn-sm btn-outline-primary">
            Xem tất cả
          </Link>
        </div>
        <div className="card-body">
          {campaigns.length === 0 ? (
            <EmptyState
              icon="bi-megaphone"
              title="Chưa có chiến dịch nào"
              description="Tạo chiến dịch đầu tiên để gửi thông báo tới danh sách người nhận."
              action={
                <Link to="/campaigns/new" className="btn btn-sm btn-primary">
                  Tạo chiến dịch ngay
                </Link>
              }
            />
          ) : (
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Chiến dịch</th>
                    <th>Trạng thái</th>
                    <th className="text-center">Sent</th>
                    <th className="text-center">Pending</th>
                    <th className="text-center">Failed</th>
                    <th>Tỷ lệ thành công</th>
                    <th>Thời gian tạo</th>
                    <th className="text-end">Chi tiết</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.slice(0, 5).map((c) => (
                    <tr key={c.id}>
                      <td>
                        <div className="fw-semibold">{c.name}</div>
                        <small className="text-muted">{c.subject}</small>
                      </td>
                      <td>
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="text-center text-success fw-semibold">{c.stats?.sent || 0}</td>
                      <td className="text-center text-secondary">
                        {(c.stats?.pending || 0) + (c.stats?.processing || 0)}
                      </td>
                      <td className="text-center text-danger fw-semibold">{c.stats?.failed || 0}</td>
                      <td>{c.stats?.success_rate || 0}%</td>
                      <td className="small text-muted">{formatDateTime(c.created_at)}</td>
                      <td className="text-end">
                        <Link to={`/campaigns/${c.id}`} className="btn btn-sm btn-outline-primary">
                          Mở
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
