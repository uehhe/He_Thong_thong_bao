import multer from 'multer';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Middleware xử lý route không tồn tại (404).
 */
export function notFoundHandler(_req, _res, next) {
  next(ApiError.notFound('Không tìm thấy endpoint yêu cầu', 'ROUTE_NOT_FOUND'));
}

/**
 * Middleware xử lý lỗi tập trung cho toàn bộ Express app.
 * Ẩn stack trace khi NODE_ENV=production và chuyển đổi lỗi MySQL/JWT/Multer sang HTTP status chuẩn.
 */
export function errorHandler(err, _req, res, _next) {
  let statusCode = err.statusCode || 500;
  let code = err.code || 'INTERNAL_SERVER_ERROR';
  let message = err.message || 'Đã xảy ra lỗi hệ thống';
  let details = err.details || null;

  // Lỗi upload file từ Multer
  if (err instanceof multer.MulterError) {
    statusCode = 400;
    code = err.code || 'UPLOAD_ERROR';
    if (err.code === 'LIMIT_FILE_SIZE') {
      message = 'Kích thước file CSV vượt quá giới hạn cho phép';
    } else {
      message = 'Lỗi tải lên tệp dữ liệu';
    }
  }

  // Lỗi từ thư viện MySQL
  if (err?.code === 'ER_DUP_ENTRY') {
    statusCode = 409;
    code = 'DUPLICATE_ENTRY';
    message = 'Dữ liệu bị trùng lặp với bản ghi đã tồn tại';
  } else if (err?.code === 'ER_NO_REFERENCED_ROW_2') {
    statusCode = 400;
    code = 'FOREIGN_KEY_VIOLATION';
    message = 'Dữ liệu tham chiếu không tồn tại';
  } else if (err?.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
    statusCode = 400;
    code = 'CHECK_CONSTRAINT_VIOLATED';
    message = 'Dữ liệu vi phạm ràng buộc kiểm tra của cơ sở dữ liệu';
  }

  // Không rò rỉ thông tin nội bộ đối với lỗi 500 ở production
  if (statusCode >= 500 && env.nodeEnv === 'production') {
    message = 'Lỗi hệ thống nội bộ';
    details = null;
  }

  const payload = {
    success: false,
    error: {
      code,
      message
    }
  };

  if (details) {
    payload.error.details = details;
  }

  if (env.nodeEnv !== 'production' && err?.stack && statusCode >= 500) {
    payload.error.stack = err.stack;
  }

  res.status(statusCode).json(payload);
}
