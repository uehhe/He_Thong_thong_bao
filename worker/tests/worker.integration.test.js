import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { env, validateWorkerEnv } from '../src/config/env.js';
import { closeDatabasePool, query } from '../src/config/database.js';
import { SmtpMailer } from '../src/config/mailer.js';
import { RabbitMQConsumerClient } from '../src/config/rabbitmq.js';
import {
  claimDeliveryForProcessing,
  recoverStaleProcessingDeliveries
} from '../src/repositories/delivery.repository.js';
import { DeliveryProcessor } from '../src/services/deliveryProcessor.service.js';
import { WorkerRunner } from '../src/runners/workerRunner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKER_ENTRY = path.resolve(__dirname, '../src/worker.js');
const PUBLISHER_ENTRY = path.resolve(__dirname, '../../backend/src/publisher.js');

validateWorkerEnv();

const TEST_TAG = `wrk${Date.now()}`;
const createdIds = {
  adminIds: [],
  recipientIds: [],
  campaignIds: [],
  mailpitIds: []
};

let adminId = null;
let activeRecipientIds = [];
let unsubscribedRecipientId = null;
let helperRabbit = null;

async function publishDirectToQueue(channel, deliveryId, campaignId, eventKey) {
  const payload = Buffer.from(
    JSON.stringify({
      schema_version: 1,
      delivery_id: deliveryId,
      campaign_id: campaignId
    }),
    'utf8'
  );
  channel.publish(env.rabbitmqExchange, env.rabbitmqRoutingKey, payload, {
    persistent: true,
    contentType: 'application/json',
    messageId: eventKey
  });
}

async function waitUntil(predicateFn, timeoutMs = 10000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await predicateFn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Hết thời gian chờ điều kiện kiểm thử (${timeoutMs}ms)`);
}

async function fetchMailpitMessagesByRecipient(email) {
  const res = await fetch(`http://127.0.0.1:8025/api/v1/messages?limit=50`);
  assert.equal(res.status, 200);
  const data = await res.json();
  const matched = (data.messages || []).filter((m) =>
    (m.To || []).some((t) => String(t.Address || '').toLowerCase() === email.toLowerCase())
  );
  for (const m of matched) {
    if (!createdIds.mailpitIds.includes(m.ID)) {
      createdIds.mailpitIds.push(m.ID);
    }
  }
  return matched;
}

async function stopChildProcess(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    child.once('exit', resolve);
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
      resolve();
    }, 4000);
  });
}

describe('Giai đoạn 5 – Notification Workers Integration Tests (MySQL + RabbitMQ + Mailpit)', () => {
  before(async () => {
    helperRabbit = new RabbitMQConsumerClient({ prefetch: 5 });
    const ch = await helperRabbit.ensureConnected();
    await ch.purgeQueue(env.rabbitmqQueue);
    await ch.purgeQueue(env.rabbitmqDlq);

    const adminRes = await query(
      `INSERT INTO admins (name, email, password_hash, status) VALUES (?, ?, ?, 'ACTIVE')`,
      ['Worker Test Admin', `wrk.admin.${TEST_TAG}@example.test`, 'test_hash_only']
    );
    adminId = adminRes.insertId;
    createdIds.adminIds.push(adminId);

    for (let i = 1; i <= 4; i += 1) {
      const rec = await query(
        `INSERT INTO recipients (name, email, is_active, consent_at) VALUES (?, ?, 1, NOW())`,
        [`Worker Recip ${i}`, `wrk.recip.${i}.${TEST_TAG}@example.test`]
      );
      activeRecipientIds.push(rec.insertId);
      createdIds.recipientIds.push(rec.insertId);
    }

    const unsub = await query(
      `INSERT INTO recipients (name, email, is_active, consent_at, unsubscribed_at)
       VALUES (?, ?, 0, NOW(), NOW())`,
      ['Worker Unsub', `wrk.unsub.${TEST_TAG}@example.test`]
    );
    unsubscribedRecipientId = unsub.insertId;
    createdIds.recipientIds.push(unsubscribedRecipientId);
  });

  after(async () => {
    try {
      if (createdIds.mailpitIds.length > 0) {
        await fetch('http://127.0.0.1:8025/api/v1/messages', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ IDs: createdIds.mailpitIds })
        }).catch(() => {});
      }

      if (helperRabbit) {
        const ch = await helperRabbit.ensureConnected().catch(() => null);
        if (ch) {
          await ch.purgeQueue(env.rabbitmqQueue).catch(() => {});
          await ch.purgeQueue(env.rabbitmqDlq).catch(() => {});
        }
        await helperRabbit.close();
      }

      if (createdIds.campaignIds.length > 0) {
        const cPlaceholders = createdIds.campaignIds.map(() => '?').join(', ');
        const deliveries = await query(
          `SELECT id FROM deliveries WHERE campaign_id IN (${cPlaceholders})`,
          createdIds.campaignIds
        );
        const deliveryIds = deliveries.map((d) => d.id);
        if (deliveryIds.length > 0) {
          const dPlaceholders = deliveryIds.map(() => '?').join(', ');
          await query(
            `DELETE FROM outbox_events WHERE delivery_id IN (${dPlaceholders})`,
            deliveryIds
          );
          await query(
            `DELETE FROM delivery_attempts WHERE delivery_id IN (${dPlaceholders})`,
            deliveryIds
          );
          await query(`DELETE FROM deliveries WHERE id IN (${dPlaceholders})`, deliveryIds);
        }
        await query(
          `DELETE FROM campaigns WHERE id IN (${cPlaceholders})`,
          createdIds.campaignIds
        );
      }

      if (createdIds.recipientIds.length > 0) {
        const rPlaceholders = createdIds.recipientIds.map(() => '?').join(', ');
        await query(
          `DELETE FROM recipients WHERE id IN (${rPlaceholders})`,
          createdIds.recipientIds
        );
      }

      if (createdIds.adminIds.length > 0) {
        const aPlaceholders = createdIds.adminIds.map(() => '?').join(', ');
        await query(`DELETE FROM admins WHERE id IN (${aPlaceholders})`, createdIds.adminIds);
      }
    } finally {
      await closeDatabasePool();
    }
  });

  test('1, 4, 5, 6, 12. Một Worker gửi thành công vào Mailpit, lưu SENT + delivery_attempts + COMPLETED & Graceful Shutdown', async () => {
    const campRes = await query(
      `INSERT INTO campaigns (name, subject, content, status, created_by, started_at)
       VALUES (?, ?, ?, 'QUEUED', ?, NOW())`,
      [
        `Single Worker Camp ${TEST_TAG}`,
        `Subject Single ${TEST_TAG}`,
        `Hello from Worker ${TEST_TAG}`,
        adminId
      ]
    );
    const campaignId = campRes.insertId;
    createdIds.campaignIds.push(campaignId);

    const recipEmail = `wrk.recip.1.${TEST_TAG}@example.test`;
    const delRes = await query(
      `INSERT INTO deliveries (campaign_id, recipient_id, recipient_name, recipient_email, status)
       VALUES (?, ?, 'Worker Recip 1', ?, 'PENDING')`,
      [campaignId, activeRecipientIds[0], recipEmail]
    );
    const deliveryId = delRes.insertId;

    const ch = await helperRabbit.ensureConnected();
    await publishDirectToQueue(ch, deliveryId, campaignId, `delivery:${deliveryId}:initial`);

    const worker = spawn(process.execPath, [WORKER_ENTRY], {
      env: { ...process.env, WORKER_ID: `w1-${TEST_TAG}` },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let logs = '';
    worker.stdout.on('data', (d) => {
      logs += d.toString();
    });

    try {
      await waitUntil(async () => {
        const rows = await query(`SELECT status, attempt_count, sent_at FROM deliveries WHERE id = ?`, [
          deliveryId
        ]);
        return rows[0]?.status === 'SENT' ? rows[0] : null;
      });

      const campRows = await query(
        `SELECT status, finished_at FROM campaigns WHERE id = ?`,
        [campaignId]
      );
      assert.equal(campRows[0].status, 'COMPLETED');
      assert.ok(campRows[0].finished_at);

      const attemptRows = await query(
        `SELECT attempt_number, status, provider_message_id, started_at, finished_at
         FROM delivery_attempts WHERE delivery_id = ?`,
        [deliveryId]
      );
      assert.equal(attemptRows.length, 1);
      assert.equal(attemptRows[0].attempt_number, 1);
      assert.equal(attemptRows[0].status, 'SENT');
      assert.ok(attemptRows[0].provider_message_id);

      // Kiểm tra email thực tế trong Mailpit
      const mailpitMsgs = await waitUntil(async () => {
        const found = await fetchMailpitMessagesByRecipient(recipEmail);
        return found.length >= 1 ? found : null;
      });
      assert.equal(mailpitMsgs.length, 1);
      assert.equal(mailpitMsgs[0].Subject, `Subject Single ${TEST_TAG}`);
    } finally {
      await stopChildProcess(worker);
    }

    assert.match(logs, /Bắt đầu lắng nghe message từ RabbitMQ/);

    // Kiểm tra Graceful Shutdown đợi tác vụ in-flight hoàn tất trước khi đóng kết nối
    const gsCampRes = await query(
      `INSERT INTO campaigns (name, subject, content, status, created_by, started_at)
       VALUES (?, ?, ?, 'QUEUED', ?, NOW())`,
      [`GS Camp ${TEST_TAG}`, `Subject GS ${TEST_TAG}`, 'Graceful shutdown body', adminId]
    );
    const gsCampId = gsCampRes.insertId;
    createdIds.campaignIds.push(gsCampId);

    const gsDelRes = await query(
      `INSERT INTO deliveries (campaign_id, recipient_id, recipient_name, recipient_email, status)
       VALUES (?, ?, 'Worker Recip 1', ?, 'PENDING')`,
      [gsCampId, activeRecipientIds[0], recipEmail]
    );
    const gsDelId = gsDelRes.insertId;

    let smtpStarted = false;
    const realMailer = new SmtpMailer();
    const slowMailer = {
      host: realMailer.host,
      port: realMailer.port,
      verify: () => realMailer.verify(),
      close: () => realMailer.close(),
      sendNotification: async (args) => {
        smtpStarted = true;
        await new Promise((r) => setTimeout(r, 250));
        return realMailer.sendNotification(args);
      }
    };

    const gsRunner = new WorkerRunner({
      workerId: `w-gs-${TEST_TAG}`,
      mailer: slowMailer,
      rabbitClient: new RabbitMQConsumerClient({ prefetch: 1 })
    });
    await gsRunner.start();

    await publishDirectToQueue(ch, gsDelId, gsCampId, `delivery:${gsDelId}:gs`);
    await waitUntil(() => smtpStarted);

    // Kích hoạt Graceful Shutdown ngay khi đang gửi SMTP in-flight
    await gsRunner.stop('SIGTERM');

    // Sau khi stop() hoàn tất, delivery vẫn phải được lưu SENT an toàn
    const gsRows = await query(`SELECT status FROM deliveries WHERE id = ?`, [gsDelId]);
    assert.equal(gsRows[0].status, 'SENT');
    await fetchMailpitMessagesByRecipient(recipEmail);
  });

  test('2 & 3. Nhiều Worker (2 tiến trình song song) xử lý Queue & chống gửi trùng cùng Delivery', async () => {
    const campRes = await query(
      `INSERT INTO campaigns (name, subject, content, status, created_by, started_at)
       VALUES (?, ?, ?, 'QUEUED', ?, NOW())`,
      [`Multi Worker Camp ${TEST_TAG}`, `Subject Multi ${TEST_TAG}`, 'Multi worker body', adminId]
    );
    const campaignId = campRes.insertId;
    createdIds.campaignIds.push(campaignId);

    const delIds = [];
    for (let i = 1; i <= 3; i += 1) {
      const email = `wrk.recip.${i + 1}.${TEST_TAG}@example.test`;
      const d = await query(
        `INSERT INTO deliveries (campaign_id, recipient_id, recipient_name, recipient_email, status)
         VALUES (?, ?, ?, ?, 'PENDING')`,
        [campaignId, activeRecipientIds[i], `Worker Recip ${i + 1}`, email]
      );
      delIds.push({ id: d.insertId, email });
    }

    const ch = await helperRabbit.ensureConnected();
    for (const d of delIds) {
      await publishDirectToQueue(ch, d.id, campaignId, `delivery:${d.id}:initial`);
    }
    // Cố tình đẩy thêm 1 message trùng cho delivery đầu tiên để test chống xử lý trùng
    await publishDirectToQueue(ch, delIds[0].id, campaignId, `delivery:${delIds[0].id}:dup`);

    const worker1 = spawn(process.execPath, [WORKER_ENTRY], {
      env: { ...process.env, WORKER_ID: `w-multi-1-${TEST_TAG}`, WORKER_PREFETCH: '2' },
      stdio: 'ignore'
    });
    const worker2 = spawn(process.execPath, [WORKER_ENTRY], {
      env: { ...process.env, WORKER_ID: `w-multi-2-${TEST_TAG}`, WORKER_PREFETCH: '2' },
      stdio: 'ignore'
    });

    try {
      await waitUntil(async () => {
        const rows = await query(`SELECT status FROM campaigns WHERE id = ?`, [campaignId]);
        return rows[0]?.status === 'COMPLETED';
      });

      // Chờ queue trống hẳn (message trùng cũng đã được xử lý idempotent và ACK)
      await waitUntil(async () => {
        const qInfo = await ch.checkQueue(env.rabbitmqQueue);
        return qInfo.messageCount === 0;
      });

      // Xác minh mỗi delivery chỉ có đúng 1 attempt SENT và Mailpit chỉ nhận đúng 1 email cho delivery trùng
      const attempts = await query(
        `SELECT delivery_id, COUNT(*) AS cnt FROM delivery_attempts WHERE delivery_id IN (?, ?, ?) GROUP BY delivery_id`,
        [delIds[0].id, delIds[1].id, delIds[2].id]
      );
      assert.equal(attempts.length, 3);
      for (const a of attempts) {
        assert.equal(Number(a.cnt), 1);
      }

      const dupCheckMsgs = await fetchMailpitMessagesByRecipient(delIds[0].email);
      assert.equal(dupCheckMsgs.length, 1);
      await fetchMailpitMessagesByRecipient(delIds[1].email);
      await fetchMailpitMessagesByRecipient(delIds[2].email);
    } finally {
      await Promise.all([stopChildProcess(worker1), stopChildProcess(worker2)]);
    }
  });

  test('7 & 8. Auto Retry phối hợp Outbox Publisher (max_retries=3) & Hết lượt Retry -> FAILED + DLQ', async () => {
    const campRes = await query(
      `INSERT INTO campaigns (name, subject, content, status, created_by, started_at)
       VALUES (?, ?, ?, 'QUEUED', ?, NOW())`,
      [`Retry Camp ${TEST_TAG}`, `Subject Retry ${TEST_TAG}`, 'Retry content', adminId]
    );
    const campaignId = campRes.insertId;
    createdIds.campaignIds.push(campaignId);

    const delRes = await query(
      `INSERT INTO deliveries (campaign_id, recipient_id, recipient_name, recipient_email, status, retry_count, max_retries)
       VALUES (?, ?, 'Retry User', ?, 'PENDING', 0, 3)`,
      [campaignId, activeRecipientIds[0], `wrk.recip.1.${TEST_TAG}@example.test`]
    );
    const deliveryId = delRes.insertId;

    // Giả lập SMTP lỗi tạm thời liên tục (ECONNREFUSED) và threshold cao để test đủ 3 lần Auto Retry -> lần 4 FAILED
    const failingMailer = {
      sendNotification: async () => {
        const err = new Error('SMTP temporary ECONNREFUSED');
        err.code = 'ECONNREFUSED';
        throw err;
      }
    };

    const processor = new DeliveryProcessor({
      workerId: `retry-test-${TEST_TAG}`,
      mailer: failingMailer,
      rabbitClient: helperRabbit,
      baseBackoffSeconds: 0,
      maxBackoffSeconds: 0,
      smtpFailureThreshold: 99
    });

    const ch = await helperRabbit.ensureConnected();

    // Lần 1 (retry_count 0->1), Lần 2 (1->2), Lần 3 (2->3), Lần 4 (hết lượt -> FAILED + DLQ)
    for (let step = 1; step <= 4; step += 1) {
      await publishDirectToQueue(ch, deliveryId, campaignId, `delivery:${deliveryId}:step:${step}`);
      const msg = await waitUntil(async () => ch.get(env.rabbitmqQueue, { noAck: false }));
      await processor.processMessage(msg);
    }

    const delRows = await query(
      `SELECT status, attempt_count, retry_count, max_retries, error_message FROM deliveries WHERE id = ?`,
      [deliveryId]
    );
    assert.equal(delRows[0].status, 'FAILED');
    assert.equal(delRows[0].attempt_count, 4); // 1 lần đầu + 3 lần retry
    assert.equal(delRows[0].retry_count, 3);
    assert.equal(delRows[0].max_retries, 3);

    // 4 bản ghi lịch sử attempt cũ được giữ nguyên
    const attemptRows = await query(
      `SELECT attempt_number, status FROM delivery_attempts WHERE delivery_id = ? ORDER BY attempt_number ASC`,
      [deliveryId]
    );
    assert.deepEqual(
      attemptRows.map((r) => [r.attempt_number, r.status]),
      [
        [1, 'FAILED'],
        [2, 'FAILED'],
        [3, 'FAILED'],
        [4, 'FAILED']
      ]
    );

    // 3 Outbox Events auto-retry đã được sinh ra
    const outboxRows = await query(
      `SELECT event_key, status FROM outbox_events WHERE delivery_id = ? ORDER BY id ASC`,
      [deliveryId]
    );
    assert.equal(outboxRows.length, 3);

    // Campaign chuyển COMPLETED_WITH_ERRORS
    const campRows = await query(`SELECT status, finished_at FROM campaigns WHERE id = ?`, [
      campaignId
    ]);
    assert.equal(campRows[0].status, 'COMPLETED_WITH_ERRORS');
    assert.ok(campRows[0].finished_at);

    // DLQ nhận đúng 1 message sau khi hết lượt retry
    const dlqMsg = await waitUntil(async () => ch.get(env.rabbitmqDlq, { noAck: false }));
    const dlqPayload = JSON.parse(dlqMsg.content.toString('utf8'));
    assert.equal(dlqPayload.delivery_id, deliveryId);
    ch.ack(dlqMsg);
  });

  test('9. Phối hợp Outbox Publisher GĐ4 khi Worker Auto Retry & Stale Lock Recovery khi Worker crash', async () => {
    const campRes = await query(
      `INSERT INTO campaigns (name, subject, content, status, created_by, started_at)
       VALUES (?, ?, ?, 'QUEUED', ?, NOW())`,
      [`Crash Camp ${TEST_TAG}`, `Subject Crash ${TEST_TAG}`, 'Crash recovery body', adminId]
    );
    const campaignId = campRes.insertId;
    createdIds.campaignIds.push(campaignId);

    const email = `wrk.recip.1.${TEST_TAG}@example.test`;
    const delRes = await query(
      `INSERT INTO deliveries (campaign_id, recipient_id, recipient_name, recipient_email, status)
       VALUES (?, ?, 'Crash User', ?, 'PENDING')`,
      [campaignId, activeRecipientIds[0], email]
    );
    const deliveryId = delRes.insertId;

    // Giả lập Worker claim rồi crash (locked_at quá hạn 180 giây)
    await claimDeliveryForProcessing({
      deliveryId,
      campaignId,
      claimToken: `crashed-worker:${TEST_TAG}`
    });
    await query(
      `UPDATE deliveries SET locked_at = DATE_SUB(NOW(), INTERVAL 180 SECOND) WHERE id = ?`,
      [deliveryId]
    );

    const recovery = await recoverStaleProcessingDeliveries({
      lockTimeoutSeconds: 120,
      baseBackoffSeconds: 0,
      maxBackoffSeconds: 0
    });
    assert.equal(recovery.recoveredCount, 1);

    // Chạy Outbox Publisher GĐ4 + Worker GĐ5 song song để kiểm chứng phối hợp hoàn chỉnh
    const publisherProc = spawn(process.execPath, [PUBLISHER_ENTRY], {
      env: { ...process.env, OUTBOX_POLL_INTERVAL_MS: '300' },
      stdio: 'ignore'
    });
    const workerProc = spawn(process.execPath, [WORKER_ENTRY], {
      env: { ...process.env, WORKER_ID: `w-rec-${TEST_TAG}` },
      stdio: 'ignore'
    });

    try {
      await waitUntil(async () => {
        const rows = await query(`SELECT status, retry_count FROM deliveries WHERE id = ?`, [
          deliveryId
        ]);
        return rows[0]?.status === 'SENT' ? rows[0] : null;
      });
      await fetchMailpitMessagesByRecipient(email);
    } finally {
      await Promise.all([stopChildProcess(publisherProc), stopChildProcess(workerProc)]);
    }
  });

  test('10 & 11. RabbitMQ reconnect, DLQ (sai schema / không tìm thấy) & không ghi đè CANCELLED / người hủy đăng ký', async () => {
    // 11a. Campaign CANCELLED và người nhận đã hủy đăng ký
    const cancelCamp = await query(
      `INSERT INTO campaigns (name, subject, content, status, created_by)
       VALUES (?, 'S', 'C', 'CANCELLED', ?)`,
      [`Cancelled Camp ${TEST_TAG}`, adminId]
    );
    const cancelCampId = cancelCamp.insertId;
    createdIds.campaignIds.push(cancelCampId);

    const cancelDel = await query(
      `INSERT INTO deliveries (campaign_id, recipient_id, recipient_name, recipient_email, status)
       VALUES (?, ?, 'R1', ?, 'PENDING')`,
      [cancelCampId, activeRecipientIds[0], `wrk.recip.1.${TEST_TAG}@example.test`]
    );

    const activeCamp = await query(
      `INSERT INTO campaigns (name, subject, content, status, created_by)
       VALUES (?, 'S', 'C', 'QUEUED', ?)`,
      [`Unsub Check Camp ${TEST_TAG}`, adminId]
    );
    const activeCampId = activeCamp.insertId;
    createdIds.campaignIds.push(activeCampId);

    const unsubDel = await query(
      `INSERT INTO deliveries (campaign_id, recipient_id, recipient_name, recipient_email, status)
       VALUES (?, ?, 'Worker Unsub', ?, 'PENDING')`,
      [activeCampId, unsubscribedRecipientId, `wrk.unsub.${TEST_TAG}@example.test`]
    );

    let reconnected = false;
    const testRabbit = new RabbitMQConsumerClient({
      prefetch: 5,
      reconnectBaseMs: 200,
      onReconnect: () => {
        reconnected = true;
      }
    });
    const mailer = new SmtpMailer();
    const runner = new WorkerRunner({
      workerId: `w-reconn-${TEST_TAG}`,
      rabbitClient: testRabbit,
      mailer
    });

    await runner.start();

    try {
      // 10. Đóng kết nối RabbitMQ đột ngột để kiểm tra auto reconnect
      await testRabbit.connection.close();
      await waitUntil(async () => reconnected && Boolean(testRabbit.consumerTag));

      const ch = await helperRabbit.ensureConnected();

      // Đẩy message sai schema + message không tồn tại delivery -> phải vào DLQ
      ch.publish(
        env.rabbitmqExchange,
        env.rabbitmqRoutingKey,
        Buffer.from('{invalid-json'),
        { persistent: true, messageId: `bad-json-${TEST_TAG}` }
      );
      await publishDirectToQueue(ch, 999999999, activeCampId, `not-found-${TEST_TAG}`);

      // Đẩy delivery thuộc campaign CANCELLED và delivery của người hủy đăng ký -> FAILED + ACK (không vào DLQ, giữ nguyên CANCELLED)
      await publishDirectToQueue(ch, cancelDel.insertId, cancelCampId, `cancel-${TEST_TAG}`);
      await publishDirectToQueue(ch, unsubDel.insertId, activeCampId, `unsub-${TEST_TAG}`);

      await waitUntil(async () => {
        const d1 = await query(`SELECT status, error_message FROM deliveries WHERE id = ?`, [
          cancelDel.insertId
        ]);
        const d2 = await query(`SELECT status, error_message FROM deliveries WHERE id = ?`, [
          unsubDel.insertId
        ]);
        return d1[0]?.status === 'FAILED' && d2[0]?.status === 'FAILED' ? [d1[0], d2[0]] : null;
      });

      const cancelCampAfter = await query(`SELECT status FROM campaigns WHERE id = ?`, [
        cancelCampId
      ]);
      assert.equal(cancelCampAfter[0].status, 'CANCELLED');

      const cancelDelRow = await query(`SELECT error_message FROM deliveries WHERE id = ?`, [
        cancelDel.insertId
      ]);
      assert.equal(cancelDelRow[0].error_message, 'CAMPAIGN_CANCELLED');

      // Kiểm tra đúng 2 message lỗi (bad JSON + not found) đã vào DLQ
      const dlqItems = [];
      await waitUntil(async () => {
        const m = await ch.get(env.rabbitmqDlq, { noAck: false });
        if (m) {
          dlqItems.push(m);
          ch.ack(m);
        }
        return dlqItems.length >= 2;
      });
      assert.equal(dlqItems.length, 2);
    } finally {
      await runner.stop('TEST_DONE');
    }
  });
});
