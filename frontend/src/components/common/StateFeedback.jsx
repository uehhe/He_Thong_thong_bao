export function LoadingState({ message = 'Đang tải dữ liệu...' }) {
  return (
    <div className="d-flex flex-column align-items-center justify-content-center py-5 text-muted">
      <div className="spinner-border text-primary mb-3" role="status" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function EmptyState({
  icon = 'bi-inbox',
  title = 'Chưa có dữ liệu',
  description = '',
  action = null
}) {
  return (
    <div className="text-center py-5 px-3">
      <i className={`bi ${icon} display-5 text-secondary d-block mb-3`} />
      <h6 className="fw-semibold text-dark">{title}</h6>
      {description && <p className="text-muted small mb-3">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message = 'Không thể tải dữ liệu', onRetry = null }) {
  return (
    <div className="alert alert-danger d-flex flex-wrap align-items-center justify-content-between gap-2 my-3" role="alert">
      <div className="d-flex align-items-center gap-2">
        <i className="bi bi-exclamation-octagon-fill fs-5" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button type="button" className="btn btn-sm btn-outline-danger" onClick={onRetry}>
          <i className="bi bi-arrow-clockwise me-1" />
          Thử lại
        </button>
      )}
    </div>
  );
}
