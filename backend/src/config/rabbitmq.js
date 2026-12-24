import amqp from 'amqplib';
import { env } from './env.js';

/**
 * Quản lý kết nối AMQP, ConfirmChannel, thiết lập Topology RabbitMQ 4
 * và theo dõi đồng thời cả Publisher Confirm (ACK) lẫn basic.return (mandatory=true).
 */
export class RabbitMQPublisherClient {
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

    this.connection = null;
    this.channel = null;
    this.connectPromise = null;
    // Lưu các message bị broker trả về do không thể định tuyến (mandatory=true) theo messageId
    this.returnedMessages = new Map();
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

  /**
   * Đảm bảo kết nối RabbitMQ, ConfirmChannel và Topology đã sẵn sàng.
   */
  async ensureReady() {
    if (this.connection && this.channel) {
      return this.channel;
    }

    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = this.#connectAndAssertTopology();
    try {
      return await this.connectPromise;
    } finally {
      this.connectPromise = null;
    }
  }

  async #connectAndAssertTopology() {
    const conn = await amqp.connect(this.buildConnectionOptions());
    conn.on('error', (err) => {
      console.error('Lỗi kết nối RabbitMQ:', err.message);
    });
    conn.on('close', () => {
      if (this.connection === conn) {
        this.connection = null;
        this.channel = null;
      }
    });

    const ch = await conn.createConfirmChannel();
    ch.on('error', (err) => {
      console.error('Lỗi ConfirmChannel RabbitMQ:', err.message);
    });
    ch.on('close', () => {
      if (this.channel === ch) {
        this.channel = null;
      }
    });

    // Theo dõi message bị broker trả về (unroutable) khi mandatory=true
    ch.on('return', (msg) => {
      const msgId = msg?.properties?.messageId;
      if (msgId) {
        this.returnedMessages.set(msgId, {
          replyCode: msg.fields?.replyCode,
          replyText: msg.fields?.replyText,
          exchange: msg.fields?.exchange,
          routingKey: msg.fields?.routingKey
        });
      }
    });

    await this.assertTopology(ch);

    this.connection = conn;
    this.channel = ch;
    return ch;
  }

  /**
   * Khai báo Topology chuẩn cho Giai đoạn 4 (classic durable queue + DLX/DLQ).
   */
  async assertTopology(channel) {
    // Dead Letter Exchange & Dead Letter Queue chuẩn bị cho Worker ở Giai đoạn 5
    await channel.assertExchange(this.dlx, 'direct', { durable: true });
    await channel.assertQueue(this.dlq, {
      durable: true,
      arguments: {
        'x-queue-type': 'classic'
      }
    });
    await channel.bindQueue(this.dlq, this.dlx, this.dlqRoutingKey);

    // Exchange chính & Classic Durable Queue chính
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
   * Gửi 1 message bền vững (persistent) lên Exchange với mandatory=true và chờ Broker Confirm.
   * Nếu message bị unroutable (basic.return) hoặc bị NACK, hàm sẽ ném lỗi để không đánh dấu PUBLISHED.
   */
  async publishWithConfirm({
    exchange = this.exchange,
    routingKey = this.routingKey,
    payload,
    messageId,
    correlationId = null,
    headers = {}
  }) {
    if (!messageId) {
      throw new Error('messageId (event_key) là bắt buộc khi publish message');
    }

    const channel = await this.ensureReady();
    const contentBuffer = Buffer.from(JSON.stringify(payload), 'utf8');

    this.returnedMessages.delete(messageId);

    try {
      await new Promise((resolve, reject) => {
        const publishOptions = {
          persistent: true,
          mandatory: true,
          contentType: 'application/json',
          contentEncoding: 'utf-8',
          messageId,
          timestamp: Math.floor(Date.now() / 1000),
          headers
        };

        if (correlationId !== null && correlationId !== undefined) {
          publishOptions.correlationId = String(correlationId);
        }

        const canWriteMore = channel.publish(
          exchange,
          routingKey,
          contentBuffer,
          publishOptions,
          (err) => {
            if (err) {
              reject(new Error(`RabbitMQ Publisher NACK/Confirm lỗi: ${err.message}`));
              return;
            }
            resolve();
          }
        );

        // Xử lý backpressure nếu buffer socket tạm đầy (Confirm callback vẫn quyết định resolve)
        if (!canWriteMore) {
          channel.once('drain', () => {});
        }
      });

      // Theo AMQP 0-9-1, nếu mandatory=true mà không định tuyến được, basic.return đến trước basic.ack
      const returnInfo = this.returnedMessages.get(messageId);
      if (returnInfo) {
        throw new Error(
          `Message unroutable (basic.return ${returnInfo.replyCode} - ${returnInfo.replyText}) tại exchange="${returnInfo.exchange}", routingKey="${returnInfo.routingKey}"`
        );
      }
    } finally {
      this.returnedMessages.delete(messageId);
    }
  }

  /**
   * Đóng channel và connection RabbitMQ an toàn khi tắt tiến trình.
   */
  async close() {
    const ch = this.channel;
    const conn = this.connection;
    this.channel = null;
    this.connection = null;
    this.returnedMessages.clear();

    if (ch) {
      await ch.close().catch(() => {});
    }
    if (conn) {
      await conn.close().catch(() => {});
    }
  }
}
