import { query } from '../config/database.js';

/**
 * Tìm quản trị viên theo email (bao gồm password_hash chỉ dùng cho bước xác thực).
 */
export async function findAdminByEmail(email, connection = null) {
  const rows = await query(
    `SELECT id, name, email, password_hash, status, created_at, updated_at
     FROM admins
     WHERE email = ?
     LIMIT 1`,
    [email],
    connection
  );
  return rows[0] || null;
}

/**
 * Tìm thông tin công khai của quản trị viên theo ID (không trả password_hash).
 */
export async function findAdminPublicById(id, connection = null) {
  const rows = await query(
    `SELECT id, name, email, status, created_at, updated_at
     FROM admins
     WHERE id = ?
     LIMIT 1`,
    [id],
    connection
  );
  return rows[0] || null;
}

/**
 * Tạo tài khoản quản trị viên mới.
 */
export async function createAdmin({ name, email, passwordHash, status = 'ACTIVE' }, connection = null) {
  const result = await query(
    `INSERT INTO admins (name, email, password_hash, status)
     VALUES (?, ?, ?, ?)`,
    [name, email, passwordHash, status],
    connection
  );
  return findAdminPublicById(result.insertId, connection);
}
