/**
 * Lớp lỗi chuẩn hóa cho HTTP API giúp centralized error handler phân loại chính xác.
 */
export class ApiError extends Error {
  constructor(statusCode, message, { code = 'API_ERROR', details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace?.(this, this.constructor);
  }

  static badRequest(message, details = null, code = 'BAD_REQUEST') {
    return new ApiError(400, message, { code, details });
  }

  static unauthorized(message = 'Chưa xác thực hoặc phiên đăng nhập không hợp lệ', code = 'UNAUTHORIZED') {
    return new ApiError(401, message, { code });
  }

  static forbidden(message = 'Không có quyền truy cập tài nguyên này', code = 'FORBIDDEN') {
    return new ApiError(403, message, { code });
  }

  static notFound(message = 'Không tìm thấy tài nguyên', code = 'NOT_FOUND') {
    return new ApiError(404, message, { code });
  }

  static conflict(message, details = null, code = 'CONFLICT') {
    return new ApiError(409, message, { code, details });
  }
}
