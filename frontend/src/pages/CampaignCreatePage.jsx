import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { extractApiErrorMessage } from '../api/axiosClient.js';
import { createCampaign } from '../api/campaignsApi.js';
import { listRecipients } from '../api/recipientsApi.js';
import { PaginationBar } from '../components/common/PaginationBar.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/common/StateFeedback.jsx';
import { useToast } from '../contexts/ToastContext.jsx';

export function CampaignCreatePage() {
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [content, setContent] = useState('');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Danh sách người nhận đủ điều kiện (eligible)
  const [recipients, setRecipients] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [isLoadingRecipients, setIsLoadingRecipients] = useState(true);
  const [recipientsError, setRecipientsError] = useState('');

  const loadEligibleRecipients = useCallback(async () => {
    setIsLoadingRecipients(true);
    setRecipientsError('');
    try {
      const data = await listRecipients({ page, limit: 20, q, status: 'eligible' });
      setRecipients(data.items);
      setPagination(data.pagination);
    } catch (error) {
      setRecipientsError(extractApiErrorMessage(error, 'Không thể tải danh sách người nhận'));
    } finally {
      setIsLoadingRecipients(false);
    }
  }, [page, q]);

  useEffect(() => {
    loadEligibleRecipients();
  }, [loadEligibleRecipients]);

  function toggleRecipient(id) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function toggleSelectAllOnPage() {
    const pageIds = recipients.map((r) => r.id);
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));

    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        pageIds.forEach((id) => next.delete(id));
      } else {
        pageIds.forEach((id) => next.add(id));
      }
      return next;
    });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError('');

    if (!name.trim() || !subject.trim() || !content.trim()) {
      setFormError('Vui lòng nhập đầy đủ tên chiến dịch, tiêu đề và nội dung thông báo');
      return;
    }

    if (selectedIds.size === 0) {
      setFormError('Vui lòng chọn ít nhất một người nhận đủ điều kiện');
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await createCampaign({
        name: name.trim(),
        subject: subject.trim(),
        content: content.trim(),
        recipient_ids: Array.from(selectedIds)
      });
      showToast(
        `Đã tạo chiến dịch "${created.name}" (${created.created_deliveries_count} Job PENDING)`,
        'success'
      );
      navigate(`/campaigns/${created.id}`);
    } catch (error) {
      setFormError(extractApiErrorMessage(error, 'Không thể tạo chiến dịch'));
    } finally {
      setIsSubmitting(false);
    }
  }

  const allOnPageSelected =
    recipients.length > 0 && recipients.every((r) => selectedIds.has(r.id));

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
        <div>
          <h4 className="fw-bold mb-1">Tạo chiến dịch thông báo mới</h4>
          <p className="text-muted small mb-0">
            Soạn nội dung và chọn người nhận đủ điều kiện (active + có consent + chưa hủy đăng ký)
          </p>
        </div>
        <Link to="/campaigns" className="btn btn-outline-secondary">
          <i className="bi bi-arrow-left me-1" />
          Danh sách chiến dịch
        </Link>
      </div>

      {formError && (
        <div className="alert alert-danger py-2 small" role="alert">
          {formError}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="row g-4">
          {/* Thông tin chiến dịch */}
          <div className="col-12 col-lg-5">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-header bg-white py-3">
                <h6 className="fw-semibold mb-0">1. Thông tin chiến dịch</h6>
              </div>
              <div className="card-body">
                <div className="mb-3">
                  <label htmlFor="camp-name" className="form-label fw-medium">
                    Tên chiến dịch
                  </label>
                  <input
                    id="camp-name"
                    type="text"
                    className="form-control"
                    placeholder="Ví dụ: Thông báo bảo trì hệ thống"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
                <div className="mb-3">
                  <label htmlFor="camp-subject" className="form-label fw-medium">
                    Tiêu đề email (Subject)
                  </label>
                  <input
                    id="camp-subject"
                    type="text"
                    className="form-control"
                    placeholder="Ví dụ: [Thông báo] Lịch bảo trì cuối tuần"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    required
                  />
                </div>
                <div className="mb-3">
                  <label htmlFor="camp-content" className="form-label fw-medium">
                    Nội dung thông báo
                  </label>
                  <textarea
                    id="camp-content"
                    className="form-control"
                    rows="7"
                    placeholder="Nhập nội dung thông báo gửi tới người nhận..."
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    required
                  />
                </div>

                <div className="d-flex justify-content-between align-items-center p-3 rounded bg-light border mb-3">
                  <span className="small text-muted">Số người nhận đã chọn:</span>
                  <span className="badge bg-primary fs-6">{selectedIds.size}</span>
                </div>

                <button
                  type="submit"
                  className="btn btn-primary w-100 py-2 fw-semibold"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? (
                    <>
                      <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
                      Đang tạo chiến dịch...
                    </>
                  ) : (
                    <>
                      <i className="bi bi-save me-2" />
                      Tạo chiến dịch (DRAFT)
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Chọn danh sách người nhận đủ điều kiện */}
          <div className="col-12 col-lg-7">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-header bg-white py-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
                <h6 className="fw-semibold mb-0">2. Chọn người nhận đủ điều kiện</h6>
                <div className="input-group input-group-sm" style={{ maxWidth: '280px' }}>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Tìm theo tên/email..."
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        setPage(1);
                        setQ(searchInput.trim());
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-outline-primary"
                    onClick={() => {
                      setPage(1);
                      setQ(searchInput.trim());
                    }}
                  >
                    <i className="bi bi-search" />
                  </button>
                </div>
              </div>
              <div className="card-body">
                {isLoadingRecipients ? (
                  <LoadingState message="Đang tải danh sách người nhận đủ điều kiện..." />
                ) : recipientsError ? (
                  <ErrorState message={recipientsError} onRetry={loadEligibleRecipients} />
                ) : recipients.length === 0 ? (
                  <EmptyState
                    icon="bi-person-x"
                    title="Không có người nhận đủ điều kiện"
                    description="Chỉ những người nhận active, đã có consent và chưa hủy đăng ký mới có thể chọn."
                    action={
                      <Link to="/recipients" className="btn btn-sm btn-outline-primary">
                        Quản lý người nhận
                      </Link>
                    }
                  />
                ) : (
                  <>
                    <div className="table-responsive">
                      <table className="table table-sm table-hover align-middle mb-0">
                        <thead className="table-light">
                          <tr>
                            <th style={{ width: '40px' }}>
                              <input
                                type="checkbox"
                                className="form-check-input"
                                aria-label="Chọn tất cả trang này"
                                checked={allOnPageSelected}
                                onChange={toggleSelectAllOnPage}
                              />
                            </th>
                            <th>ID</th>
                            <th>Họ tên</th>
                            <th>Email</th>
                          </tr>
                        </thead>
                        <tbody>
                          {recipients.map((r) => (
                            <tr
                              key={r.id}
                              onClick={() => toggleRecipient(r.id)}
                              style={{ cursor: 'pointer' }}
                            >
                              <td onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  className="form-check-input"
                                  checked={selectedIds.has(r.id)}
                                  onChange={() => toggleRecipient(r.id)}
                                />
                              </td>
                              <td className="text-muted">#{r.id}</td>
                              <td className="fw-medium">{r.name}</td>
                              <td>
                                <code>{r.email}</code>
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
          </div>
        </div>
      </form>
    </div>
  );
}
