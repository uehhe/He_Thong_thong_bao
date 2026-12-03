import nodemailer from 'nodemailer';
import { env } from './env.js';

/**
 * Bao bọc Nodemailer SMTP Transporter gửi email qua Mailpit (hoặc SMTP server).
 */
export class SmtpMailer {
  constructor(config = {}) {
    this.host = config.host || env.smtpHost;
    this.port = config.port || env.smtpPort;
    this.secure = config.secure !== undefined ? config.secure : env.smtpSecure;
    this.from = config.from || env.smtpFrom;
    this.timeoutMs = config.timeoutMs || env.workerSmtpTimeoutMs;
    this.user = config.user ?? env.smtpUser;
    this.pass = config.pass ?? env.smtpPass;
    this.transporter = null;
  }

  getTransporter() {
    if (!this.transporter) {
      const transportOptions = {
        host: this.host,
        port: this.port,
        secure: this.secure,
        connectionTimeout: this.timeoutMs,
        greetingTimeout: this.timeoutMs,
        socketTimeout: this.timeoutMs
      };

      if (this.user && this.pass) {
        transportOptions.auth = {
          user: this.user,
          pass: this.pass
        };
      }

      this.transporter = nodemailer.createTransport(transportOptions);
    }
    return this.transporter;
  }

  /**
   * Kiểm tra kết nối SMTP sẵn sàng trước khi nhận message từ RabbitMQ.
   */
  async verify() {
    const transporter = this.getTransporter();
    return transporter.verify();
  }

  /**
   * Gửi 1 email thông báo và trả về provider_message_id.
   */
  async sendNotification({
    toEmail,
    toName,
    subject,
    content,
    deliveryId,
    campaignId,
    attemptNumber
  }) {
    const transporter = this.getTransporter();
    const recipientDisplay = toName ? `"${toName.replace(/"/g, '')}" <${toEmail}>` : toEmail;

    const info = await transporter.sendMail({
      from: this.from,
      to: recipientDisplay,
      subject,
      text: content,
      headers: {
        'X-Delivery-ID': String(deliveryId),
        'X-Campaign-ID': String(campaignId),
        'X-Attempt-Number': String(attemptNumber)
      }
    });

    return {
      providerMessageId: info?.messageId || null,
      accepted: info?.accepted || [],
      rejected: info?.rejected || []
    };
  }

  close() {
    if (this.transporter) {
      this.transporter.close();
      this.transporter = null;
    }
  }
}
