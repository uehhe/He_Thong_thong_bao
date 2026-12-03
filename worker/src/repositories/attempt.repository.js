import { query } from '../config/database.js';

/**
 * Lưu lịch sử một lần thử gửi thông báo vào bảng delivery_attempts.
 * Không bao giờ xóa hoặc ghi đè các attempt cũ.
 */
export async function insertDeliveryAttempt(
  {
    deliveryId,
    attemptNumber,
    status,
    errorMessage = null,
    providerMessageId = null,
    startedAt,
    finishedAt
  },
  connection
) {
  const safeError = errorMessage ? String(errorMessage).slice(0, 2000) : null;

  const result = await query(
    `INSERT INTO delivery_attempts (
       delivery_id,
       attempt_number,
       status,
       error_message,
       provider_message_id,
       started_at,
       finished_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      deliveryId,
      attemptNumber,
      status,
      safeError,
      providerMessageId,
      startedAt,
      finishedAt
    ],
    connection
  );

  return result.insertId;
}
