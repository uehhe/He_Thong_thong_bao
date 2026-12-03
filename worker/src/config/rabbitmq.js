import amqp from 'amqplib';
import { env } from './env.js';

/**
 * Quản lý kết nối AMQP cho Notification Worker:
 * - Consumer Prefetch
 * - Manual ACK / NACK (requeue=false -> DLQ)
 * - Auto Reconnect với exponential backoff khi RabbitMQ mất kết nối
 * - Pause / Resume consumer khi SMTP gặp sự cố diện rộng
 */
export class RabbitMQConsumerClient {
  constructor(config = {}) {
    this.host = config.host || env.rabbitmqHost;
    this.port = config.port || env.rabbitmqPort;
    this.vhost = config.vhost || env.rabbitmqVhost;
    this.user = config.user || env.rabbitmqUser;
    this.pass = config.pass ?? env.rabbitmqPass;

    this.exchange = config.exchange || env.rabbitmqExchange;
    this.queue = config.queue || env.rabbitmqQueue;
    this.routingKey = config.routingKey || env.rabbitmqRoutingKey;
    this.dlx = config.dlx || env.rabbitmqDlx;
    this.dlq = config.dlq || env.rabbitmqDlq;
    this.dlqRoutingKey = config.dlqRoutingKey || env.rabbitmqDlqRoutingKey;

    this.prefetch = config.prefetch || env.workerPrefetch;
    this.reconnectBaseMs = config.reconnectBaseMs || 1000;
    this.reconnectMaxMs = config.reconnectMaxMs || 30000;

    this.connection = null;
    this.channel = null;
    this.consumerTag = null;
    this.messageHandler = null;
    this.isClosing = false;
    this.isPaused = false;
    this.reconnectAttempt = 0;
    this.reconnectTimer = null;
    this.connectPromise = null;
    this.onReconnectCallback = config.onReconnect || null;
  }

  buildConnectionOptions() {
    return {
      protocol: 'amqp',
      hostname: this.host,
      port: this.port,
      username: this.user,
      password: this.pass,
      vhost: this.vhost,
      heartbeat: 30
    };
  }

  async ensureConnected() {
    if (this.connection && this.channel) {
      return this.channel;
    }

    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = this.#connectAndPrepare();
    try {
      return await this.connectPromise;
    } finally {
      this.connectPromise = null;
    }
  }

  async #connectAndPrepare() {
    const conn = await amqp.connect(this.buildConnectionOptions());

    conn.on('error', (err) => {
      if (!this.isClosing) {
        console.error('[Worker:RabbitMQ] Lỗi kết nối AMQP:', err.message);
      }
    });

    conn.on('close', () => {
      if (this.connection === conn) {
        this.connection = null;
        this.channel = null;
        this.consumerTag = null;
        if (!this.isClosing) {
          this.#scheduleReconnect();
        }
      }
    });

    const ch = await conn.createChannel();
    ch.on('error', (err) => {
      if (!this.isClosing) {
        console.error('[Worker:RabbitMQ] Lỗi channel AMQP:', err.message);
      }
    });
    ch.on('close', () => {
      if (this.channel === ch) {
        this.channel = null;
        this.consumerTag = null;
      }
    });

    await this.assertTopology(ch);
    await ch.prefetch(this.prefetch);

    this.connection = conn;
    this.channel = ch;
    this.reconnectAttempt = 0;

    return ch;
  }

  async assertTopology(channel) {
    await channel.assertExchange(this.dlx, 'direct', { durable: true });
    await channel.assertQueue(this.dlq, {
      durable: true,
      arguments: {
        'x-queue-type': 'classic'
      }
    });
    await channel.bindQueue(this.dlq, this.dlx, this.dlqRoutingKey);

    await channel.assertExchange(this.exchange, 'direct', { durable: true });
    await channel.assertQueue(this.queue, {
      durable: true,
      arguments: {
        'x-queue-type': 'classic',
        'x-dead-letter-exchange': this.dlx,
        'x-dead-letter-routing-key': this.dlqRoutingKey
      }
    });
    await channel.bindQueue(this.queue, this.exchange, this.routingKey);
  }

  /**
   * Đăng ký nhận message từ queue với Manual ACK.
   */
  async startConsuming(onMessage) {
    this.messageHandler = onMessage;
    this.isPaused = false;
    await this.#attachConsumer();
  }

  async #attachConsumer() {
    if (this.isClosing || this.isPaused || !this.messageHandler) {
      return;
    }

    const ch = await this.ensureConnected();
    if (this.consumerTag) {
      return;
    }

    const { consumerTag } = await ch.consume(
      this.queue,
      (msg) => {
        if (!msg) {
          // Broker hủy consumer (ví dụ queue bị xóa hoặc connection reset)
          this.consumerTag = null;
          return;
        }
        Promise.resolve(this.messageHandler(msg)).catch((err) => {
          console.error('[Worker:RabbitMQ] Lỗi không mong muốn trong handler:', err.message);
        });
      },
      { noAck: false }
    );

    this.consumerTag = consumerTag;
  }

  /**
   * Tạm ngừng nhận message mới từ RabbitMQ (ví dụ khi SMTP bị sự cố diện rộng).
   */
  async pauseConsuming() {
    this.isPaused = true;
    const ch = this.channel;
    const tag = this.consumerTag;
    this.consumerTag = null;
    if (ch && tag) {
      await ch.cancel(tag).catch(() => {});
    }
  }

  /**
   * Tiếp tục nhận message sau khi đã tạm dừng.
   */
  async resumeConsuming() {
    this.isPaused = false;
    await this.#attachConsumer();
  }

  ack(msg) {
    if (this.channel && msg) {
      try {
        this.channel.ack(msg);
      } catch (err) {
        console.warn('[Worker:RabbitMQ] Không thể ACK (channel đã đóng):', err.message);
      }
    }
  }

  nack(msg, requeue = false) {
    if (this.channel && msg) {
      try {
        this.channel.nack(msg, false, requeue);
      } catch (err) {
        console.warn('[Worker:RabbitMQ] Không thể NACK (channel đã đóng):', err.message);
      }
    }
  }

  #scheduleReconnect() {
    if (this.isClosing || this.reconnectTimer) {
      return;
    }

    const delayMs = Math.min(
      this.reconnectBaseMs * 2 ** this.reconnectAttempt,
      this.reconnectMaxMs
    );
    this.reconnectAttempt += 1;

    console.warn(`[Worker:RabbitMQ] Mất kết nối, thử kết nối lại sau ${delayMs}ms...`);

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.isClosing) return;

      try {
        await this.ensureConnected();
        if (!this.isPaused && this.messageHandler) {
          await this.#attachConsumer();
        }
        console.log('[Worker:RabbitMQ] Đã kết nối lại và tiếp tục consume queue thành công.');
        if (this.onReconnectCallback) {
          this.onReconnectCallback();
        }
      } catch (err) {
        console.error('[Worker:RabbitMQ] Kết nối lại thất bại:', err.message);
        this.#scheduleReconnect();
      }
    }, delayMs);
  }

  /**
   * Ngừng nhận message mới (cancel consumer), sau đó đóng channel và connection an toàn.
   */
  async cancelConsumer() {
    const ch = this.channel;
    const tag = this.consumerTag;
    this.consumerTag = null;
    if (ch && tag) {
      await ch.cancel(tag).catch(() => {});
    }
  }

  async close() {
    this.isClosing = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    await this.cancelConsumer();

    const ch = this.channel;
    const conn = this.connection;
    this.channel = null;
    this.connection = null;

    if (ch) {
      await ch.close().catch(() => {});
    }
    if (conn) {
      await conn.close().catch(() => {});
    }
  }
}
