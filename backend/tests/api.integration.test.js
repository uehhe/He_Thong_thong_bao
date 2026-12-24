import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';

// Thiết lập môi trường test, đọc JWT_SECRET và cấu hình DB trực tiếp từ file .env gốc
process.env.NODE_ENV = 'test';

import { env, validateEnv } from '../src/config/env.js';
import { closeDatabasePool, getPool, query } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { createAdminAccount } from '../scripts/create-admin.js';

validateEnv();
const app = createApp();
const TEST_TAG = `t${Date.now()}`;
const TEST_PASS = 'TestPass_Only_2026!';

// Lưu ID dữ liệu test đã tạo để cleanup an toàn, tuyệt đối không chạm dữ liệu seed
const createdIds = {
  adminIds: [],
  recipientIds: [],
  campaignIds: [],
  deliveryIds: [],
  outboxIds: []
};

let activeAdmin = null;
let disabledAdmin = null;
let activeToken = '';

describe('Giai đoạn 3 – Backend Campaign API (MySQL 8.4.13 thực tế)', () => {
  before(async () => {
    const passwordHash = await bcrypt.hash(TEST_PASS, 10);

    const resActive = await query(
      `INSERT INTO admins (name, email, password_hash, status) VALUES (?, ?, ?, 'ACTIVE')`,
      ['Test Active Admin', `active.${TEST_TAG}@example.test`, passwordHash]
    );
    createdIds.adminIds.push(resActive.insertId);
    activeAdmin = { id: resActive.insertId, email: `active.${TEST_TAG}@example.test` };

    const resDisabled = await query(
      `INSERT INTO admins (name, email, password_hash, status) VALUES (?, ?, ?, 'DISABLED')`,
      ['Test Disabled Admin', `disabled.${TEST_TAG}@example.test`, passwordHash]
    );
    createdIds.adminIds.push(resDisabled.insertId);
    disabledAdmin = { id: resDisabled.insertId, email: `disabled.${TEST_TAG}@example.test` };
  });

  after(async () => {
    try {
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

  test('1. Health check GET /api/health trả về 200 OK', async () => {
    const res = await request(app).get('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.status, 'ok');
  });

  test('2. Kiểm tra kết nối Database GET /api/health/ready trả về MySQL 8.4.13', async () => {
    const res = await request(app).get('/api/health/ready');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.database.connected, true);
    assert.equal(res.body.data.database.name, 'notification_system');
  });

  test('3. Login thành công với Admin ACTIVE và không trả password_hash', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: activeAdmin.email,
      password: TEST_PASS
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.data.access_token);
    assert.equal(res.body.data.admin.email, activeAdmin.email);
    assert.equal(res.body.data.admin.password_hash, undefined);

    activeToken = res.body.data.access_token;

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.data.admin.email, activeAdmin.email);
    assert.equal(meRes.body.data.admin.password_hash, undefined);
  });

  test('4. Login sai mật khẩu hoặc email không tồn tại trả cùng mã 401 chung chung', async () => {
    const wrongPassRes = await request(app).post('/api/auth/login').send({
      email: activeAdmin.email,
      password: 'WrongPassword_123'
    });
    const missingEmailRes = await request(app).post('/api/auth/login').send({
      email: `nobody.${TEST_TAG}@example.test`,
      password: 'WrongPassword_123'
    });

    assert.equal(wrongPassRes.status, 401);
    assert.equal(missingEmailRes.status, 401);
    assert.equal(wrongPassRes.body.error.message, missingEmailRes.body.error.message);
  });

  test('5. Admin DISABLED không đăng nhập được', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: disabledAdmin.email,
      password: TEST_PASS
    });

    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'ADMIN_DISABLED');
  });

  test('6. JWT không hợp lệ hoặc hết hạn bị từ chối với 401', async () => {
    const noTokenRes = await request(app).get('/api/recipients');
    assert.equal(noTokenRes.status, 401);

    const invalidTokenRes = await request(app)
      .get('/api/recipients')
      .set('Authorization', 'Bearer invalid.jwt.token');
    assert.equal(invalidTokenRes.status, 401);

    const expiredToken = jwt.sign(
      { sub: String(activeAdmin.id), email: activeAdmin.email },
      env.jwtSecret,
      { expiresIn: -10 }
    );
    const expiredRes = await request(app)
      .get('/api/recipients')
      .set('Authorization', `Bearer ${expiredToken}`);
    assert.equal(expiredRes.status, 401);
    assert.equal(expiredRes.body.error.code, 'TOKEN_EXPIRED');
  });

  test('7 & 8. Tạo người nhận, bắt lỗi email trùng, cập nhật và import CSV', async () => {
    const createRes = await request(app)
      .post('/api/recipients')
      .set('Authorization', `Bearer ${activeToken}`)
      .send({
        name: 'Người nhận Test 1',
        email: `Recip1.${TEST_TAG}@example.test`,
        has_consent: true
      });

    assert.equal(createRes.status, 201);
    const recip1 = createRes.body.data;
    createdIds.recipientIds.push(recip1.id);
    assert.equal(recip1.email, `recip1.${TEST_TAG}@example.test`);
    assert.equal(recip1.is_active, true);
    assert.ok(recip1.consent_at);

    // Email trùng (khác chữ hoa/thường) phải trả về 409 Conflict
    const dupRes = await request(app)
      .post('/api/recipients')
      .set('Authorization', `Bearer ${activeToken}`)
      .send({
        name: 'Người nhận Trùng',
        email: `RECIP1.${TEST_TAG}@example.test`,
        has_consent: true
      });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.error.code, 'DUPLICATE_EMAIL');

    // Tạo thêm người nhận chưa có consent (không tự suy đoán consent_at)
    const noConsentRes = await request(app)
      .post('/api/recipients')
      .set('Authorization', `Bearer ${activeToken}`)
      .send({
        name: 'Người nhận No Consent',
        email: `noconsent.${TEST_TAG}@example.test`
      });
    assert.equal(noConsentRes.status, 201);
    createdIds.recipientIds.push(noConsentRes.body.data.id);
    assert.equal(noConsentRes.body.data.consent_at, null);

    // Import CSV có 1 dòng hợp lệ, 1 dòng trùng DB, 1 dòng sai email
    const csvContent = [
      'name,email,has_consent',
      `CSV User 1,csv1.${TEST_TAG}@example.test,true`,
      `CSV Dup,${recip1.email},true`,
      'CSV Invalid,not-an-email,true'
    ].join('\n');

    const importRes = await request(app)
      .post('/api/recipients/import')
      .set('Authorization', `Bearer ${activeToken}`)
      .attach('file', Buffer.from(csvContent, 'utf8'), 'recipients.csv');

    assert.equal(importRes.status, 200);
    assert.equal(importRes.body.data.total_rows, 3);
    assert.equal(importRes.body.data.success_count, 1);
    assert.equal(importRes.body.data.failed_count, 2);
    for (const item of importRes.body.data.created) {
      createdIds.recipientIds.push(item.id);
    }

    // Cập nhật người nhận qua PUT /api/recipients/:id
    const updateRes = await request(app)
      .put(`/api/recipients/${recip1.id}`)
      .set('Authorization', `Bearer ${activeToken}`)
      .send({ name: 'Người nhận Test 1 Updated' });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.data.name, 'Người nhận Test 1 Updated');
  });

  test('9, 10, 11, 12. Tạo chiến dịch, sinh Delivery, chặn người hủy đăng ký & ID không tồn tại', async () => {
    // Tạo thêm 1 người nhận đã hủy đăng ký để kiểm thử
    const unsubInsert = await query(
      `INSERT INTO recipients (name, email, is_active, consent_at, unsubscribed_at)
       VALUES (?, ?, 0, NOW(), NOW())`,
      ['Unsub Test', `unsub.${TEST_TAG}@example.test`]
    );
    const unsubId = unsubInsert.insertId;
    createdIds.recipientIds.push(unsubId);

    const eligibleIds = createdIds.recipientIds.filter((_, idx) => idx === 0 || idx === 2);
    assert.equal(eligibleIds.length, 2);

    // 11. Thử tạo chiến dịch có người nhận đã hủy đăng ký -> bị từ chối & rollback
    const beforeCountRows = await query(`SELECT COUNT(*) AS total FROM campaigns`);
    const unsubCampaignRes = await request(app)
      .post('/api/campaigns')
      .set('Authorization', `Bearer ${activeToken}`)
      .send({
        name: `Unsub Campaign ${TEST_TAG}`,
        subject: 'Subject',
        content: 'Content',
        recipient_ids: [eligibleIds[0], unsubId]
      });
    assert.equal(unsubCampaignRes.status, 400);
    assert.equal(unsubCampaignRes.body.error.code, 'INELIGIBLE_RECIPIENTS');

    // 12. Thử tạo chiến dịch với recipient ID không tồn tại -> bị từ chối & rollback
    const missingIdRes = await request(app)
      .post('/api/campaigns')
      .set('Authorization', `Bearer ${activeToken}`)
      .send({
        name: `Missing Recipient Campaign ${TEST_TAG}`,
        subject: 'Subject',
        content: 'Content',
        recipient_ids: [eligibleIds[0], 999999999]
      });
    assert.equal(missingIdRes.status, 400);
    assert.equal(missingIdRes.body.error.code, 'RECIPIENTS_NOT_FOUND');

    const afterFailCountRows = await query(`SELECT COUNT(*) AS total FROM campaigns`);
    assert.equal(afterFailCountRows[0].total, beforeCountRows[0].total);

    // 9 & 10. Tạo chiến dịch hợp lệ (gửi kèm ID trùng để kiểm tra loại bỏ trùng)
    const createCampRes = await request(app)
      .post('/api/campaigns')
      .set('Authorization', `Bearer ${activeToken}`)
      .send({
        name: `Chiến dịch Test ${TEST_TAG}`,
        subject: 'Thông báo kiểm thử',
        content: 'Nội dung kiểm thử Giai đoạn 3',
        recipient_ids: [eligibleIds[0], eligibleIds[0], eligibleIds[1]]
      });

    assert.equal(createCampRes.status, 201);
    const campaign = createCampRes.body.data;
    createdIds.campaignIds.push(campaign.id);
    assert.equal(campaign.status, 'DRAFT');
    assert.equal(campaign.deduplicated_recipient_count, 2);
    assert.equal(campaign.created_deliveries_count, 2);

    // Kiểm tra deliveries trong DB và GET /api/campaigns/:id
    const detailRes = await request(app)
      .get(`/api/campaigns/${campaign.id}`)
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.stats.total_deliveries, 2);
    assert.equal(detailRes.body.data.stats.pending, 2);
    assert.equal(detailRes.body.data.stats.sent, 0);
  });

  test('13, 14, 15, 16. Start campaign đồng thời, kiểm tra Outbox Events và tra cứu Delivery', async () => {
    const campaignId = createdIds.campaignIds[0];

    // Gửi 2 yêu cầu start đồng thời để kiểm tra khóa FOR UPDATE
    const [startRes1, startRes2] = await Promise.all([
      request(app)
        .post(`/api/campaigns/${campaignId}/start`)
        .set('Authorization', `Bearer ${activeToken}`),
      request(app)
        .post(`/api/campaigns/${campaignId}/start`)
        .set('Authorization', `Bearer ${activeToken}`)
    ]);

    const statuses = [startRes1.status, startRes2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [202, 409]);

    const successStart = startRes1.status === 202 ? startRes1 : startRes2;
    assert.equal(successStart.body.data.campaign.status, 'QUEUED');
    assert.equal(successStart.body.data.outbox_events_created, 2);

    // 14. Start lần thứ hai tuần tự phải bị từ chối 409
    const secondStartRes = await request(app)
      .post(`/api/campaigns/${campaignId}/start`)
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(secondStartRes.status, 409);
    assert.equal(secondStartRes.body.error.code, 'CAMPAIGN_NOT_DRAFT');

    // 15. Kiểm tra Outbox Events trong MySQL
    const [outboxRows] = await getPool().query(
      `SELECT oe.id, oe.delivery_id, oe.event_type, oe.event_key, oe.payload, oe.status
       FROM outbox_events oe
       INNER JOIN deliveries d ON d.id = oe.delivery_id
       WHERE d.campaign_id = ?
       ORDER BY oe.id ASC`,
      [campaignId]
    );

    assert.equal(outboxRows.length, 2);
    for (const row of outboxRows) {
      assert.equal(row.event_type, 'NOTIFICATION_SEND');
      assert.equal(row.event_key, `delivery:${row.delivery_id}:initial`);
      assert.equal(row.status, 'PENDING');
      const payloadObj = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
      assert.deepEqual(payloadObj, {
        schema_version: 1,
        delivery_id: row.delivery_id,
        campaign_id: campaignId
      });
      assert.equal(payloadObj.recipient_email, undefined);
      assert.equal(payloadObj.recipient_name, undefined);
      assert.equal(payloadObj.subject, undefined);
      assert.equal(payloadObj.content, undefined);
    }

    // 16. Tra cứu danh sách Delivery
    const deliveriesRes = await request(app)
      .get(`/api/campaigns/${campaignId}/deliveries?status=PENDING&page=1&limit=10`)
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(deliveriesRes.status, 200);
    assert.equal(deliveriesRes.body.data.length, 2);
    assert.equal(deliveriesRes.body.data[0].attempt_count, 0);
    assert.equal(deliveriesRes.body.data[0].retry_count, 0);
  });

  test('17 & 18. Retry Delivery FAILED và không retry nhầm campaign khác', async () => {
    const campaignAId = createdIds.campaignIds[0];
    const eligibleId = createdIds.recipientIds[0];

    // Tạo Campaign B độc lập để kiểm thử cô lập theo campaign
    const campBRes = await request(app)
      .post('/api/campaigns')
      .set('Authorization', `Bearer ${activeToken}`)
      .send({
        name: `Chiến dịch B ${TEST_TAG}`,
        subject: 'Subject B',
        content: 'Content B',
        recipient_ids: [eligibleId]
      });
    assert.equal(campBRes.status, 201);
    const campaignBId = campBRes.body.data.id;
    createdIds.campaignIds.push(campaignBId);

    // Giả lập 1 delivery FAILED ở Campaign A (có attempt_count=3, retry_count=3, max_retries=3 và lịch sử attempt)
    // và 1 delivery FAILED ở Campaign B trong DB test
    const campADeliveries = await query(
      `SELECT id FROM deliveries WHERE campaign_id = ? ORDER BY id ASC`,
      [campaignAId]
    );
    const failedDeliveryAId = campADeliveries[0].id;
    await query(
      `UPDATE deliveries
       SET status = 'FAILED',
           attempt_count = 3,
           retry_count = 3,
           max_retries = 3,
           error_message = 'SMTP timeout test'
       WHERE id = ?`,
      [failedDeliveryAId]
    );
    await query(
      `INSERT INTO delivery_attempts (delivery_id, attempt_number, status, error_message, started_at, finished_at)
       VALUES (?, 1, 'FAILED', 'Initial attempt failed', NOW(), NOW())`,
      [failedDeliveryAId]
    );
    await query(
      `UPDATE campaigns SET status = 'COMPLETED_WITH_ERRORS' WHERE id = ?`,
      [campaignAId]
    );

    await query(
      `UPDATE deliveries SET status = 'FAILED', error_message = 'Camp B error' WHERE campaign_id = ?`,
      [campaignBId]
    );

    // Gửi 2 yêu cầu Retry FAILED đồng thời trên Campaign A để kiểm tra chống tạo trùng Outbox Event
    const [retryRes1, retryRes2] = await Promise.all([
      request(app)
        .post(`/api/campaigns/${campaignAId}/retry-failed`)
        .set('Authorization', `Bearer ${activeToken}`),
      request(app)
        .post(`/api/campaigns/${campaignAId}/retry-failed`)
        .set('Authorization', `Bearer ${activeToken}`)
    ]);

    assert.deepEqual([retryRes1.status, retryRes2.status].sort((a, b) => a - b), [200, 202]);
    const winnerRetry = retryRes1.status === 202 ? retryRes1 : retryRes2;
    const loserRetry = retryRes1.status === 200 ? retryRes1 : retryRes2;

    assert.equal(winnerRetry.body.data.campaign_id, campaignAId);
    assert.equal(winnerRetry.body.data.retried_count, 1);
    assert.equal(winnerRetry.body.data.outbox_events_created, 1);
    assert.equal(winnerRetry.body.data.campaign_status, 'QUEUED');

    assert.equal(loserRetry.body.data.retried_count, 0);
    assert.equal(loserRetry.body.data.outbox_events_created, 0);

    // Xác minh delivery A chuyển về PENDING, retry_count = 0, attempt_count & max_retries giữ nguyên, error_message = NULL
    const updatedA = await query(
      `SELECT status, attempt_count, retry_count, max_retries, error_message, available_at
       FROM deliveries WHERE id = ?`,
      [failedDeliveryAId]
    );
    assert.equal(updatedA[0].status, 'PENDING');
    assert.equal(updatedA[0].attempt_count, 3);
    assert.equal(updatedA[0].retry_count, 0);
    assert.equal(updatedA[0].max_retries, 3);
    assert.equal(updatedA[0].error_message, null);
    assert.ok(updatedA[0].available_at);

    // Xác minh lịch sử delivery_attempts cũ không bị xóa
    const oldAttempts = await query(
      `SELECT COUNT(*) AS cnt FROM delivery_attempts WHERE delivery_id = ?`,
      [failedDeliveryAId]
    );
    assert.equal(Number(oldAttempts[0].cnt), 1);

    // Xác minh chỉ tạo đúng 1 Outbox Event mới (tổng 2 events cho delivery này: 1 initial + 1 retry UUID)
    const allDeliveryEvents = await query(
      `SELECT event_key, payload, status FROM outbox_events WHERE delivery_id = ? ORDER BY id ASC`,
      [failedDeliveryAId]
    );
    assert.equal(allDeliveryEvents.length, 2);
    assert.equal(allDeliveryEvents[0].event_key, `delivery:${failedDeliveryAId}:initial`);
    assert.match(allDeliveryEvents[1].event_key, /^delivery:\d+:retry:[0-9a-f-]{36}$/i);
    assert.notEqual(allDeliveryEvents[1].event_key, allDeliveryEvents[0].event_key);
    assert.equal(allDeliveryEvents[1].status, 'PENDING');
    const retryPayload =
      typeof allDeliveryEvents[1].payload === 'string'
        ? JSON.parse(allDeliveryEvents[1].payload)
        : allDeliveryEvents[1].payload;
    assert.deepEqual(retryPayload, {
      schema_version: 1,
      delivery_id: failedDeliveryAId,
      campaign_id: campaignAId
    });

    // Xác minh Campaign B không bị retry nhầm
    const untouchedB = await query(
      `SELECT status, retry_count, error_message FROM deliveries WHERE campaign_id = ?`,
      [campaignBId]
    );
    assert.equal(untouchedB[0].status, 'FAILED');
    assert.equal(untouchedB[0].retry_count, 0);
    assert.equal(untouchedB[0].error_message, 'Camp B error');

    // Gọi lại retry-failed khi Campaign A không còn Job FAILED nào
    const retryEmptyRes = await request(app)
      .post(`/api/campaigns/${campaignAId}/retry-failed`)
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(retryEmptyRes.status, 200);
    assert.equal(retryEmptyRes.body.data.retried_count, 0);
    assert.equal(retryEmptyRes.body.data.outbox_events_created, 0);
  });

  test('19. Kiểm tra GET /api/campaigns, GET /api/recipients phân trang & createAdminAccount', async () => {
    const campListRes = await request(app)
      .get('/api/campaigns?page=1&limit=10')
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(campListRes.status, 200);
    assert.ok(campListRes.body.data.length >= 2);
    assert.ok(campListRes.body.pagination.total >= 2);

    const recipListRes = await request(app)
      .get('/api/recipients?status=unsubscribed&page=1&limit=10')
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(recipListRes.status, 200);
    assert.ok(recipListRes.body.data.length >= 2);

    // Kiểm tra logic createAdminAccount (không match mật khẩu & trùng email & tạo thành công)
    await assert.rejects(
      () =>
        createAdminAccount({
          name: 'Mismatch Admin',
          email: `mismatch.${TEST_TAG}@example.test`,
          password: 'Password123!',
          confirmPassword: 'Password456!'
        }),
      /Mật khẩu xác nhận không khớp/
    );

    const scriptAdmin = await createAdminAccount({
      name: 'Script Created Admin',
      email: `script.${TEST_TAG}@example.test`,
      password: TEST_PASS,
      confirmPassword: TEST_PASS
    });
    createdIds.adminIds.push(scriptAdmin.id);
    assert.equal(scriptAdmin.status, 'ACTIVE');
    assert.equal(scriptAdmin.password_hash, undefined);

    await assert.rejects(
      () =>
        createAdminAccount({
          name: 'Dup Script Admin',
          email: `script.${TEST_TAG}@example.test`,
          password: TEST_PASS,
          confirmPassword: TEST_PASS
        }),
      /đã tồn tại/
    );
  });
});
