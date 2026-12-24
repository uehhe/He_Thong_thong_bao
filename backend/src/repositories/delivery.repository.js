import { getPool, query } from '../config/database.js';

/**
 * Tạo hàng loạt bản ghi deliveries trong cùng transaction (chia chunk 500 dòng).
 */
export async function createDeliveriesBatch(deliveries, connection) {
  if (!Array.isArray(deliveries) || deliveries.length === 0) {
    return 0;
  }

  const chunkSize = 500;
  let totalInserted = 0;

  for (let i = 0; i < deliveries.length; i += chunkSize) {
    const chunk = deliveries.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '(?, ?, ?, ?, ?)').join(', ');
    const params = [];

    for (const item of chunk) {
      params.push(
        item.campaignId,
        item.recipientId,
        item.recipientName,
        item.recipientEmail,
        'PENDING'
      );
    }

    const result = await query(
      `INSERT INTO deliveries (
         campaign_id,
         recipient_id,
         recipient_name,
         recipient_email,
         status
       ) VALUES ${placeholders}`,
      params,
      connection
    );
    totalInserted += Number(result.affectedRows || 0);
  }

  return totalInserted;
}

export async function findPendingDeliveriesByCampaignForUpdate(campaignId, connection) {
  return query(
    `SELECT id, campaign_id, recipient_id, recipient_name, recipient_email, status, attempt_count, retry_count
     FROM deliveries
     WHERE campaign_id = ? AND status = 'PENDING'
     ORDER BY id ASC
     FOR UPDATE`,
    [campaignId],
    connection
  );
}

export async function findFailedDeliveriesByCampaignForUpdate(campaignId, connection) {
  return query(
    `SELECT id, campaign_id, recipient_id, recipient_name, recipient_email, status, attempt_count, retry_count, max_retries
     FROM deliveries
     WHERE campaign_id = ? AND status = 'FAILED'
     ORDER BY id ASC
     FOR UPDATE`,
    [campaignId],
    connection
  );
}

export async function resetFailedDeliveryToPending({ deliveryId, campaignId }, connection) {
  const result = await query(
    `UPDATE deliveries
     SET status = 'PENDING',
         retry_count = 0,
         error_message = NULL,
         locked_at = NULL,
         locked_by = NULL,
         available_at = NOW()
     WHERE id = ? AND campaign_id = ? AND status = 'FAILED'`,
    [deliveryId, campaignId],
    connection
  );
  return Number(result.affectedRows || 0);
}

export async function findDeliveriesByCampaignPaginated({
  campaignId,
  status = '',
  q = '',
  limit,
  offset
}) {
  const conditions = ['campaign_id = ?'];
  const params = [campaignId];

  if (status) {
    conditions.push('status = ?');
    params.push(status);
  }

  if (q) {
    conditions.push('(recipient_email LIKE ? OR recipient_name LIKE ?)');
    const keyword = `%${q}%`;
    params.push(keyword, keyword);
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;

  const countRows = await query(
    `SELECT COUNT(*) AS total FROM deliveries ${whereClause}`,
    params
  );

  const [rows] = await getPool().query(
    `SELECT
        id,
        campaign_id,
        recipient_id,
        recipient_name,
        recipient_email,
        status,
        attempt_count,
        retry_count,
        max_retries,
        error_message,
        available_at,
        sent_at,
        created_at,
        updated_at
     FROM deliveries
     ${whereClause}
     ORDER BY id ASC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  return {
    rows,
    total: Number(countRows[0]?.total || 0)
  };
}
