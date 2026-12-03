import { getPool, query } from '../config/database.js';

export async function createCampaign(
  { name, subject, content, status = 'DRAFT', createdBy },
  connection = null
) {
  const result = await query(
    `INSERT INTO campaigns (name, subject, content, status, created_by)
     VALUES (?, ?, ?, ?, ?)`,
    [name, subject, content, status, createdBy],
    connection
  );
  return findCampaignById(result.insertId, connection);
}

export async function findCampaignById(id, connection = null) {
  const rows = await query(
    `SELECT id, name, subject, content, status, created_by, created_at, updated_at, started_at, finished_at
     FROM campaigns
     WHERE id = ?
     LIMIT 1`,
    [id],
    connection
  );
  return rows[0] || null;
}

/**
 * Khóa bản ghi chiến dịch ở cấp dòng trong transaction (SELECT ... FOR UPDATE)
 * để ngăn chặn hai yêu cầu start hoặc retry chạy đồng thời.
 */
export async function findCampaignByIdForUpdate(id, connection) {
  const rows = await query(
    `SELECT id, name, subject, content, status, created_by, created_at, updated_at, started_at, finished_at
     FROM campaigns
     WHERE id = ?
     FOR UPDATE`,
    [id],
    connection
  );
  return rows[0] || null;
}

export async function findCampaignsPaginated({ q = '', status = '', limit, offset }) {
  const conditions = [];
  const params = [];

  if (q) {
    conditions.push('c.name LIKE ?');
    params.push(`%${q}%`);
  }

  if (status) {
    conditions.push('c.status = ?');
    params.push(status);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countRows = await query(
    `SELECT COUNT(*) AS total FROM campaigns c ${whereClause}`,
    params
  );

  const [rows] = await getPool().query(
    `SELECT
        c.id,
        c.name,
        c.subject,
        c.status,
        c.created_by,
        a.name AS created_by_name,
        a.email AS created_by_email,
        c.created_at,
        c.updated_at,
        c.started_at,
        c.finished_at,
        COUNT(d.id) AS total_deliveries,
        COALESCE(SUM(CASE WHEN d.status = 'PENDING' THEN 1 ELSE 0 END), 0) AS pending_count,
        COALESCE(SUM(CASE WHEN d.status = 'PROCESSING' THEN 1 ELSE 0 END), 0) AS processing_count,
        COALESCE(SUM(CASE WHEN d.status = 'SENT' THEN 1 ELSE 0 END), 0) AS sent_count,
        COALESCE(SUM(CASE WHEN d.status = 'FAILED' THEN 1 ELSE 0 END), 0) AS failed_count
     FROM campaigns c
     INNER JOIN admins a ON a.id = c.created_by
     LEFT JOIN deliveries d ON d.campaign_id = c.id
     ${whereClause}
     GROUP BY c.id
     ORDER BY c.created_at DESC, c.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  return {
    rows,
    total: Number(countRows[0]?.total || 0)
  };
}

export async function findCampaignDetailWithStats(id) {
  const rows = await query(
    `SELECT
        c.id,
        c.name,
        c.subject,
        c.content,
        c.status,
        c.created_by,
        a.name AS creator_name,
        a.email AS creator_email,
        c.created_at,
        c.updated_at,
        c.started_at,
        c.finished_at,
        COUNT(d.id) AS total_deliveries,
        COALESCE(SUM(CASE WHEN d.status = 'PENDING' THEN 1 ELSE 0 END), 0) AS pending_count,
        COALESCE(SUM(CASE WHEN d.status = 'PROCESSING' THEN 1 ELSE 0 END), 0) AS processing_count,
        COALESCE(SUM(CASE WHEN d.status = 'SENT' THEN 1 ELSE 0 END), 0) AS sent_count,
        COALESCE(SUM(CASE WHEN d.status = 'FAILED' THEN 1 ELSE 0 END), 0) AS failed_count
     FROM campaigns c
     INNER JOIN admins a ON a.id = c.created_by
     LEFT JOIN deliveries d ON d.campaign_id = c.id
     WHERE c.id = ?
     GROUP BY c.id`,
    [id]
  );
  return rows[0] || null;
}

export async function markCampaignQueued(id, connection) {
  await query(
    `UPDATE campaigns
     SET status = 'QUEUED',
         started_at = COALESCE(started_at, NOW())
     WHERE id = ?`,
    [id],
    connection
  );
  return findCampaignById(id, connection);
}

export async function requeueCampaignAfterRetry(id, connection) {
  await query(
    `UPDATE campaigns
     SET status = CASE
                    WHEN status IN ('COMPLETED', 'COMPLETED_WITH_ERRORS') THEN 'QUEUED'
                    ELSE status
                  END,
         finished_at = CASE
                         WHEN status IN ('COMPLETED', 'COMPLETED_WITH_ERRORS') THEN NULL
                         ELSE finished_at
                       END
     WHERE id = ?`,
    [id],
    connection
  );
  return findCampaignById(id, connection);
}
