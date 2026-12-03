import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { checkDatabaseConnection, closeDatabasePool } from '../config/database.js';
import { env, validatePublisherEnv } from '../config/env.js';
import { RabbitMQPublisherClient } from '../config/rabbitmq.js';
import { processOutboxBatch, runStaleLockRecovery } from './outboxPublisher.service.js';

/**
 * Điều phối vòng lặp polling Outbox và thu hồi stale lock trong tiến trình OS độc lập.
 */
export class PublisherRunner {
  constructor(options = {}) {
    this.instanceId =
      options.instanceId ||
      `pub-${os.hostname().slice(0, 16)}-${process.pid}-${randomUUID().slice(0, 8)}`;
    this.pollIntervalMs = options.pollIntervalMs || env.outboxPollIntervalMs;
    this.recoveryIntervalMs = options.recoveryIntervalMs || env.outboxRecoveryIntervalMs;
    this.batchSize = options.batchSize || env.outboxBatchSize;

    this.rabbitClient = options.rabbitClient || new RabbitMQPublisherClient();
    this.pollTimer = null;
    this.recoveryTimer = null;
    this.isStopping = false;
    this.activePollPromise = null;
    this.activeRecoveryPromise = null;
  }

  async start() {
    validatePublisherEnv();

    const dbInfo = await checkDatabaseConnection();
    console.log(
      `[OutboxPublisher:${this.instanceId}] Kết nối MySQL thành công (${dbInfo.database_name} - MySQL ${dbInfo.mysql_version}).`
    );

    await this.rabbitClient.ensureReady();
    console.log(
      `[OutboxPublisher:${this.instanceId}] Kết nối RabbitMQ thành công (exchange="${this.rabbitClient.exchange}", queue="${this.rabbitClient.queue}", routingKey="${this.rabbitClient.routingKey}").`
    );

    // Thực thi ngay 1 lượt recovery và poll khi khởi động
    await this.triggerRecovery();
    await this.triggerPoll();

    this.pollTimer = setInterval(() => {
      this.triggerPoll().catch((err) => {
        console.error(`[OutboxPublisher:${this.instanceId}] Lỗi vòng lặp poll:`, err.message);
      });
    }, this.pollIntervalMs);

    this.recoveryTimer = setInterval(() => {
      this.triggerRecovery().catch((err) => {
        console.error(`[OutboxPublisher:${this.instanceId}] Lỗi vòng lặp recovery:`, err.message);
      });
    }, this.recoveryIntervalMs);
  }

  async triggerPoll() {
    if (this.isStopping || this.activePollPromise) {
      return null;
    }

    this.activePollPromise = (async () => {
      let totalPublished = 0;
      while (!this.isStopping) {
        const result = await processOutboxBatch({
          rabbitClient: this.rabbitClient,
          instanceId: this.instanceId,
          batchSize: this.batchSize
        });

        totalPublished += result.publishedCount;

        if (result.claimedCount > 0) {
          console.log(
            `[OutboxPublisher:${this.instanceId}] Batch claimed=${result.claimedCount}, published=${result.publishedCount}, retry/fail=${result.retriedOrFailedCount + result.permanentFailedCount}`
          );
        }

        // Tiếp tục rút nhanh nếu batch đầy, dừng khi hết backlog đến hạn
        if (result.claimedCount < this.batchSize) {
          break;
        }
      }
      return totalPublished;
    })();

    try {
      return await this.activePollPromise;
    } finally {
      this.activePollPromise = null;
    }
  }

  async triggerRecovery() {
    if (this.isStopping || this.activeRecoveryPromise) {
      return null;
    }

    this.activeRecoveryPromise = (async () => {
      const recovery = await runStaleLockRecovery();
      if (recovery.recoveredCount > 0 || recovery.failedCount > 0) {
        console.warn(
          `[OutboxPublisher:${this.instanceId}] Stale lock recovery: recovered=${recovery.recoveredCount}, failed=${recovery.failedCount}`
        );
      }
      return recovery;
    })();

    try {
      return await this.activeRecoveryPromise;
    } finally {
      this.activeRecoveryPromise = null;
    }
  }

  async stop(signal = 'STOP') {
    if (this.isStopping) return;
    this.isStopping = true;
    console.log(`[OutboxPublisher:${this.instanceId}] Đang dừng (${signal})...`);

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = null;
    }

    // Chờ batch đang chạy dở hoàn tất trước khi đóng kết nối
    await Promise.allSettled(
      [this.activePollPromise, this.activeRecoveryPromise].filter(Boolean)
    );

    await this.rabbitClient.close();
    await closeDatabasePool();
    console.log(`[OutboxPublisher:${this.instanceId}] Đã đóng RabbitMQ và MySQL pool an toàn.`);
  }
}
