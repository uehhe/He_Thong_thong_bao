import { randomUUID } from 'node:crypto';
import { query, withTransaction } from '../config/database.js';
import { insertDeliveryAttempt } from './attempt.repository.js';

/**
 * Đồng bộ trạng thái hoàn tất của Campaign dưới khóa FOR UPDATE.
 * - Tuyệt đối không ghi đè Campaign có trạng thái CANCELLED.
 * - Chỉ chuyển COMPLETED / COMPLETED_WITH_ERRORS khi total > 0 và pending + processing = 0.
 */
export async function syncCampaignCompletionStatus(campaignId, connection) {
  const campaignRows = await query(
    `SELECT id, status
     FROM campaigns
     WHERE id = ?
     FOR UPDATE`,
    [campaignId],
    connection
  );

  const campaign = campaignRows[0];
  if (!campaign || campaign.status === 'CANCELLED') {
    return campaign?.status || null;
  }

  const statRows = await query(
    `SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN status IN ('PENDING', 'PROCESSING') THEN 1 ELSE 0 END), 0) AS active_count,
        COALESCE(SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END), 0) AS failed_count
     FROM deliveries
     WHERE campaign_id = ?`,
    [campaignId],
    connection
  );

  const total = Number(statRows[0]?.total || 0);
  const activeCount = Number(statRows[0]?.active_count || 0);
  const failedCount = Number(statRows[0]?.failed_count || 0);

  if (total > 0 && activeCount === 0) {
    const nextStatus = failedCount > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
    await query(
      `UPDATE campaigns
       SET status = ?,
           finished_at = COALESCE(finished_at, NOW())
       WHERE id = ? AND status <> 'CANCELLED'`,
      [nextStatus, campaignId],
      connection
    );
    return nextStatus;
  }

  return campaign.status;
}

/**
 * Claim Delivery an toàn bằng SELECT ... FOR UPDATE trước khi gửi SMTP.
 * Kiểm tra đầy đủ điều kiện Campaign, Recipient và chống xử lý trùng (SENT/PROCESSING/FAILED).
 */
export async function claimDeliveryForProcessing({ deliveryId, campaignId, claimToken }) {
  return withTransaction(async (connection) => {
    const rows = await query(
      `SELECT
          d.id,
          d.campaign_id,
          d.recipient_id,
          d.recipient_name,
          d.recipient_email,
          d.status,
          d.attempt_count,
          d.retry_count,
          d.max_retries,
          d.available_at,
          d.locked_at,
          d.locked_by,
          c.subject AS campaign_subject,
          c.content AS campaign_content,
          c.status AS campaign_status,
          r.is_active AS recipient_is_active,
          r.consent_at AS recipient_consent_at,
          r.unsubscribed_at AS recipient_unsubscribed_at
       FROM deliveries d
       INNER JOIN campaigns c ON c.id = d.campaign_id
       INNER JOIN recipients r ON r.id = d.recipient_id
       WHERE d.id = ? AND d.campaign_id = ?
       FOR UPDATE`,
      [deliveryId, campaignId],
      connection
    );

    const row = rows[0];
    if (!row) {
      return { outcome: 'NOT_FOUND', delivery: null };
    }

    if (row.status === 'SENT') {
      return { outcome: 'ALREADY_SENT', delivery: row };
    }

    if (row.status === 'FAILED') {
      return { outcome: 'ALREADY_FAILED', delivery: row };
    }

    if (row.status === 'PROCESSING') {
      return { outcome: 'IN_PROGRESS', delivery: row };
    }

    if (row.campaign_status === 'CANCELLED') {
      await query(
        `UPDATE deliveries
         SET status = 'FAILED',
             error_message = 'CAMPAIGN_CANCELLED',
             locked_at = NULL,
             locked_by = NULL
         WHERE id = ? AND status = 'PENDING'`,
        [row.id],
        connection
      );
      return { outcome: 'CAMPAIGN_CANCELLED', delivery: row };
    }

    const isEligibleRecipient =
      Boolean(row.recipient_is_active) &&
      row.recipient_consent_at !== null &&
      row.recipient_unsubscribed_at === null;

    if (!isEligibleRecipient) {
      await query(
        `UPDATE deliveries
         SET status = 'FAILED',
             error_message = 'Người nhận đã hủy đăng ký hoặc không còn đủ điều kiện nhận thông báo',
             locked_at = NULL,
             locked_by = NULL
         WHERE id = ? AND status = 'PENDING'`,
        [row.id],
        connection
      );
      await syncCampaignCompletionStatus(row.campaign_id, connection);
      return { outcome: 'RECIPIENT_INELIGIBLE', delivery: row };
    }

    // Chuyển Delivery sang PROCESSING và gắn fencing token riêng cho lượt xử lý này
    await query(
      `UPDATE deliveries
       SET status = 'PROCESSING',
           locked_at = NOW(),
           locked_by = ?
       WHERE id = ? AND status = 'PENDING'`,
      [claimToken, row.id],
      connection
    );

    if (row.campaign_status === 'QUEUED') {
      await query(
        `UPDATE campaigns
         SET status = 'PROCESSING',
             started_at = COALESCE(started_at, NOW())
         WHERE id = ? AND status = 'QUEUED'`,
        [row.campaign_id],
        connection
      );
    }

    return {
      outcome: 'CLAIMED',
      delivery: row,
      claimToken
    };
  });
}

/**
 * Ghi nhận gửi SMTP thành công trong 1 Transaction với kiểm tra fencing token.
 */
export async function markDeliverySent({
  deliveryId,
  campaignId,
  claimToken,
  attemptNumber,
  providerMessageId,
  startedAt,
  finishedAt
}) {
  return withTransaction(async (connection) => {
    const updateRes = await query(
      `UPDATE deliveries
       SET status = 'SENT',
           attempt_count = ?,
           sent_at = NOW(),
           error_message = NULL,
           locked_at = NULL,
           locked_by = NULL
       WHERE id = ?
         AND campaign_id = ?
         AND status = 'PROCESSING'
         AND locked_by = ?`,
      [attemptNumber, deliveryId, campaignId, claimToken],
      connection
    );

    if (Number(updateRes.affectedRows || 0) !== 1) {
      return { updated: false, campaignStatus: null };
    }

    await insertDeliveryAttempt(
      {
        deliveryId,
        attemptNumber,
        status: 'SENT',
        errorMessage: null,
        providerMessageId,
        startedAt,
        finishedAt
      },
      connection
    );

    const campaignStatus = await syncCampaignCompletionStatus(campaignId, connection);
    return { updated: true, campaignStatus };
  });
}

/**
 * Lên lịch Auto Retry phối hợp Outbox Publisher (không tạo polling thứ 2 trên deliveries):
 * cập nhật deliveries (PENDING + retry_count + available_at), lưu attempt FAILED
 * và chèn Outbox Event mới trong cùng 1 MySQL Transaction.
 */
export async function scheduleDeliveryAutoRetry({
  deliveryId,
  campaignId,
  claimToken,
  attemptNumber,
  nextRetryCount,
  delaySeconds,
  errorMessage,
  startedAt,
  finishedAt
}) {
  const safeError = String(errorMessage || 'Lỗi SMTP tạm thời').slice(0, 2000);
  const safeDelay = Number.isFinite(delaySeconds) && delaySeconds >= 0 ? Math.round(delaySeconds) : 5;

  return withTransaction(async (connection) => {
    const updateRes = await query(
      `UPDATE deliveries
       SET status = 'PENDING',
           attempt_count = ?,
           retry_count = ?,
           error_message = ?,
           available_at = DATE_ADD(NOW(), INTERVAL ? SECOND),
           locked_at = NULL,
           locked_by = NULL
       WHERE id = ?
         AND campaign_id = ?
         AND status = 'PROCESSING'
         AND locked_by = ?`,
      [attemptNumber, nextRetryCount, safeError, safeDelay, deliveryId, campaignId, claimToken],
      connection
    );

    if (Number(updateRes.affectedRows || 0) !== 1) {
      return { updated: false };
    }

    await insertDeliveryAttempt(
      {
        deliveryId,
        attemptNumber,
        status: 'FAILED',
        errorMessage: safeError,
        providerMessageId: null,
        startedAt,
        finishedAt
      },
      connection
    );

    const eventKey = `delivery:${deliveryId}:auto-retry:${nextRetryCount}:${randomUUID()}`;
    const payload = JSON.stringify({
      schema_version: 1,
      delivery_id: deliveryId,
      campaign_id: campaignId
    });

    await query(
      `INSERT INTO outbox_events (
         delivery_id,
         event_type,
         event_key,
         payload,
         status,
         available_at
       ) VALUES (?, 'NOTIFICATION_SEND', ?, ?, 'PENDING', DATE_ADD(NOW(), INTERVAL ? SECOND))`,
      [deliveryId, eventKey, payload, safeDelay],
      connection
    );

    return { updated: true, eventKey };
  });
}

/**
 * Đánh dấu Delivery FAILED cuối cùng (hết lượt retry hoặc lỗi vĩnh viễn) và ghi nhận attempt.
 */
export async function markDeliveryFailed({
  deliveryId,
  campaignId,
  claimToken,
  attemptNumber,
  errorMessage,
  startedAt,
  finishedAt
}) {
  const safeError = String(errorMessage || 'Gửi thông báo thất bại').slice(0, 2000);

  return withTransaction(async (connection) => {
    const updateRes = await query(
      `UPDATE deliveries
       SET status = 'FAILED',
           attempt_count = ?,
           error_message = ?,
           locked_at = NULL,
           locked_by = NULL
       WHERE id = ?
         AND campaign_id = ?
         AND status = 'PROCESSING'
         AND locked_by = ?`,
      [attemptNumber, safeError, deliveryId, campaignId, claimToken],
      connection
    );

    if (Number(updateRes.affectedRows || 0) !== 1) {
      return { updated: false, campaignStatus: null };
    }

    await insertDeliveryAttempt(
      {
        deliveryId,
        attemptNumber,
        status: 'FAILED',
        errorMessage: safeError,
        providerMessageId: null,
        startedAt,
        finishedAt
      },
      connection
    );

    const campaignStatus = await syncCampaignCompletionStatus(campaignId, connection);
    return { updated: true, campaignStatus };
  });
}

/**
 * Trả khóa Delivery về PENDING (không tăng attempt_count/retry_count) khi Worker tạm dừng
 * do lỗi cấu hình hoặc sự cố hạ tầng SMTP diện rộng.
 */
export async function releaseDeliveryLockOnInfraPause({
  deliveryId,
  campaignId,
  claimToken,
  errorMessage
}) {
  const safeError = String(errorMessage || 'Tạm hoãn do sự cố kết nối SMTP').slice(0, 2000);
  const res = await query(
    `UPDATE deliveries
     SET status = 'PENDING',
         locked_at = NULL,
         locked_by = NULL,
         error_message = ?
     WHERE id = ?
       AND campaign_id = ?
       AND status = 'PROCESSING'
       AND locked_by = ?`,
    [safeError, deliveryId, campaignId, claimToken]
  );
  return Number(res.affectedRows || 0);
}

/**
 * Phục hồi các Delivery bị kẹt ở trạng thái PROCESSING do Worker crash giữa chừng.
 * Sử dụng FOR UPDATE SKIP LOCKED và phát sinh Outbox Event mới nếu còn lượt retry.
 */
export async function recoverStaleProcessingDeliveries({
  lockTimeoutSeconds = 120,
  baseBackoffSeconds = 5,
  maxBackoffSeconds = 300,
  batchSize = 50
}) {
  const safeTimeout =
    Number.isInteger(lockTimeoutSeconds) && lockTimeoutSeconds > 0 ? lockTimeoutSeconds : 120;
  const safeBatch =
    Number.isInteger(batchSize) && batchSize > 0 ? Math.min(batchSize, 200) : 50;

  return withTransaction(async (connection) => {
    const [staleRows] = await connection.query(
      `SELECT id, campaign_id, retry_count, max_retries
       FROM deliveries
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
      const currentRetry = Number(row.retry_count || 0);
      const maxRetries = Number(row.max_retries || 0);

      if (currentRetry < maxRetries) {
        const nextRetryCount = currentRetry + 1;
        const delaySeconds = Math.min(baseBackoffSeconds * 2 ** currentRetry, maxBackoffSeconds);

        await query(
          `UPDATE deliveries
           SET status = 'PENDING',
               retry_count = ?,
               available_at = DATE_ADD(NOW(), INTERVAL ? SECOND),
               locked_at = NULL,
               locked_by = NULL,
               error_message = 'Thu hồi bản ghi PROCESSING bị treo do Worker dừng đột ngột'
           WHERE id = ? AND status = 'PROCESSING'`,
          [nextRetryCount, delaySeconds, row.id],
          connection
        );

        const eventKey = `delivery:${row.id}:stale-recovery:${nextRetryCount}:${randomUUID()}`;
        const payload = JSON.stringify({
          schema_version: 1,
          delivery_id: row.id,
          campaign_id: row.campaign_id
        });

        await query(
          `INSERT INTO outbox_events (
             delivery_id,
             event_type,
             event_key,
             payload,
             status,
             available_at
           ) VALUES (?, 'NOTIFICATION_SEND', ?, ?, 'PENDING', DATE_ADD(NOW(), INTERVAL ? SECOND))`,
          [row.id, eventKey, payload, delaySeconds],
          connection
        );

        recoveredCount += 1;
      } else {
        await query(
          `UPDATE deliveries
           SET status = 'FAILED',
               locked_at = NULL,
               locked_by = NULL,
               error_message = 'Thu hồi bản ghi PROCESSING bị treo: đã hết lượt thử lại'
           WHERE id = ? AND status = 'PROCESSING'`,
          [row.id],
          connection
        );
        await syncCampaignCompletionStatus(row.campaign_id, connection);
        failedCount += 1;
      }
    }

    return { recoveredCount, failedCount };
  });
}
