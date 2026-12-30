import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import '../src/config/env.js';
import {
  checkDatabaseConnection,
  closeDatabasePool,
  query,
  withTransaction
} from '../src/config/database.js';
import { askHidden } from './create-admin.js';

const DEFAULT_TARGET_ID = 32;
const DEFAULT_TARGET_EMAIL = 'manhdinh2907@gmail.com';

const resetInputSchema = z.object({
  id: z.coerce.number().int().positive('Admin ID phải là số nguyên dương'),
  email: z.string().trim().email('Email không hợp lệ').max(254),
  newPassword: z.string().min(8, 'Mật khẩu mới phải có ít nhất 8 ký tự').max(200)
});

/**
 * Đặt lại mật khẩu (chỉ cập nhật cột password_hash) cho tài khoản admin đã tồn tại.
 * Sử dụng MySQL transaction và bcryptjs cost 12 tương thích auth.service.js.
 */
export async function resetAdminPassword({ id, email, newPassword, confirmPassword }) {
  const parsed = resetInputSchema.parse({ id, email, newPassword });

  if (newPassword !== confirmPassword) {
    throw new Error('Mật khẩu xác nhận không khớp');
  }

  const normalizedEmail = parsed.email.toLowerCase();
  const passwordHash = await bcrypt.hash(parsed.newPassword, 12);

  return withTransaction(async (connection) => {
    const rows = await query(
      `SELECT id, name, email, status
       FROM admins
       WHERE id = ? AND email = ?
       LIMIT 1
       FOR UPDATE`,
      [parsed.id, normalizedEmail],
      connection
    );

    const admin = rows[0];
    if (!admin) {
      throw new Error(
        `Không tìm thấy tài khoản admin khớp ID=${parsed.id} và email="${normalizedEmail}"`
      );
    }

    const updateRes = await query(
      `UPDATE admins
       SET password_hash = ?
       WHERE id = ? AND email = ?`,
      [passwordHash, admin.id, admin.email],
      connection
    );

    if (Number(updateRes.affectedRows || 0) !== 1) {
      throw new Error('Không thể cập nhật password_hash cho tài khoản admin');
    }

    return {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      status: admin.status
    };
  });
}

function askQuestion(rl, promptText) {
  return new Promise((resolve) => {
    rl.question(promptText, (answer) => resolve(answer));
  });
}

async function runCli() {
  try {
    await checkDatabaseConnection();

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    const idAnswer = await askQuestion(rl, `Admin ID (nhấn Enter dùng mặc định ${DEFAULT_TARGET_ID}): `);
    const emailAnswer = await askQuestion(
      rl,
      `Email quản trị (nhấn Enter dùng mặc định ${DEFAULT_TARGET_EMAIL}): `
    );
    rl.close();

    const targetId = idAnswer.trim() ? Number(idAnswer.trim()) : DEFAULT_TARGET_ID;
    const targetEmail = (emailAnswer.trim() || DEFAULT_TARGET_EMAIL).toLowerCase();

    // Kiểm tra tài khoản tồn tại đúng ID và email trước khi yêu cầu nhập mật khẩu mới
    const existingRows = await query(
      `SELECT id, name, email, status FROM admins WHERE id = ? AND email = ? LIMIT 1`,
      [targetId, targetEmail]
    );
    if (!existingRows[0]) {
      throw new Error(
        `Không tìm thấy tài khoản admin khớp ID=${targetId} và email="${targetEmail}". Hủy thao tác.`
      );
    }

    console.log(
      `Đang đặt lại mật khẩu cho Admin ID=${existingRows[0].id}, email=${existingRows[0].email} (${existingRows[0].status}).`
    );

    const newPassword = await askHidden('Mật khẩu mới (tối thiểu 8 ký tự, tắt bộ gõ tiếng Việt): ');
    const confirmPassword = await askHidden('Xác nhận mật khẩu mới: ');

    const updated = await resetAdminPassword({
      id: targetId,
      email: targetEmail,
      newPassword,
      confirmPassword
    });

    console.log('Đặt lại mật khẩu thành công cho tài khoản:', {
      id: updated.id,
      name: updated.name,
      email: updated.email,
      status: updated.status
    });
  } catch (error) {
    console.error('Không thể đặt lại mật khẩu quản trị viên:', error.message);
    process.exitCode = 1;
  } finally {
    await closeDatabasePool();
  }
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  runCli();
}
