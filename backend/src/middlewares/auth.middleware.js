import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { findAdminPublicById } from '../repositories/admin.repository.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Middleware xác thực JWT Bearer token và kiểm tra tài khoản admin còn ACTIVE trong MySQL.
 */
export async function authenticateAdmin(req, _res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      throw ApiError.unauthorized('Thiếu token xác thực Bearer', 'MISSING_TOKEN');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw ApiError.unauthorized('Token xác thực không hợp lệ', 'INVALID_TOKEN');
    }

    let decoded;
    try {
      decoded = jwt.verify(token, env.jwtSecret);
    } catch (jwtError) {
      if (jwtError?.name === 'TokenExpiredError') {
        throw ApiError.unauthorized('Phiên đăng nhập đã hết hạn', 'TOKEN_EXPIRED');
      }
      throw ApiError.unauthorized('Token xác thực không hợp lệ', 'INVALID_TOKEN');
    }

    const adminId = Number(decoded?.sub);
    if (!Number.isInteger(adminId) || adminId <= 0) {
      throw ApiError.unauthorized('Payload token không hợp lệ', 'INVALID_TOKEN');
    }

    const admin = await findAdminPublicById(adminId);
    if (!admin) {
      throw ApiError.unauthorized('Tài khoản quản trị không tồn tại', 'INVALID_TOKEN');
    }

    if (admin.status !== 'ACTIVE') {
      throw ApiError.forbidden('Tài khoản quản trị viên đã bị vô hiệu hóa', 'ADMIN_DISABLED');
    }

    req.admin = admin;
    next();
  } catch (error) {
    next(error);
  }
}
