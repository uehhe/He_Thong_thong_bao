import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import {
  claimPendingOutboxEvents,
  markOutboxPermanentFailure,
  markOutboxPublished,
  markOutboxRetryOrFailed,
  recoverStaleProcessingEvents
} from '../repositories/outbox.repository.js';

/**
 * Schema chuẩn cho Outbox payload tối giản ở Giai đoạn 3 & 4.
 * Tuyệt đối không chứa email, tên người nhận hay nội dung chiến dịch.
 */
export const outboxPayloadSchema = z
  .object({
    schema_version: z.literal(1),
    delivery_id: z.number().int().positive(),
    campaign_id: z.number().int().positive()
  })
  .strict();

/**
 * Tính thời gian chờ retry theo exponential backoff có giới hạn tối đa và jitter nhỏ.
 */
export function calculateBackoffSeconds(
  currentAttempts,
  baseSeconds = env.outboxBaseBackoffSeconds,
  maxSeconds = env.outboxMaxBackoffSeconds,
  jitterSeconds = Math.floor(Math.random() * 3)
) {
  const safeAttempts = Math.max(0, Number(currentAttempts || 0));
  const exponential = baseSeconds * 2 ** safeAttempts;
  const capped = Math.min(exponential, maxSeconds);
  return Math.min(capped + Math.max(0, jitterSeconds), maxSeconds);
}

/**
 * Sinh fencing token duy nhất cho mỗi lượt claim (độ dài <= 100 ký tự khớp VARCHAR(100)).
 */
export function generateClaimToken(instanceId = 'pub') {
  const prefix = String(instanceId).slice(0, 40);
  return `${prefix}:${randomUUID()}`;
}

/**
 * Phân tích và kiểm tra payload Outbox Event.
 */
export function parseAndValidateOutboxPayload(rawPayload) {
  let parsedJson = rawPayload;
  if (typeof rawPayload === 'string') {
    parsedJson = JSON.parse(rawPayload);
  }
  return outboxPayloadSchema.parse(parsedJson);
}

/**
 * Xử lý một batch Outbox Event:
 * 1. Claim bằng FOR UPDATE SKIP LOCKED + fencing token riêng.
 * 2. Validate payload tối giản.
 * 3. Publish persistent + mandatory=true lên RabbitMQ và chờ Publisher Confirm.
 * 4. Cập nhật PUBLISHED (fencing) hoặc lên lịch retry với backoff / FAILED.
 */
export async function processOutboxBatch({
  rabbitClient,
  instanceId = 'pub',
  batchSize = env.outboxBatchSize,
  maxAttempts = env.outboxMaxAttempts,
  baseBackoffSeconds = env.outboxBaseBackoffSeconds,
  maxBackoffSeconds = env.outboxMaxBackoffSeconds
}) {
  const claimToken = generateClaimToken(instanceId);
  const claimedEvents = await claimPendingOutboxEvents({
    limit: batchSize,
    claimToken
  });

  if (claimedEvents.length === 0) {
    return {
      claimedCount: 0,
      publishedCount: 0,
      retriedOrFailedCount: 0,
      permanentFailedCount: 0,
      fencingLostCount: 0,
      claimToken
    };
  }

  let publishedCount = 0;
  let retriedOrFailedCount = 0;
  let permanentFailedCount = 0;
  let fencingLostCount = 0;

  for (const event of claimedEvents) {
    if (event.event_type !== 'NOTIFICATION_SEND') {
      await markOutboxPermanentFailure({
        id: event.id,
        claimToken,
        errorMessage: `Loại sự kiện không được hỗ trợ: ${event.event_type}`
      });
      permanentFailedCount += 1;
      continue;
    }

    let validatedPayload;
    try {
      validatedPayload = parseAndValidateOutboxPayload(event.payload);
    } catch (validationError) {
      await markOutboxPermanentFailure({
        id: event.id,
        claimToken,
        errorMessage: `Payload Outbox sai định dạng: ${validationError.message}`
      });
      permanentFailedCount += 1;
      continue;
    }

    try {
      await rabbitClient.publishWithConfirm({
        exchange: env.rabbitmqExchange,
        routingKey: env.rabbitmqRoutingKey,
        payload: validatedPayload,
        messageId: event.event_key,
        correlationId: event.delivery_id,
        headers: {
          'x-schema-version': validatedPayload.schema_version,
          'x-event-type': event.event_type,
          'x-outbox-id': event.id
        }
      });

      const updatedRows = await markOutboxPublished({
        id: event.id,
        claimToken
      });

      if (updatedRows === 1) {
        publishedCount += 1;
      } else {
        // Fencing token không còn khớp (lock đã hết hạn và bị tiến trình khác thu hồi)
        fencingLostCount += 1;
        console.warn(
          `[OutboxPublisher] Bỏ qua cập nhật PUBLISHED cho event id=${event.id} do fencing token không còn hiệu lực.`
        );
      }
    } catch (publishError) {
      const delaySeconds = calculateBackoffSeconds(
        event.attempts,
        baseBackoffSeconds,
        maxBackoffSeconds
      );

      await markOutboxRetryOrFailed({
        id: event.id,
        claimToken,
        maxAttempts,
        delaySeconds,
        errorMessage: publishError.message
      });
      retriedOrFailedCount += 1;
    }
  }

  return {
    claimedCount: claimedEvents.length,
    publishedCount,
    retriedOrFailedCount,
    permanentFailedCount,
    fencingLostCount,
    claimToken
  };
}

/**
 * Chạy chu kỳ thu hồi các bản ghi PROCESSING bị treo (stale lock recovery).
 */
export async function runStaleLockRecovery({
  lockTimeoutSeconds = env.outboxLockTimeoutSeconds,
  maxAttempts = env.outboxMaxAttempts,
  baseBackoffSeconds = env.outboxBaseBackoffSeconds,
  maxBackoffSeconds = env.outboxMaxBackoffSeconds
} = {}) {
  return recoverStaleProcessingEvents({
    lockTimeoutSeconds,
    maxAttempts,
    baseBackoffSeconds,
    maxBackoffSeconds
  });
}
