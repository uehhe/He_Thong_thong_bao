import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import request from 'supertest';

process.env.NODE_ENV = 'test';

import '../src/config/env.js';
import { closeDatabasePool, query } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { applyRawInputChunk } from '../scripts/create-admin.js';
import { resetAdminPassword } from '../scripts/reset-admin-password.js';

const app = createApp();
const TEST_TAG = `rst${Date.now()}`;
const TEST_EMAIL = `reset.safe.${TEST_TAG}@example.test`;
const OLD_PASS = 'OldTempPass_2026!';
const NEW_PASS = 'NewTempPass_2026!';

let testAdminId = null;

describe('Kiểm thử askHidden và script reset-admin-password (dữ liệu test cô lập)', () => {
  before(async () => {
    const oldHash = await bcrypt.hash(OLD_PASS, 12);
    const res = await query(
      `INSERT INTO admins (name, email, password_hash, status) VALUES (?, ?, ?, 'ACTIVE')`,
      ['Reset Test Admin', TEST_EMAIL, oldHash]
    );
    testAdminId = res.insertId;
  });

  after(async () => {
    try {
      if (testAdminId) {
        await query(`DELETE FROM admins WHERE id = ?`, [testAdminId]);
      }
    } finally {
      await closeDatabasePool();
    }
  });

  test('1. applyRawInputChunk xử lý đúng Bracketed Paste, phím mũi tên, Backspace và CRLF', () => {
    const pasted = applyRawInputChunk('', '\u001b[200~MyPass123!\u001b[201~\r\n');
    assert.equal(pasted.value, 'MyPass123!');
    assert.equal(pasted.done, true);
    assert.equal(pasted.aborted, false);

    const withArrowsAndBs = applyRawInputChunk('Abc', '\u001b[D\bX\u001b[3~Y');
    assert.equal(withArrowsAndBs.value, 'AbXY');
    assert.equal(withArrowsAndBs.done, false);
  });

  test('2. resetAdminPassword từ chối mật khẩu ngắn, sai xác nhận hoặc sai cặp ID/email', async () => {
    await assert.rejects(
      () =>
        resetAdminPassword({
          id: testAdminId,
          email: TEST_EMAIL,
          newPassword: 'short',
          confirmPassword: 'short'
        }),
      /ít nhất 8 ký tự/
    );

    await assert.rejects(
      () =>
        resetAdminPassword({
          id: testAdminId,
          email: TEST_EMAIL,
          newPassword: NEW_PASS,
          confirmPassword: 'DifferentPass_2026!'
        }),
      /không khớp/
    );

    await assert.rejects(
      () =>
        resetAdminPassword({
          id: testAdminId,
          email: `wrong.${TEST_TAG}@example.test`,
          newPassword: NEW_PASS,
          confirmPassword: NEW_PASS
        }),
      /Không tìm thấy tài khoản admin/
    );
  });

  test('3. resetAdminPassword cập nhật password_hash cost 12, từ chối mật khẩu cũ và login thành công mật khẩu mới', async () => {
    const updated = await resetAdminPassword({
      id: testAdminId,
      email: TEST_EMAIL,
      newPassword: NEW_PASS,
      confirmPassword: NEW_PASS
    });

    assert.equal(updated.id, testAdminId);
    assert.equal(updated.email, TEST_EMAIL);
    assert.equal(updated.status, 'ACTIVE');

    const rows = await query(
      `SELECT name, email, status, password_hash FROM admins WHERE id = ?`,
      [testAdminId]
    );
    assert.equal(rows[0].name, 'Reset Test Admin');
    assert.equal(rows[0].status, 'ACTIVE');
    assert.equal(bcrypt.getRounds(rows[0].password_hash), 12);

    // Mật khẩu mới khớp bcrypt.compare(), mật khẩu cũ bị từ chối
    assert.equal(await bcrypt.compare(NEW_PASS, rows[0].password_hash), true);
    assert.equal(await bcrypt.compare(OLD_PASS, rows[0].password_hash), false);

    // API login từ chối mật khẩu cũ (401)
    const oldLoginRes = await request(app).post('/api/auth/login').send({
      email: TEST_EMAIL,
      password: OLD_PASS
    });
    assert.equal(oldLoginRes.status, 401);

    // API login chấp nhận mật khẩu mới (200) - không in token ra log
    const newLoginRes = await request(app).post('/api/auth/login').send({
      email: TEST_EMAIL,
      password: NEW_PASS
    });
    assert.equal(newLoginRes.status, 200);
    assert.equal(newLoginRes.body.success, true);
    assert.equal(typeof newLoginRes.body.data.access_token, 'string');
    assert.ok(newLoginRes.body.data.access_token.length > 20);
  });
});
