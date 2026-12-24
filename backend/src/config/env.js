import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Đường dẫn xác định tới file .env gốc của dự án (notification-system/.env)
const rootEnvPath = path.resolve(__dirname, '../../../.env');
dotenv.config({ path: rootEnvPath });

/**
 * Đọc cấu hình động từ process.env để tương thích tốt với ESM và test environment.
 */
export const env = {
  get nodeEnv() {
    return process.env.NODE_ENV || 'development';
  },
  get port() {
    return Number(process.env.PORT || 3000);
  },
  get corsOrigin() {
    return process.env.CORS_ORIGIN || 'http://localhost:5173';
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
  get jwtSecret() {
    return process.env.JWT_SECRET || '';
  },
  get jwtExpiresIn() {
    return process.env.JWT_EXPIRES_IN || '8h';
  },
  get csvMaxFileSizeBytes() {
    return Number(process.env.CSV_MAX_FILE_SIZE_BYTES || 2 * 1024 * 1024);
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
  get outboxPollIntervalMs() {
    return Number(process.env.OUTBOX_POLL_INTERVAL_MS || 2000);
  },
  get outboxBatchSize() {
    return Number(process.env.OUTBOX_BATCH_SIZE || 20);
  },
  get outboxMaxAttempts() {
    return Number(process.env.OUTBOX_MAX_ATTEMPTS || 5);
  },
  get outboxLockTimeoutSeconds() {
    return Number(process.env.OUTBOX_LOCK_TIMEOUT_SECONDS || 60);
  },
  get outboxRecoveryIntervalMs() {
    return Number(process.env.OUTBOX_RECOVERY_INTERVAL_MS || 15000);
  },
  get outboxBaseBackoffSeconds() {
    return Number(process.env.OUTBOX_BASE_BACKOFF_SECONDS || 5);
  },
  get outboxMaxBackoffSeconds() {
    return Number(process.env.OUTBOX_MAX_BACKOFF_SECONDS || 300);
  }
};

/**
 * Kiểm tra các biến môi trường bắt buộc cho Campaign API.
 */
export function validateEnv() {
  const missing = [];

  if (!env.dbName) missing.push('MYSQL_DATABASE (hoặc DB_NAME)');
  if (!env.dbUser) missing.push('MYSQL_USER (hoặc DB_USER)');
  if (!env.dbPassword) missing.push('MYSQL_PASSWORD (hoặc DB_PASSWORD)');
  if (!env.jwtSecret) missing.push('JWT_SECRET');

  if (missing.length > 0) {
    throw new Error(
      `Thiếu biến môi trường bắt buộc: ${missing.join(', ')}. Vui lòng cấu hình trong file .env.`
    );
  }

  if (env.jwtSecret.length < 16) {
    throw new Error('JWT_SECRET phải có độ dài tối thiểu 16 ký tự để đảm bảo an toàn.');
  }

  if (!Number.isInteger(env.dbPort) || env.dbPort <= 0) {
    throw new Error('DB_PORT không hợp lệ.');
  }
}

/**
 * Kiểm tra các biến môi trường bắt buộc cho tiến trình RabbitMQ Outbox Publisher.
 */
export function validatePublisherEnv() {
  const missing = [];

  if (!env.dbName) missing.push('MYSQL_DATABASE (hoặc DB_NAME)');
  if (!env.dbUser) missing.push('MYSQL_USER (hoặc DB_USER)');
  if (!env.dbPassword) missing.push('MYSQL_PASSWORD (hoặc DB_PASSWORD)');
  if (!env.rabbitmqUser) missing.push('RABBITMQ_DEFAULT_USER (hoặc RABBITMQ_USER)');
  if (!env.rabbitmqPass) missing.push('RABBITMQ_DEFAULT_PASS (hoặc RABBITMQ_PASS)');

  if (missing.length > 0) {
    throw new Error(
      `Thiếu biến môi trường bắt buộc cho Publisher: ${missing.join(', ')}. Vui lòng cấu hình trong file .env.`
    );
  }

  if (!Number.isInteger(env.dbPort) || env.dbPort <= 0) {
    throw new Error('DB_PORT không hợp lệ.');
  }

  if (!Number.isInteger(env.rabbitmqPort) || env.rabbitmqPort <= 0) {
    throw new Error('RABBITMQ_PORT không hợp lệ.');
  }
}
