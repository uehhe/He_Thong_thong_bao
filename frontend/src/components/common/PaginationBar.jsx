export function PaginationBar({ pagination, onPageChange }) {
  if (!pagination || pagination.total_pages <= 1) {
    return null;
  }

  const { page, total_pages: totalPages, total } = pagination;
  const pages = [];
  const start = Math.max(1, page - 2);
  const end = Math.min(totalPages, page + 2);

  for (let p = start; p <= end; p += 1) {
    pages.push(p);
  }

  return (
    <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 pt-3">
      <small className="text-muted">
        Trang <strong>{page}</strong> / {totalPages} (Tổng {total} bản ghi)
      </small>
      <nav aria-label="Phân trang">
        <ul className="pagination pagination-sm mb-0">
          <li className={`page-item ${page <= 1 ? 'disabled' : ''}`}>
            <button
              type="button"
              className="page-link"
              onClick={() => onPageChange(page - 1)}
              disabled={page <= 1}
            >
              Trước
            </button>
          </li>
          {pages.map((p) => (
            <li key={p} className={`page-item ${p === page ? 'active' : ''}`}>
              <button type="button" className="page-link" onClick={() => onPageChange(p)}>
                {p}
              </button>
            </li>
          ))}
          <li className={`page-item ${page >= totalPages ? 'disabled' : ''}`}>
            <button
              type="button"
              className="page-link"
              onClick={() => onPageChange(page + 1)}
              disabled={page >= totalPages}
            >
              Sau
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
