import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { checkDatabaseConnection, closeDatabasePool } from '../config/database.js';
import { env, validateWorkerEnv } from '../config/env.js';
import { SmtpMailer } from '../config/mailer.js';
import { RabbitMQConsumerClient } from '../config/rabbitmq.js';
import { recoverStaleProcessingDeliveries } from '../repositories/delivery.repository.js';
import { DeliveryProcessor } from '../services/deliveryProcessor.service.js';

/**
 * Điều phối vòng đời tiến trình Notification Worker độc lập:
 * - Kiểm tra MySQL, Mailpit SMTP, RabbitMQ trước khi consume.
 * - Theo dõi các Job đang xử lý (in-flight) để Graceful Shutdown an toàn.
 * - Tạm dừng consumer (cooldown) khi SMTP hoặc DB gặp sự cố diện rộng.
 * - Định kỳ phục hồi bản ghi PROCESSING bị treo (stale lock recovery).
 */
export class WorkerRunner {
  constructor(options = {}) {
    this.workerId =
      options.workerId ||
      process.env.WORKER_ID ||
      `w-${os.hostname().slice(0, 14)}-${process.pid}-${randomUUID().slice(0, 6)}`;

    this.lockTimeoutSeconds = options.lockTimeoutSeconds || env.workerLockTimeoutSeconds;
    this.recoveryIntervalMs = options.recoveryIntervalMs || env.workerRecoveryIntervalMs;
    this.pauseCooldownMs = options.pauseCooldownMs || env.workerPauseCooldownMs;

    this.mailer = options.mailer || new SmtpMailer();
    this.rabbitClient = options.rabbitClient || new RabbitMQConsumerClient();
    this.processor =
      options.processor ||
      new DeliveryProcessor({
        workerId: this.workerId,
        mailer: this.mailer,
        rabbitClient: this.rabbitClient,
        onInfraTrip: (err, category) => this.handleInfraTrip(err, category)
      });

    this.inFlight = new Set();
    this.recoveryTimer = null;
    this.cooldownTimer = null;
    this.activeRecoveryPromise = null;
    this.isStopping = false;
  }

  async start() {
    validateWorkerEnv();

    const dbInfo = await checkDatabaseConnection();
    console.log(
      `[Worker:${this.workerId}] Kết nối MySQL thành công (${dbInfo.database_name} - MySQL ${dbInfo.mysql_version}).`
    );

    await this.mailer.verify();
    console.log(
      `[Worker:${this.workerId}] Kết nối SMTP sẵn sàng (${this.mailer.host}:${this.mailer.port}).`
    );

    await this.rabbitClient.ensureConnected();
    console.log(
      `[Worker:${this.workerId}] Kết nối RabbitMQ thành công (queue="${this.rabbitClient.queue}", prefetch=${this.rabbitClient.prefetch}).`
    );

    await this.triggerRecovery();

    await this.rabbitClient.startConsuming((msg) => {
      const task = this.processor.processMessage(msg).finally(() => {
        this.inFlight.delete(task);
      });
      this.inFlight.add(task);
      return task;
    });

    console.log(`[Worker:${this.workerId}] Bắt đầu lắng nghe message từ RabbitMQ...`);

    this.recoveryTimer = setInterval(() => {
      this.triggerRecovery().catch((err) => {
        console.error(`[Worker:${this.workerId}] Lỗi stale lock recovery:`, err.message);
      });
    }, this.recoveryIntervalMs);
  }

  async triggerRecovery() {
    if (this.isStopping || this.activeRecoveryPromise) {
      return null;
    }

    this.activeRecoveryPromise = (async () => {
      const res = await recoverStaleProcessingDeliveries({
        lockTimeoutSeconds: this.lockTimeoutSeconds,
        baseBackoffSeconds: env.workerBaseBackoffSeconds,
        maxBackoffSeconds: env.workerMaxBackoffSeconds
      });
      if (res.recoveredCount > 0 || res.failedCount > 0) {
        console.warn(
          `[Worker:${this.workerId}] Stale lock recovery: recovered=${res.recoveredCount}, failed=${res.failedCount}`
        );
      }
      return res;
    })();

    try {
      return await this.activeRecoveryPromise;
    } finally {
      this.activeRecoveryPromise = null;
    }
  }

  /**
   * Tạm ngừng nhận message mới khi SMTP/DB lỗi cấu hình hoặc sập diện rộng,
   * kiểm tra lại hạ tầng sau cooldown trước khi mở lại consumer.
   */
  async handleInfraTrip(error, category) {
    if (this.isStopping) return;

    console.error(
      `[Worker:${this.workerId}] Tạm ngừng consumer do sự cố hạ tầng (${category}): ${error.message}`
    );

    await this.rabbitClient.pauseConsuming();

    if (this.cooldownTimer) {
      return;
    }

    this.cooldownTimer = setTimeout(async () => {
      this.cooldownTimer = null;
      if (this.isStopping) return;

      try {
        await checkDatabaseConnection();
        await this.mailer.verify();
        this.processor.consecutiveInfraFailures = 0;
        await this.rabbitClient.resumeConsuming();
        console.log(`[Worker:${this.workerId}] Hạ tầng đã phục hồi, tiếp tục consume queue.`);
      } catch (probeError) {
        console.warn(
          `[Worker:${this.workerId}] Hạ tầng chưa phục hồi (${probeError.message}), tiếp tục tạm dừng...`
        );
        await this.handleInfraTrip(probeError, category);
      }
    }, this.pauseCooldownMs);
  }

  async stop(signal = 'STOP') {
    if (this.isStopping) return;
    this.isStopping = true;
    console.log(`[Worker:${this.workerId}] Đang dừng an toàn (${signal})...`);

    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = null;
    }
    if (this.cooldownTimer) {
      clearTimeout(this.cooldownTimer);
      this.cooldownTimer = null;
    }

    // Ngừng nhận message mới trước, sau đó đợi toàn bộ Job đang xử lý hoàn tất
    await this.rabbitClient.cancelConsumer();

    if (this.inFlight.size > 0) {
      console.log(
        `[Worker:${this.workerId}] Đang chờ ${this.inFlight.size} tác vụ in-flight hoàn tất...`
      );
      await Promise.allSettled([...this.inFlight]);
    }

    if (this.activeRecoveryPromise) {
      await Promise.allSettled([this.activeRecoveryPromise]);
    }

    await this.rabbitClient.close();
    this.mailer.close();
    await closeDatabasePool();
    console.log(`[Worker:${this.workerId}] Đã đóng RabbitMQ, SMTP và MySQL pool an toàn.`);
  }
}
