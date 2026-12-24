import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { findAdminByEmail } from '../repositories/admin.repository.js';
import { ApiError } from '../utils/ApiError.js';

// Hash giả dùng để cân bằng thời gian so sánh bcrypt khi email không tồn tại (chống timing attack)
const DUMMY_BCRYPT_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

/**
 * Xác thực đăng nhập quản trị viên bằng email, mật khẩu bcryptjs và phát hành JWT.
 */
export async function loginAdmin({ email, password }) {
  if (!env.jwtSecret) {
    throw new Error('Thiếu JWT_SECRET trong cấu hình môi trường');
  }

  const normalizedEmail = email.trim().toLowerCase();
  const admin = await findAdminByEmail(normalizedEmail);

  const hashToCompare = admin ? admin.password_hash : DUMMY_BCRYPT_HASH;
  const isPasswordValid = await bcrypt.compare(password, hashToCompare);

  if (!admin || !isPasswordValid) {
    // Không tiết lộ tài khoản có tồn tại hay không khi sai thông tin đăng nhập
    throw ApiError.unauthorized('Email hoặc mật khẩu không đúng', 'INVALID_CREDENTIALS');
  }

  if (admin.status !== 'ACTIVE') {
    throw ApiError.forbidden('Tài khoản quản trị viên đã bị vô hiệu hóa', 'ADMIN_DISABLED');
  }

  const accessToken = jwt.sign(
    {
      sub: String(admin.id),
      email: admin.email,
      name: admin.name
    },
    env.jwtSecret,
    {
      expiresIn: env.jwtExpiresIn
    }
  );

  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: env.jwtExpiresIn,
    admin: {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      status: admin.status
    }
  };
}
