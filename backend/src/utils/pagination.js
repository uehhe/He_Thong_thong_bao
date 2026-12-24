/**
 * Phân tích tham số phân trang từ query string một cách an toàn.
 */
export function parsePagination(query = {}, { defaultLimit = 20, maxLimit = 100 } = {}) {
  const rawPage = Number.parseInt(query.page, 10);
  const rawLimit = Number.parseInt(query.limit, 10);

  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit =
    Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, maxLimit) : defaultLimit;
  const offset = (page - 1) * limit;

  return { page, limit, offset };
}

/**
 * Tạo metadata phân trang chuẩn cho API danh sách.
 */
export function buildPaginationMeta(total, page, limit) {
  const totalCount = Number(total || 0);
  const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / limit);

  return {
    total: totalCount,
    page,
    limit,
    total_pages: totalPages
  };
}
