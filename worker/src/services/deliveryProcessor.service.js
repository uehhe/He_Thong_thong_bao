import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import {
  claimDeliveryForProcessing,
  markDeliveryFailed,
  markDeliverySent,
  releaseDeliveryLockOnInfraPause,
  scheduleDeliveryAutoRetry
} from '../repositories/delivery.repository.js';
import { calculateBackoffSeconds } from './backoff.js';
import { classifySmtpError, ErrorCategory } from './errorClassifier.js';

export const deliveryMessageSchema = z
  .object({
    schema_version: z.literal(1),
    delivery_id: z.number().int().positive(),
    campaign_id: z.number().int().positive()
  })
  .strict();

export function parseAndValidateMessage(rawBuffer) {
  const text = rawBuffer.toString('utf8');
  const json = JSON.parse(text);
  return deliveryMessageSchema.parse(json);
}

export function generateDeliveryClaimToken(workerId = 'worker') {
  const prefix = String(workerId).slice(0, 40);
  return `wrk-${prefix}:${randomUUID()}`;
}

/**
 * Bộ xử lý một message từ RabbitMQ theo đúng thứ tự an toàn:
 * 1. Validate message -> sai đưa vào DLQ (nack(false)).
 * 2. Claim Delivery dưới khóa FOR UPDATE + fencing token.
 * 3. Gửi email qua Mailpit SMTP (ngoài Transaction).
 * 4. Lưu kết quả vào MySQL rồi mới ACK hoặc NACK(false) -> DLQ.
 */
export class DeliveryProcessor {
  constructor({
    workerId = 'worker',
    mailer,
    rabbitClient,
    repositories = {
      claimDeliveryForProcessing,
      markDeliverySent,
      scheduleDeliveryAutoRetry,
      markDeliveryFailed,
      releaseDeliveryLockOnInfraPause
    },
    baseBackoffSeconds = env.workerBaseBackoffSeconds,
    maxBackoffSeconds = env.workerMaxBackoffSeconds,
    smtpFailureThreshold = env.workerSmtpFailureThreshold,
    onInfraTrip = null
  }) {
    this.workerId = workerId;
    this.mailer = mailer;
    this.rabbitClient = rabbitClient;
    this.repos = repositories;
    this.baseBackoffSeconds = baseBackoffSeconds;
    this.maxBackoffSeconds = maxBackoffSeconds;
    this.smtpFailureThreshold = smtpFailureThreshold;
    this.onInfraTrip = onInfraTrip;
    this.consecutiveInfraFailures = 0;
  }

  async processMessage(msg) {
    let payload;
    try {
      payload = parseAndValidateMessage(msg.content);
    } catch (parseError) {
      console.error('[Worker:Processor] Message không hợp lệ -> chuyển DLQ:', parseError.message);
      this.rabbitClient.nack(msg, false);
      return { action: 'DLQ_INVALID_MESSAGE' };
    }

    const claimToken = generateDeliveryClaimToken(this.workerId);
    let claimResult;

    try {
      claimResult = await this.repos.claimDeliveryForProcessing({
        deliveryId: payload.delivery_id,
        campaignId: payload.campaign_id,
        claimToken
      });
    } catch (dbClaimError) {
      console.error(
        `[Worker:Processor] Lỗi MySQL khi claim delivery=${payload.delivery_id}:`,
        dbClaimError.message
      );
      // Chưa lưu được trạng thái an toàn -> không ACK, tạm dừng consumer để tránh requeue nóng
      if (this.onInfraTrip) {
        await this.onInfraTrip(dbClaimError, 'DB_ERROR');
      }
      this.rabbitClient.nack(msg, true);
      return { action: 'REQUEUE_DB_ERROR' };
    }

    switch (claimResult.outcome) {
      case 'NOT_FOUND':
        console.warn(
          `[Worker:Processor] Không tìm thấy delivery_id=${payload.delivery_id}, campaign_id=${payload.campaign_id} -> chuyển DLQ`
        );
        this.rabbitClient.nack(msg, false);
        return { action: 'DLQ_NOT_FOUND' };

      case 'ALREADY_SENT':
      case 'ALREADY_FAILED':
      case 'IN_PROGRESS':
      case 'CAMPAIGN_CANCELLED':
      case 'RECIPIENT_INELIGIBLE':
        this.rabbitClient.ack(msg);
        return { action: `ACK_${claimResult.outcome}` };

      case 'CLAIMED':
        break;

      default:
        this.rabbitClient.nack(msg, false);
        return { action: 'DLQ_UNKNOWN_OUTCOME' };
    }

    const delivery = claimResult.delivery;
    const nextAttemptNumber = Number(delivery.attempt_count || 0) + 1;
    const startedAt = new Date();

    try {
      const sendResult = await this.mailer.sendNotification({
        toEmail: delivery.recipient_email,
        toName: delivery.recipient_name,
        subject: delivery.campaign_subject,
        content: delivery.campaign_content,
        deliveryId: delivery.id,
        campaignId: delivery.campaign_id,
        attemptNumber: nextAttemptNumber
      });
      const finishedAt = new Date();

      this.consecutiveInfraFailures = 0;

      const saved = await this.repos.markDeliverySent({
        deliveryId: delivery.id,
        campaignId: delivery.campaign_id,
        claimToken,
        attemptNumber: nextAttemptNumber,
        providerMessageId: sendResult.providerMessageId,
        startedAt,
        finishedAt
      });

      if (!saved.updated) {
        console.warn(
          `[Worker:Processor] Mất fencing lock khi lưu SENT cho delivery=${delivery.id}`
        );
      }

      // Chỉ ACK sau khi MySQL đã COMMIT SENT thành công
      this.rabbitClient.ack(msg);
      return { action: 'ACK_SENT', deliveryId: delivery.id, attemptNumber: nextAttemptNumber };
    } catch (error) {
      const finishedAt = new Date();
      return this.#handleSendOrPersistFailure({
        msg,
        delivery,
        claimToken,
        nextAttemptNumber,
        startedAt,
        finishedAt,
        error
      });
    }
  }

  async #handleSendOrPersistFailure({
    msg,
    delivery,
    claimToken,
    nextAttemptNumber,
    startedAt,
    finishedAt,
    error
  }) {
    const classification = classifySmtpError(error);

    if (classification.isInfraFailure) {
      this.consecutiveInfraFailures += 1;
    } else {
      this.consecutiveInfraFailures = 0;
    }

    // Lỗi cấu hình hoặc mất kết nối SMTP diện rộng -> không đánh dấu FAILED hàng loạt
    const isWidespreadInfraOutage =
      classification.category === ErrorCategory.CONFIG_ERROR ||
      this.consecutiveInfraFailures >= this.smtpFailureThreshold;

    if (isWidespreadInfraOutage) {
      await this.repos
        .releaseDeliveryLockOnInfraPause({
          deliveryId: delivery.id,
          campaignId: delivery.campaign_id,
          claimToken,
          errorMessage: error.message
        })
        .catch(() => {});

      this.rabbitClient.nack(msg, true);
      if (this.onInfraTrip) {
        await this.onInfraTrip(error, classification.category);
      }
      return { action: 'PAUSED_INFRA_OUTAGE', category: classification.category };
    }

    const currentRetry = Number(delivery.retry_count || 0);
    const maxRetries = Number(delivery.max_retries || 0);

    try {
      // Lỗi SMTP tạm thời và còn lượt Retry -> Auto Retry qua Outbox Pattern
      if (classification.retryable && currentRetry < maxRetries) {
        const nextRetryCount = currentRetry + 1;
        const delaySeconds = calculateBackoffSeconds(
          currentRetry,
          this.baseBackoffSeconds,
          this.maxBackoffSeconds
        );

        await this.repos.scheduleDeliveryAutoRetry({
          deliveryId: delivery.id,
          campaignId: delivery.campaign_id,
          claimToken,
          attemptNumber: nextAttemptNumber,
          nextRetryCount,
          delaySeconds,
          errorMessage: error.message,
          startedAt,
          finishedAt
        });

        this.rabbitClient.ack(msg);
        return {
          action: 'ACK_AUTO_RETRY',
          deliveryId: delivery.id,
          nextRetryCount,
          delaySeconds
        };
      }

      // Lỗi vĩnh viễn hoặc đã hết lượt Retry -> lưu FAILED + delivery_attempts rồi đẩy DLQ
      await this.repos.markDeliveryFailed({
        deliveryId: delivery.id,
        campaignId: delivery.campaign_id,
        claimToken,
        attemptNumber: nextAttemptNumber,
        errorMessage: error.message,
        startedAt,
        finishedAt
      });

      this.rabbitClient.nack(msg, false);
      return {
        action: 'DLQ_FAILED',
        deliveryId: delivery.id,
        attemptNumber: nextAttemptNumber
      };
    } catch (dbPersistError) {
      console.error(
        `[Worker:Processor] Lỗi MySQL khi lưu kết quả thất bại cho delivery=${delivery.id}:`,
        dbPersistError.message
      );
      if (this.onInfraTrip) {
        await this.onInfraTrip(dbPersistError, 'DB_ERROR');
      }
      this.rabbitClient.nack(msg, true);
      return { action: 'REQUEUE_DB_PERSIST_ERROR' };
    }
  }
}
