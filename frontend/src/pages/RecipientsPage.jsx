import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { extractApiErrorMessage } from '../api/axiosClient.js';
import {
  createRecipient,
  listRecipients,
  updateRecipient
} from '../api/recipientsApi.js';
import { ConfirmModal } from '../components/common/ConfirmModal.jsx';
import { PaginationBar } from '../components/common/PaginationBar.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/common/StateFeedback.jsx';
import { useToast } from '../contexts/ToastContext.jsx';
import { formatDateTime } from '../utils/formatDate.js';

export function RecipientsPage() {
  const { showToast } = useToast();

  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Modal Thêm / Sửa người nhận
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formHasConsent, setFormHasConsent] = useState(false);
  const [formError, setFormError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // Modal xác nhận hủy đăng ký
  const [unsubTarget, setUnsubTarget] = useState(null);
  const [isUnsubscribing, setIsUnsubscribing] = useState(false);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const data = await listRecipients({ page, limit: 15, q, status: statusFilter });
      setItems(data.items);
      setPagination(data.pagination);
    } catch (error) {
      setErrorMsg(extractApiErrorMessage(error, 'Không thể tải danh sách người nhận'));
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

  function openCreateModal() {
    setEditingItem(null);
    setFormName('');
    setFormEmail('');
    setFormHasConsent(false);
    setFormError('');
    setModalOpen(true);
  }

  function openEditModal(item) {
    setEditingItem(item);
    setFormName(item.name);
    setFormEmail(item.email);
    setFormHasConsent(Boolean(item.consent_at));
    setFormError('');
    setModalOpen(true);
  }

  async function handleSaveRecipient(e) {
    e.preventDefault();
    setFormError('');

    if (!formName.trim() || !formEmail.trim()) {
      setFormError('Vui lòng nhập đầy đủ tên và email');
      return;
    }

    setIsSaving(true);
    try {
      if (editingItem) {
        const payload = {
          name: formName.trim(),
          email: formEmail.trim()
        };
        if (!editingItem.consent_at && formHasConsent) {
          payload.has_consent = true;
        }
        await updateRecipient(editingItem.id, payload);
        showToast('Cập nhật người nhận thành công', 'success');
      } else {
        await createRecipient({
          name: formName.trim(),
          email: formEmail.trim(),
          has_consent: formHasConsent
        });
        showToast('Thêm người nhận thành công', 'success');
      }
      setModalOpen(false);
      await loadData();
    } catch (error) {
      setFormError(extractApiErrorMessage(error, 'Không thể lưu người nhận'));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleConfirmUnsubscribe() {
    if (!unsubTarget) return;
    setIsUnsubscribing(true);
    try {
      await updateRecipient(unsubTarget.id, {
        is_active: false,
        unsubscribed_at: new Date().toISOString()
      });
      showToast(`Đã hủy đăng ký cho ${unsubTarget.email}`, 'success');
      setUnsubTarget(null);
      await loadData();
    } catch (error) {
      showToast(extractApiErrorMessage(error, 'Không thể hủy đăng ký'), 'error');
    } finally {
      setIsUnsubscribing(false);
    }
  }

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
        <div>
          <h4 className="fw-bold mb-1">Quản lý người nhận</h4>
          <p className="text-muted small mb-0">
            Quản lý danh sách email nhận thông báo, trạng thái đồng ý (consent) và hủy đăng ký
          </p>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <Link to="/recipients/import" className="btn btn-outline-primary">
            <i className="bi bi-file-earmark-spreadsheet me-2" />
            Nhập CSV
          </Link>
          <button type="button" className="btn btn-primary" onClick={openCreateModal}>
            <i className="bi bi-person-plus-fill me-2" />
            Thêm người nhận
          </button>
        </div>
      </div>

      {/* Thanh tìm kiếm & bộ lọc */}
      <div className="card border-0 shadow-sm mb-3">
        <div className="card-body">
          <form onSubmit={handleSearchSubmit} className="row g-2 align-items-end">
            <div className="col-12 col-md-5">
              <label htmlFor="recipient-search" className="form-label small text-muted mb-1">
                Tìm kiếm theo tên hoặc email
              </label>
              <input
                id="recipient-search"
                type="text"
                className="form-control"
                placeholder="Nhập tên hoặc địa chỉ email..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>
            <div className="col-12 col-md-4">
              <label htmlFor="recipient-status-filter" className="form-label small text-muted mb-1">
                Lọc trạng thái
              </label>
              <select
                id="recipient-status-filter"
                className="form-select"
                value={statusFilter}
                onChange={(e) => {
                  setPage(1);
                  setStatusFilter(e.target.value);
                }}
              >
                <option value="all">Tất cả</option>
                <option value="eligible">Đủ điều kiện gửi (Active + Consent)</option>
                <option value="active">Đang hoạt động</option>
                <option value="unsubscribed">Đã hủy đăng ký</option>
                <option value="inactive">Không hoạt động</option>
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
                  setStatusFilter('all');
                  setPage(1);
                }}
              >
                Đặt lại
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Bảng dữ liệu */}
      <div className="card table-card bg-white">
        <div className="card-body">
          {isLoading ? (
            <LoadingState message="Đang tải danh sách người nhận..." />
          ) : errorMsg ? (
            <ErrorState message={errorMsg} onRetry={loadData} />
          ) : items.length === 0 ? (
            <EmptyState
              icon="bi-people"
              title="Không tìm thấy người nhận phù hợp"
              description="Hãy thêm người nhận mới hoặc nhập hàng loạt từ tệp CSV."
              action={
                <button type="button" className="btn btn-sm btn-primary" onClick={openCreateModal}>
                  Thêm người nhận
                </button>
              }
            />
          ) : (
            <>
              <div className="table-responsive">
                <table className="table table-hover align-middle mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>ID</th>
                      <th>Họ và tên</th>
                      <th>Email</th>
                      <th>Trạng thái</th>
                      <th>Ngày đồng ý</th>
                      <th>Ngày hủy ĐK</th>
                      <th className="text-end">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => {
                      const isUnsubscribed = Boolean(item.unsubscribed_at);
                      const isEligible = item.is_active && Boolean(item.consent_at) && !isUnsubscribed;
                      return (
                        <tr key={item.id}>
                          <td className="text-muted">#{item.id}</td>
                          <td className="fw-medium">{item.name}</td>
                          <td>
                            <code>{item.email}</code>
                          </td>
                          <td>
                            {isUnsubscribed ? (
                              <span className="badge bg-danger-subtle text-danger-emphasis">
                                Đã hủy đăng ký
                              </span>
                            ) : isEligible ? (
                              <span className="badge bg-success-subtle text-success-emphasis">
                                Đủ điều kiện gửi
                              </span>
                            ) : item.is_active ? (
                              <span className="badge bg-warning-subtle text-warning-emphasis">
                                Thiếu consent
                              </span>
                            ) : (
                              <span className="badge bg-secondary-subtle text-secondary-emphasis">
                                Không hoạt động
                              </span>
                            )}
                          </td>
                          <td className="small text-muted">{formatDateTime(item.consent_at)}</td>
                          <td className="small text-muted">{formatDateTime(item.unsubscribed_at)}</td>
                          <td className="text-end">
                            <div className="btn-group btn-group-sm">
                              <button
                                type="button"
                                className="btn btn-outline-secondary"
                                onClick={() => openEditModal(item)}
                              >
                                <i className="bi bi-pencil-square me-1" />
                                Sửa
                              </button>
                              {!isUnsubscribed && (
                                <button
                                  type="button"
                                  className="btn btn-outline-danger"
                                  onClick={() => setUnsubTarget(item)}
                                >
                                  Hủy ĐK
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar pagination={pagination} onPageChange={setPage} />
            </>
          )}
        </div>
      </div>

      {/* Modal Thêm / Sửa */}
      {modalOpen && (
        <>
          <div className="modal fade show d-block" tabIndex="-1" role="dialog" aria-modal="true">
            <div className="modal-dialog modal-dialog-centered">
              <div className="modal-content shadow">
                <form onSubmit={handleSaveRecipient}>
                  <div className="modal-header">
                    <h5 className="modal-title fw-semibold">
                      {editingItem ? 'Cập nhật người nhận' : 'Thêm người nhận mới'}
                    </h5>
                    <button
                      type="button"
                      className="btn-close"
                      aria-label="Đóng"
                      disabled={isSaving}
                      onClick={() => setModalOpen(false)}
                    />
                  </div>
                  <div className="modal-body">
                    {formError && (
                      <div className="alert alert-danger py-2 small">{formError}</div>
                    )}
                    <div className="mb-3">
                      <label htmlFor="rec-name" className="form-label fw-medium">
                        Họ và tên
                      </label>
                      <input
                        id="rec-name"
                        type="text"
                        className="form-control"
                        value={formName}
                        onChange={(e) => setFormName(e.target.value)}
                        required
                      />
                    </div>
                    <div className="mb-3">
                      <label htmlFor="rec-email" className="form-label fw-medium">
                        Email
                      </label>
                      <input
                        id="rec-email"
                        type="email"
                        className="form-control"
                        value={formEmail}
                        onChange={(e) => setFormEmail(e.target.value)}
                        required
                      />
                    </div>
                    <div className="form-check">
                      <input
                        id="rec-consent"
                        type="checkbox"
                        className="form-check-input"
                        checked={formHasConsent}
                        disabled={Boolean(editingItem?.consent_at)}
                        onChange={(e) => setFormHasConsent(e.target.checked)}
                      />
                      <label htmlFor="rec-consent" className="form-check-label small">
                        Xác nhận người nhận đã đồng ý nhận thông báo (consent)
                      </label>
                    </div>
                  </div>
                  <div className="modal-footer">
                    <button
                      type="button"
                      className="btn btn-outline-secondary"
                      disabled={isSaving}
                      onClick={() => setModalOpen(false)}
                    >
                      Hủy
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={isSaving}>
                      {isSaving && (
                        <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
                      )}
                      {editingItem ? 'Lưu thay đổi' : 'Thêm mới'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
          <div className="modal-backdrop fade show" />
        </>
      )}

      <ConfirmModal
        show={Boolean(unsubTarget)}
        title="Xác nhận hủy đăng ký"
        message={`Bạn có chắc chắn muốn đánh dấu hủy đăng ký cho "${unsubTarget?.email}"? Hệ thống sẽ không gửi thông báo tới địa chỉ này nữa.`}
        confirmLabel="Xác nhận hủy đăng ký"
        confirmVariant="danger"
        isSubmitting={isUnsubscribing}
        onConfirm={handleConfirmUnsubscribe}
        onCancel={() => setUnsubTarget(null)}
      />
    </div>
  );
}
