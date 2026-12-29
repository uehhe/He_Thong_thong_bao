export function ConfirmModal({
  show,
  title,
  message,
  confirmLabel = 'Xác nhận',
  confirmVariant = 'primary',
  isSubmitting = false,
  onConfirm,
  onCancel
}) {
  if (!show) return null;

  return (
    <>
      <div className="modal fade show d-block" tabIndex="-1" role="dialog" aria-modal="true">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content shadow">
            <div className="modal-header">
              <h5 className="modal-title fw-semibold">{title}</h5>
              <button
                type="button"
                className="btn-close"
                aria-label="Đóng"
                disabled={isSubmitting}
                onClick={onCancel}
              />
            </div>
            <div className="modal-body">
              <p className="mb-0">{message}</p>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-outline-secondary"
                disabled={isSubmitting}
                onClick={onCancel}
              >
                Hủy
              </button>
              <button
                type="button"
                className={`btn btn-${confirmVariant}`}
                disabled={isSubmitting}
                onClick={onConfirm}
              >
                {isSubmitting && (
                  <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
                )}
                {confirmLabel}
              </button>
            </div>
          </div>
        </div>
      </div>
      <div className="modal-backdrop fade show" />
    </>
  );
}
