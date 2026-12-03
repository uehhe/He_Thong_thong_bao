import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';

import { env, validatePublisherEnv } from '../src/config/env.js';
import { closeDatabasePool, query } from '../src/config/database.js';
import { RabbitMQPublisherClient } from '../src/config/rabbitmq.js';
import {
  claimPendingOutboxEvents,
  markOutboxPublished,
  markOutboxRetryOrFailed
} from '../src/repositories/outbox.repository.js';
import {
  processOutboxBatch,
  runStaleLockRecovery
} from '../src/publisher/outboxPublisher.service.js';
import { createCampaignWithDeliveries, startCampaign } from '../src/services/campaign.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

validatePublisherEnv();

const TEST_TAG = `pub${Date.now()}`;
const createdIds = {
  adminIds: [],
  recipientIds: [],
  campaignIds: []
};

let rabbitClient = null;
let adminId = null;
let recipientIds = [];

async function consumeAllFromQueue(channel, queueName, expectedCount) {
  const messages = [];
  const deadline = Date.now() + 5000;

  while (messages.length < expectedCount && Date.now() < deadline) {
    const msg = await channel.get(queueName, { noAck: false });
    if (msg) {
      messages.push(msg);
      channel.ack(msg);
    } else {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  return messages;
}

describe('Giai đoạn 4 – RabbitMQ Outbox Publisher Integration Tests', () => {
  before(async () => {
    rabbitClient = new RabbitMQPublisherClient();
    const channel = await rabbitClient.ensureReady();
    // Bảo đảm queue sạch trước khi bắt đầu suite test
    await channel.purgeQueue(env.rabbitmqQueue);
    await channel.purgeQueue(env.rabbitmqDlq);

    const passwordHash = await bcrypt.hash('PublisherTest_2026!', 10);
    const adminRes = await query(
      `INSERT INTO admins (name, email, password_hash, status) VALUES (?, ?, ?, 'ACTIVE')`,
      ['Publisher Test Admin', `pub.admin.${TEST_TAG}@example.test`, passwordHash]
    );
    adminId = adminRes.insertId;
    createdIds.adminIds.push(adminId);

    for (let i = 1; i <= 2; i += 1) {
      const recRes = await query(
        `INSERT INTO recipients (name, email, is_active, consent_at) VALUES (?, ?, 1, NOW())`,
        [`Pub Recip ${i}`, `pub.recip.${i}.${TEST_TAG}@example.test`]
      );
      recipientIds.push(recRes.insertId);
      createdIds.recipientIds.push(recRes.insertId);
    }
  });

  after(async () => {
    try {
      if (rabbitClient) {
        const ch = await rabbitClient.ensureReady().catch(() => null);
        if (ch) {
          await ch.purgeQueue(env.rabbitmqQueue).catch(() => {});
          await ch.purgeQueue(env.rabbitmqDlq).catch(() => {});
        }
        await rabbitClient.close();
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

  test('1. Publish Outbox Event sang RabbitMQ 4 với Confirm, Persistent và Payload tối giản', async () => {
    const campaign = await createCampaignWithDeliveries(
      {
        name: `Pub Campaign 1 ${TEST_TAG}`,
        subject: 'Subj',
        content: 'Secret body not in outbox',
        recipient_ids: recipientIds
      },
      adminId
    );
    createdIds.campaignIds.push(campaign.id);

    const started = await startCampaign(campaign.id);
    assert.equal(started.outbox_events_created, 2);

    const batchResult = await processOutboxBatch({
      rabbitClient,
      instanceId: `test-pub-${TEST_TAG}`,
      batchSize: 10
    });

    assert.equal(batchResult.claimedCount, 2);
    assert.equal(batchResult.publishedCount, 2);
    assert.equal(batchResult.retriedOrFailedCount, 0);

    // Kiểm tra outbox_events đã PUBLISHED và không còn lock
    const outboxRows = await query(
      `SELECT oe.id, oe.delivery_id, oe.event_key, oe.status, oe.published_at, oe.locked_by, oe.locked_at
       FROM outbox_events oe
       INNER JOIN deliveries d ON d.id = oe.delivery_id
       WHERE d.campaign_id = ?
       ORDER BY oe.id ASC`,
      [campaign.id]
    );
    assert.equal(outboxRows.length, 2);
    for (const row of outboxRows) {
      assert.equal(row.status, 'PUBLISHED');
      assert.ok(row.published_at);
      assert.equal(row.locked_by, null);
      assert.equal(row.locked_at, null);
    }

    // Kiểm tra deliveries vẫn là PENDING (Publisher không tự đánh dấu SENT)
    const deliveryRows = await query(
      `SELECT status FROM deliveries WHERE campaign_id = ?`,
      [campaign.id]
    );
    for (const d of deliveryRows) {
      assert.equal(d.status, 'PENDING');
    }

    // Đọc trực tiếp message trên RabbitMQ queue để xác minh properties và payload tối giản
    const ch = await rabbitClient.ensureReady();
    const msgs = await consumeAllFromQueue(ch, env.rabbitmqQueue, 2);
    assert.equal(msgs.length, 2);

    for (let i = 0; i < msgs.length; i += 1) {
      const msg = msgs[i];
      assert.equal(msg.properties.deliveryMode, 2); // persistent = true
      assert.equal(msg.properties.contentType, 'application/json');
      assert.equal(msg.properties.messageId, outboxRows[i].event_key);

      const body = JSON.parse(msg.content.toString('utf8'));
      assert.deepEqual(body, {
        schema_version: 1,
        delivery_id: outboxRows[i].delivery_id,
        campaign_id: campaign.id
      });
      assert.equal(body.recipient_email, undefined);
      assert.equal(body.subject, undefined);
      assert.equal(body.content, undefined);
    }
  });

  test('2. Hai Publisher claim đồng thời dùng SKIP LOCKED và kiểm tra Fencing Token', async () => {
    const campaign = await createCampaignWithDeliveries(
      {
        name: `Pub Campaign Concurrent ${TEST_TAG}`,
        subject: 'Subj',
        content: 'Content',
        recipient_ids: recipientIds
      },
      adminId
    );
    createdIds.campaignIds.push(campaign.id);
    await startCampaign(campaign.id);

    const tokenA = `pubA:${TEST_TAG}`;
    const tokenB = `pubB:${TEST_TAG}`;

    const [claimA, claimB] = await Promise.all([
      claimPendingOutboxEvents({ limit: 1, claimToken: tokenA }),
      claimPendingOutboxEvents({ limit: 1, claimToken: tokenB })
    ]);

    assert.equal(claimA.length, 1);
    assert.equal(claimB.length, 1);
    assert.notEqual(claimA[0].id, claimB[0].id);

    // Sai fencing token không được phép cập nhật PUBLISHED
    const wrongUpdate = await markOutboxPublished({
      id: claimA[0].id,
      claimToken: 'stale-wrong-token'
    });
    assert.equal(wrongUpdate, 0);

    // Đúng fencing token cập nhật thành công
    const okUpdateA = await markOutboxPublished({ id: claimA[0].id, claimToken: tokenA });
    const okUpdateB = await markOutboxPublished({ id: claimB[0].id, claimToken: tokenB });
    assert.equal(okUpdateA, 1);
    assert.equal(okUpdateB, 1);
  });

  test('3. Theo dõi mandatory=true (unroutable) và Retry/Backoff tới FAILED không đụng DLQ', async () => {
    const campaign = await createCampaignWithDeliveries(
      {
        name: `Pub Campaign Unroutable ${TEST_TAG}`,
        subject: 'Subj',
        content: 'Content',
        recipient_ids: [recipientIds[0]]
      },
      adminId
    );
    createdIds.campaignIds.push(campaign.id);
    await startCampaign(campaign.id);

    const [event] = await claimPendingOutboxEvents({
      limit: 1,
      claimToken: `unroutable:${TEST_TAG}`
    });

    // Thử publish với routing key không có queue bind -> mandatory=true phải ném lỗi basic.return
    await assert.rejects(
      () =>
        rabbitClient.publishWithConfirm({
          exchange: env.rabbitmqExchange,
          routingKey: 'unroutable.nonexistent.key',
          payload: { schema_version: 1, delivery_id: event.delivery_id, campaign_id: campaign.id },
          messageId: event.event_key
        }),
      /Message unroutable/
    );

    // Lần 1 thất bại -> chuyển PENDING để retry với backoff, attempts = 1
    await markOutboxRetryOrFailed({
      id: event.id,
      claimToken: `unroutable:${TEST_TAG}`,
      maxAttempts: 2,
      delaySeconds: 0,
      errorMessage: 'Message unroutable'
    });

    let rows = await query(
      `SELECT status, attempts, last_error FROM outbox_events WHERE id = ?`,
      [event.id]
    );
    assert.equal(rows[0].status, 'PENDING');
    assert.equal(rows[0].attempts, 1);
    assert.match(rows[0].last_error, /unroutable/);

    // Claim lại lần 2 rồi thất bại chạm maxAttempts=2 -> chuyển FAILED, giữ nguyên bản ghi
    const [claimed2] = await claimPendingOutboxEvents({
      limit: 1,
      claimToken: `unroutable2:${TEST_TAG}`
    });
    assert.equal(claimed2.id, event.id);

    await markOutboxRetryOrFailed({
      id: event.id,
      claimToken: `unroutable2:${TEST_TAG}`,
      maxAttempts: 2,
      delaySeconds: 0,
      errorMessage: 'Exceeded max attempts'
    });

    rows = await query(
      `SELECT status, attempts, last_error FROM outbox_events WHERE id = ?`,
      [event.id]
    );
    assert.equal(rows[0].status, 'FAILED');
    assert.equal(rows[0].attempts, 2);

    // Lỗi publish của Outbox KHÔNG đẩy message nào vào DLQ
    const ch = await rabbitClient.ensureReady();
    const dlqStatus = await ch.checkQueue(env.rabbitmqDlq);
    assert.equal(dlqStatus.messageCount, 0);
  });

  test('4. Phục hồi bản ghi PROCESSING bị treo (stale lock recovery) và publish lại (At-least-once)', async () => {
    const campaign = await createCampaignWithDeliveries(
      {
        name: `Pub Campaign Stale ${TEST_TAG}`,
        subject: 'Subj',
        content: 'Content',
        recipient_ids: [recipientIds[0]]
      },
      adminId
    );
    createdIds.campaignIds.push(campaign.id);
    await startCampaign(campaign.id);

    const staleToken = `crashed-pub:${TEST_TAG}`;
    const [claimed] = await claimPendingOutboxEvents({
      limit: 1,
      claimToken: staleToken
    });

    // Giả lập crash: đặt locked_at lùi về quá khứ 120 giây
    await query(
      `UPDATE outbox_events SET locked_at = DATE_SUB(NOW(), INTERVAL 120 SECOND) WHERE id = ?`,
      [claimed.id]
    );

    const recovery = await runStaleLockRecovery({
      lockTimeoutSeconds: 60,
      maxAttempts: 5,
      baseBackoffSeconds: 0,
      maxBackoffSeconds: 0
    });
    assert.equal(recovery.recoveredCount, 1);

    const recoveredRow = await query(
      `SELECT status, attempts, locked_by, locked_at FROM outbox_events WHERE id = ?`,
      [claimed.id]
    );
    assert.equal(recoveredRow[0].status, 'PENDING');
    assert.equal(recoveredRow[0].attempts, 1);
    assert.equal(recoveredRow[0].locked_by, null);
    assert.equal(recoveredRow[0].locked_at, null);

    // Publisher chạy lại batch và gửi thành công sang RabbitMQ
    const result = await processOutboxBatch({
      rabbitClient,
      instanceId: `recovery-pub-${TEST_TAG}`,
      batchSize: 5
    });
    assert.equal(result.publishedCount, 1);

    const ch = await rabbitClient.ensureReady();
    const msgs = await consumeAllFromQueue(ch, env.rabbitmqQueue, 1);
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].properties.messageId, claimed.event_key);
  });

  test('5. Chạy Publisher thành tiến trình OS độc lập (src/publisher.js)', async () => {
    const campaign = await createCampaignWithDeliveries(
      {
        name: `Pub OS Process ${TEST_TAG}`,
        subject: 'Subj',
        content: 'Content',
        recipient_ids: [recipientIds[0]]
      },
      adminId
    );
    createdIds.campaignIds.push(campaign.id);
    await startCampaign(campaign.id);

    const publisherScript = path.resolve(__dirname, '../src/publisher.js');
    const child = spawn(process.execPath, [publisherScript], {
      env: {
        ...process.env,
        OUTBOX_POLL_INTERVAL_MS: '500',
        OUTBOX_RECOVERY_INTERVAL_MS: '5000'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdoutLog = '';
    child.stdout.on('data', (chunk) => {
      stdoutLog += chunk.toString();
    });

    try {
      // Đợi tiến trình độc lập xử lý xong Outbox event sang PUBLISHED
      const deadline = Date.now() + 8000;
      let isPublished = false;
      while (Date.now() < deadline) {
        const rows = await query(
          `SELECT oe.status
           FROM outbox_events oe
           INNER JOIN deliveries d ON d.id = oe.delivery_id
           WHERE d.campaign_id = ?`,
          [campaign.id]
        );
        if (rows[0]?.status === 'PUBLISHED') {
          isPublished = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 150));
      }

      assert.equal(isPublished, true);
      assert.match(stdoutLog, /Kết nối MySQL thành công/);
      assert.match(stdoutLog, /Kết nối RabbitMQ thành công/);

      const ch = await rabbitClient.ensureReady();
      const msgs = await consumeAllFromQueue(ch, env.rabbitmqQueue, 1);
      assert.equal(msgs.length, 1);
    } finally {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        child.once('exit', resolve);
        setTimeout(() => {
          if (!child.killed) child.kill('SIGKILL');
          resolve();
        }, 3000);
      });
    }
  });
});
