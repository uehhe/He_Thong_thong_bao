const STATUS_MAP = {
  // Campaign statuses
  DRAFT: { cls: 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle', label: 'Bản nháp (DRAFT)' },
  QUEUED: { cls: 'bg-info-subtle text-info-emphasis border border-info-subtle', label: 'Đang chờ (QUEUED)' },
  PROCESSING: { cls: 'bg-primary-subtle text-primary-emphasis border border-primary-subtle', label: 'Đang xử lý (PROCESSING)' },
  COMPLETED: { cls: 'bg-success-subtle text-success-emphasis border border-success-subtle', label: 'Hoàn tất (COMPLETED)' },
  COMPLETED_WITH_ERRORS: { cls: 'bg-warning-subtle text-warning-emphasis border border-warning-subtle', label: 'Hoàn tất có lỗi' },
  CANCELLED: { cls: 'bg-dark-subtle text-dark-emphasis border border-dark-subtle', label: 'Đã hủy (CANCELLED)' },

  // Delivery statuses
  PENDING: { cls: 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle', label: 'PENDING' },
  SENT: { cls: 'bg-success-subtle text-success-emphasis border border-success-subtle', label: 'SENT' },
  FAILED: { cls: 'bg-danger-subtle text-danger-emphasis border border-danger-subtle', label: 'FAILED' },

  // Admin & Recipient
  ACTIVE: { cls: 'bg-success-subtle text-success-emphasis border border-success-subtle', label: 'ACTIVE' },
  DISABLED: { cls: 'bg-danger-subtle text-danger-emphasis border border-danger-subtle', label: 'DISABLED' }
};

export function StatusBadge({ status }) {
  const item = STATUS_MAP[status] || {
    cls: 'bg-light text-dark border',
    label: status || 'N/A'
  };
  return <span className={`badge rounded-pill px-2 py-1 fw-medium ${item.cls}`}>{item.label}</span>;
}
