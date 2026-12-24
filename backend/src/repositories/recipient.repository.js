import { getPool, query } from '../config/database.js';

/**
 * Truy vấn danh sách người nhận có phân trang, tìm kiếm theo tên/email và lọc trạng thái.
 */
export async function findRecipientsPaginated({ q = '', status = 'all', limit, offset }) {
  const conditions = [];
  const params = [];

  if (q) {
    conditions.push('(name LIKE ? OR email LIKE ?)');
    const keyword = `%${q}%`;
    params.push(keyword, keyword);
  }

  if (status === 'active') {
    conditions.push('is_active = 1 AND unsubscribed_at IS NULL');
  } else if (status === 'inactive') {
    conditions.push('is_active = 0');
  } else if (status === 'unsubscribed') {
    conditions.push('unsubscribed_at IS NOT NULL');
  } else if (status === 'eligible') {
    conditions.push('is_active = 1 AND consent_at IS NOT NULL AND unsubscribed_at IS NULL');
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countRows = await query(
    `SELECT COUNT(*) AS total FROM recipients ${whereClause}`,
    params
  );

  // Dùng pool.query cho LIMIT/OFFSET số nguyên đã kiểm chứng nhằm tránh lỗi prepared statement trên MySQL 8.4
  const [rows] = await getPool().query(
    `SELECT id, name, email, is_active, consent_at, unsubscribed_at, created_at, updated_at
     FROM recipients
     ${whereClause}
     ORDER BY id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  return {
    rows,
    total: Number(countRows[0]?.total || 0)
  };
}

export async function findRecipientById(id, connection = null) {
  const rows = await query(
    `SELECT id, name, email, is_active, consent_at, unsubscribed_at, created_at, updated_at
     FROM recipients
     WHERE id = ?
     LIMIT 1`,
    [id],
    connection
  );
  return rows[0] || null;
}

export async function findRecipientByEmail(email, connection = null) {
  const rows = await query(
    `SELECT id, name, email, is_active, consent_at, unsubscribed_at, created_at, updated_at
     FROM recipients
     WHERE email = ?
     LIMIT 1`,
    [email],
    connection
  );
  return rows[0] || null;
}

export async function findRecipientsByIds(ids, connection = null) {
  if (!Array.isArray(ids) || ids.length === 0) {
    return [];
  }
  const placeholders = ids.map(() => '?').join(', ');
  return query(
    `SELECT id, name, email, is_active, consent_at, unsubscribed_at, created_at, updated_at
     FROM recipients
     WHERE id IN (${placeholders})`,
    ids,
    connection
  );
}

export async function createRecipient(
  { name, email, isActive = true, consentAt = null, unsubscribedAt = null },
  connection = null
) {
  const result = await query(
    `INSERT INTO recipients (name, email, is_active, consent_at, unsubscribed_at)
     VALUES (?, ?, ?, ?, ?)`,
    [name, email, isActive ? 1 : 0, consentAt, unsubscribedAt],
    connection
  );
  return findRecipientById(result.insertId, connection);
}

export async function updateRecipient(
  id,
  { name, email, isActive, consentAt, unsubscribedAt },
  connection = null
) {
  await query(
    `UPDATE recipients
     SET name = ?,
         email = ?,
         is_active = ?,
         consent_at = ?,
         unsubscribed_at = ?
     WHERE id = ?`,
    [name, email, isActive ? 1 : 0, consentAt, unsubscribedAt, id],
    connection
  );
  return findRecipientById(id, connection);
}
