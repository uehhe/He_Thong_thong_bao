import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Đọc trực tiếp file .env gốc của dự án (notification-system/.env), không tạo worker/.env
const rootEnvPath = path.resolve(__dirname, '../../../.env');
dotenv.config({ path: rootEnvPath });

function parseBool(value, defaultValue = false) {
  if (value === undefined || value === null || value === '') return defaultValue;
  return ['true', '1', 'yes'].includes(String(value).trim().toLowerCase());
}

/**
 * Đọc cấu hình động từ process.env cho tiến trình Notification Worker.
 */
export const env = {
  get nodeEnv() {
    return process.env.NODE_ENV || 'development';
  },
  get dbHost() {
    return process.env.DB_HOST || '127.0.0.1';
  },
  get dbPort() {
    return Number(process.env.DB_PORT || 3307);
  },
  get dbName() {
    return process.env.DB_NAME || process.env.MYSQL_DATABASE || '';
  },
  get dbUser() {
    return process.env.DB_USER || process.env.MYSQL_USER || '';
  },
  get dbPassword() {
    return process.env.DB_PASSWORD ?? process.env.MYSQL_PASSWORD ?? '';
  },
  get dbConnectionLimit() {
    return Number(process.env.DB_CONNECTION_LIMIT || 10);
  },
  get rabbitmqHost() {
    return process.env.RABBITMQ_HOST || '127.0.0.1';
  },
  get rabbitmqPort() {
    return Number(process.env.RABBITMQ_PORT || 5672);
  },
  get rabbitmqVhost() {
    return process.env.RABBITMQ_VHOST || '/';
  },
  get rabbitmqUser() {
    return process.env.RABBITMQ_USER || process.env.RABBITMQ_DEFAULT_USER || '';
  },
  get rabbitmqPass() {
    return process.env.RABBITMQ_PASS ?? process.env.RABBITMQ_DEFAULT_PASS ?? '';
  },
  get rabbitmqExchange() {
    return process.env.RABBITMQ_EXCHANGE || 'notification.exchange';
  },
  get rabbitmqQueue() {
    return process.env.RABBITMQ_QUEUE || 'notification.send.queue';
  },
  get rabbitmqRoutingKey() {
    return process.env.RABBITMQ_ROUTING_KEY || 'notification.send';
  },
  get rabbitmqDlx() {
    return process.env.RABBITMQ_DLX || 'notification.dlx';
  },
  get rabbitmqDlq() {
    return process.env.RABBITMQ_DLQ || 'notification.send.dlq';
  },
  get rabbitmqDlqRoutingKey() {
    return process.env.RABBITMQ_DLQ_ROUTING_KEY || 'notification.send.dlq';
  },
  get smtpHost() {
    return process.env.SMTP_HOST || '127.0.0.1';
  },
  get smtpPort() {
    return Number(process.env.SMTP_PORT || 1025);
  },
  get smtpSecure() {
    return parseBool(process.env.SMTP_SECURE, false);
  },
  get smtpFrom() {
    return process.env.SMTP_FROM || 'Notification System <no-reply@example.test>';
  },
  get smtpUser() {
    return process.env.SMTP_USER || '';
  },
  get smtpPass() {
    return process.env.SMTP_PASS || '';
  },
  get workerPrefetch() {
    return Number(process.env.WORKER_PREFETCH || 5);
  },
  get workerLockTimeoutSeconds() {
    return Number(process.env.WORKER_LOCK_TIMEOUT_SECONDS || 120);
  },
  get workerSmtpTimeoutMs() {
    return Number(process.env.WORKER_SMTP_TIMEOUT_MS || 15000);
  },
  get workerRecoveryIntervalMs() {
    return Number(process.env.WORKER_RECOVERY_INTERVAL_MS || 15000);
  },
  get workerBaseBackoffSeconds() {
    return Number(process.env.WORKER_BASE_BACKOFF_SECONDS || 5);
  },
  get workerMaxBackoffSeconds() {
    return Number(process.env.WORKER_MAX_BACKOFF_SECONDS || 300);
  },
  get workerSmtpFailureThreshold() {
    return Number(process.env.WORKER_SMTP_FAILURE_THRESHOLD || 5);
  },
  get workerPauseCooldownMs() {
    return Number(process.env.WORKER_PAUSE_COOLDOWN_MS || 15000);
  }
};

/**
 * Kiểm tra đầy đủ cấu hình bắt buộc trước khi khởi chạy Worker.
 */
export function validateWorkerEnv() {
  const missing = [];

  if (!env.dbName) missing.push('MYSQL_DATABASE (hoặc DB_NAME)');
  if (!env.dbUser) missing.push('MYSQL_USER (hoặc DB_USER)');
  if (!env.dbPassword) missing.push('MYSQL_PASSWORD (hoặc DB_PASSWORD)');
  if (!env.rabbitmqUser) missing.push('RABBITMQ_DEFAULT_USER (hoặc RABBITMQ_USER)');
  if (!env.rabbitmqPass) missing.push('RABBITMQ_DEFAULT_PASS (hoặc RABBITMQ_PASS)');
  if (!env.smtpHost) missing.push('SMTP_HOST');
  if (!env.smtpFrom) missing.push('SMTP_FROM');

  if (missing.length > 0) {
    throw new Error(
      `Thiếu biến môi trường bắt buộc cho Worker: ${missing.join(', ')}. Vui lòng kiểm tra file .env gốc.`
    );
  }

  if (!Number.isInteger(env.dbPort) || env.dbPort <= 0) {
    throw new Error('DB_PORT không hợp lệ.');
  }
  if (!Number.isInteger(env.rabbitmqPort) || env.rabbitmqPort <= 0) {
    throw new Error('RABBITMQ_PORT không hợp lệ.');
  }
  if (!Number.isInteger(env.smtpPort) || env.smtpPort <= 0) {
    throw new Error('SMTP_PORT không hợp lệ.');
  }
  if (!Number.isInteger(env.workerPrefetch) || env.workerPrefetch <= 0) {
    throw new Error('WORKER_PREFETCH phải là số nguyên dương.');
  }
  if (!Number.isInteger(env.workerLockTimeoutSeconds) || env.workerLockTimeoutSeconds <= 0) {
    throw new Error('WORKER_LOCK_TIMEOUT_SECONDS phải là số nguyên dương.');
  }
  if (!Number.isInteger(env.workerSmtpTimeoutMs) || env.workerSmtpTimeoutMs <= 0) {
    throw new Error('WORKER_SMTP_TIMEOUT_MS phải là số nguyên dương.');
  }
}
