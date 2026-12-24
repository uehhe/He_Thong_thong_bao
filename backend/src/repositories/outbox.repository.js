import { query, withTransaction } from '../config/database.js';

/**
 * Tạo hàng loạt sự kiện Outbox (chia chunk 500 dòng) trong cùng transaction với Campaign/Delivery.
 */
export async function createOutboxEventsBatch(events, connection) {
  if (!Array.isArray(events) || events.length === 0) {
    return 0;
  }

  const chunkSize = 500;
  let totalInserted = 0;

  for (let i = 0; i < events.length; i += chunkSize) {
    const chunk = events.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, NOW())').join(', ');
    const params = [];

    for (const evt of chunk) {
      params.push(
        evt.deliveryId,
        evt.eventType,
        evt.eventKey,
        JSON.stringify(evt.payload),
        evt.status || 'PENDING'
      );
    }

    const result = await query(
      `INSERT INTO outbox_events (
         delivery_id,
         event_type,
         event_key,
         payload,
         status,
         available_at
       ) VALUES ${placeholders}`,
      params,
      connection
    );
    totalInserted += Number(result.affectedRows || 0);
  }

  return totalInserted;
}

export async function findOutboxEventsByDeliveryIds(deliveryIds, connection = null) {
  if (!Array.isArray(deliveryIds) || deliveryIds.length === 0) {
    return [];
  }
  const placeholders = deliveryIds.map(() => '?').join(', ');
  return query(
    `SELECT id, delivery_id, event_type, event_key, payload, status, attempts, available_at, published_at, created_at
     FROM outbox_events
     WHERE delivery_id IN (${placeholders})
     ORDER BY id ASC`,
    deliveryIds,
    connection
  );
}

/**
 * Claim một batch Outbox Event đến hạn bằng FOR UPDATE SKIP LOCKED và gán fencing token (locked_by).
 * Transaction chỉ giữ ngắn trong phạm vi MySQL rồi COMMIT trước khi publish sang RabbitMQ.
 */
export async function claimPendingOutboxEvents({ limit = 20, claimToken }) {
  const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 200) : 20;

  return withTransaction(async (connection) => {
    const [rows] = await connection.query(
      `SELECT id, delivery_id, event_type, event_key, payload, attempts, available_at, created_at
       FROM outbox_events
       WHERE status = 'PENDING'
         AND available_at <= NOW()
       ORDER BY id ASC
       LIMIT ?
       FOR UPDATE SKIP LOCKED`,
      [safeLimit]
    );

    if (!rows || rows.length === 0) {
      return [];
    }

    const ids = rows.map((row) => row.id);
    const placeholders = ids.map(() => '?').join(', ');

    await query(
      `UPDATE outbox_events
       SET status = 'PROCESSING',
           locked_at = NOW(),
           locked_by = ?
       WHERE id IN (${placeholders})
         AND status = 'PENDING'`,
      [claimToken, ...ids],
      connection
    );

    return rows.map((row) => ({
      ...row,
      locked_by: claimToken
    }));
  });
}

/**
 * Đánh dấu Outbox Event đã PUBLISHED kèm kiểm tra fencing token (id, status, locked_by).
 * Trả về số dòng cập nhật (1 nếu hợp lệ, 0 nếu lock đã bị thu hồi).
 */
export async function markOutboxPublished({ id, claimToken }) {
  const result = await query(
    `UPDATE outbox_events
     SET status = 'PUBLISHED',
         published_at = NOW(),
         locked_at = NULL,
         locked_by = NULL,
         last_error = NULL
     WHERE id = ?
       AND status = 'PROCESSING'
       AND locked_by = ?`,
    [id, claimToken]
  );

  return Number(result.affectedRows || 0);
}

/**
 * Xử lý khi publish lỗi: tăng attempts, chuyển PENDING với backoff hoặc FAILED nếu chạm ngưỡng.
 * Bảo vệ bằng fencing token (id, status='PROCESSING', locked_by).
 */
export async function markOutboxRetryOrFailed({
  id,
  claimToken,
  maxAttempts,
  delaySeconds,
  errorMessage
}) {
  const safeError = String(errorMessage || 'Lỗi publish sang RabbitMQ').slice(0, 2000);
  const safeDelay = Number.isFinite(delaySeconds) && delaySeconds >= 0 ? Math.round(delaySeconds) : 5;

  const result = await query(
    `UPDATE outbox_events
     SET attempts = attempts + 1,
         status = CASE WHEN attempts >= ? THEN 'FAILED' ELSE 'PENDING' END,
         available_at = CASE
                          WHEN attempts >= ? THEN available_at
                          ELSE DATE_ADD(NOW(), INTERVAL ? SECOND)
                        END,
         locked_at = NULL,
         locked_by = NULL,
         last_error = ?
     WHERE id = ?
       AND status = 'PROCESSING'
       AND locked_by = ?`,
    [maxAttempts, maxAttempts, safeDelay, safeError, id, claimToken]
  );

  return Number(result.affectedRows || 0);
}

/**
 * Đánh dấu lỗi vĩnh viễn (ví dụ payload không hợp lệ) để không retry vô ích.
 */
export async function markOutboxPermanentFailure({ id, claimToken, errorMessage }) {
  const safeError = String(errorMessage || 'Payload Outbox không hợp lệ').slice(0, 2000);
  const result = await query(
    `UPDATE outbox_events
     SET attempts = attempts + 1,
         status = 'FAILED',
         locked_at = NULL,
         locked_by = NULL,
         last_error = ?
     WHERE id = ?
       AND status = 'PROCESSING'
       AND locked_by = ?`,
    [safeError, id, claimToken]
  );

  return Number(result.affectedRows || 0);
}

/**
 * Phục hồi các bản ghi PROCESSING bị treo (Publisher crash giữa Broker ACK và DB Update).
 * Sử dụng SKIP LOCKED và exponential backoff, hoặc chuyển FAILED nếu vượt maxAttempts.
 */
export async function recoverStaleProcessingEvents({
  lockTimeoutSeconds = 60,
  maxAttempts = 5,
  baseBackoffSeconds = 5,
  maxBackoffSeconds = 300,
  batchSize = 50
}) {
  const safeTimeout =
    Number.isInteger(lockTimeoutSeconds) && lockTimeoutSeconds > 0 ? lockTimeoutSeconds : 60;
  const safeBatch =
    Number.isInteger(batchSize) && batchSize > 0 ? Math.min(batchSize, 200) : 50;

  return withTransaction(async (connection) => {
    const [staleRows] = await connection.query(
      `SELECT id, attempts
       FROM outbox_events
       WHERE status = 'PROCESSING'
         AND locked_at IS NOT NULL
         AND locked_at < DATE_SUB(NOW(), INTERVAL ? SECOND)
       ORDER BY locked_at ASC, id ASC
       LIMIT ?
       FOR UPDATE SKIP LOCKED`,
      [safeTimeout, safeBatch]
    );

    if (!staleRows || staleRows.length === 0) {
      return { recoveredCount: 0, failedCount: 0 };
    }

    let recoveredCount = 0;
    let failedCount = 0;

    for (const row of staleRows) {
      const currentAttempts = Number(row.attempts || 0);
      const nextAttempts = currentAttempts + 1;

      if (nextAttempts >= maxAttempts) {
        await query(
          `UPDATE outbox_events
           SET attempts = ?,
               status = 'FAILED',
               locked_at = NULL,
               locked_by = NULL,
               last_error = 'Thu hồi bản ghi PROCESSING bị treo: vượt quá giới hạn số lần thử'
           WHERE id = ? AND status = 'PROCESSING'`,
          [nextAttempts, row.id],
          connection
        );
        failedCount += 1;
      } else {
        const delaySeconds = Math.min(
          baseBackoffSeconds * 2 ** currentAttempts,
          maxBackoffSeconds
        );
        await query(
          `UPDATE outbox_events
           SET attempts = ?,
               status = 'PENDING',
               available_at = DATE_ADD(NOW(), INTERVAL ? SECOND),
               locked_at = NULL,
               locked_by = NULL,
               last_error = 'Thu hồi bản ghi PROCESSING bị treo (stale lock recovery)'
           WHERE id = ? AND status = 'PROCESSING'`,
          [nextAttempts, delaySeconds, row.id],
          connection
        );
        recoveredCount += 1;
      }
    }

    return { recoveredCount, failedCount };
  });
}
