import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import '../src/config/env.js';
import { checkDatabaseConnection, closeDatabasePool } from '../src/config/database.js';
import { createAdmin, findAdminByEmail } from '../src/repositories/admin.repository.js';

const adminInputSchema = z.object({
  name: z.string().trim().min(2, 'Tên phải có ít nhất 2 ký tự').max(150),
  email: z.string().trim().email('Email không hợp lệ').max(254),
  password: z.string().min(8, 'Mật khẩu phải có ít nhất 8 ký tự').max(200)
});

/**
 * Tạo tài khoản admin trong bảng admins với mật khẩu được băm bằng bcryptjs.
 */
export async function createAdminAccount({ name, email, password, confirmPassword }) {
  const parsed = adminInputSchema.parse({ name, email, password });

  if (password !== confirmPassword) {
    throw new Error('Mật khẩu xác nhận không khớp');
  }

  const normalizedEmail = parsed.email.toLowerCase();
  const existing = await findAdminByEmail(normalizedEmail);
  if (existing) {
    throw new Error(`Email "${normalizedEmail}" đã tồn tại trong hệ thống`);
  }

  const passwordHash = await bcrypt.hash(parsed.password, 12);
  return createAdmin({
    name: parsed.name,
    email: normalizedEmail,
    passwordHash,
    status: 'ACTIVE'
  });
}

function askQuestion(rl, promptText) {
  return new Promise((resolve) => {
    rl.question(promptText, (answer) => resolve(answer));
  });
}

/**
 * Xử lý từng chunk dữ liệu raw TTY trên Windows PowerShell / VS Code Terminal:
 * - Hỗ trợ chunk nhiều ký tự (dán mật khẩu, CRLF \r\n).
 * - Loại bỏ chuỗi ANSI escape (Bracketed Paste \x1b[200~, phím mũi tên, Delete...).
 * - Xử lý Backspace (\b, \x7f) và tín hiệu kết thúc (\r, \n, Ctrl+D).
 */
export function applyRawInputChunk(currentValue, rawChunk) {
  // Loại bỏ chuỗi điều khiển ANSI CSI (ví dụ \x1b[200~, \x1b[201~, \x1b[A, \x1b[3~)
  const sanitized = String(rawChunk).replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');

  let value = currentValue;
  let done = false;
  let aborted = false;
  let maskDelta = 0;

  for (const ch of sanitized) {
    if (ch === '\u0003') {
      aborted = true;
      break;
    }
    if (ch === '\r' || ch === '\n' || ch === '\u0004') {
      done = true;
      break;
    }
    if (ch === '\u007f' || ch === '\b') {
      if (value.length > 0) {
        value = value.slice(0, -1);
        maskDelta -= 1;
      }
      continue;
    }
    // Bỏ qua các ký tự điều khiển không in được (ASCII < 0x20)
    if (ch.charCodeAt(0) < 32) {
      continue;
    }
    value += ch;
    maskDelta += 1;
  }

  return { value, done, aborted, maskDelta };
}

export function askHidden(promptText) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;

    if (!stdin.isTTY) {
      const rl = readline.createInterface({ input: stdin, output: stdout });
      rl.question(promptText, (ans) => {
        rl.close();
        resolve(ans.replace(/\r?\n$/, ''));
      });
      return;
    }

    stdout.write(promptText);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const onData = (chunk) => {
      const result = applyRawInputChunk(value, chunk);
      value = result.value;

      if (result.maskDelta > 0) {
        stdout.write('*'.repeat(result.maskDelta));
      } else if (result.maskDelta < 0) {
        stdout.write('\b \b'.repeat(Math.abs(result.maskDelta)));
      }

      if (result.aborted) {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        stdout.write('\n');
        process.exit(130);
      }

      if (result.done) {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        stdout.write('\n');
        resolve(value);
      }
    };

    stdin.on('data', onData);
  });
}

async function runCli() {
  try {
    await checkDatabaseConnection();

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    const name = await askQuestion(rl, 'Họ và tên quản trị viên: ');
    const email = await askQuestion(rl, 'Email đăng nhập: ');
    rl.close();

    const password = await askHidden('Mật khẩu (tối thiểu 8 ký tự): ');
    const confirmPassword = await askHidden('Xác nhận mật khẩu: ');

    const created = await createAdminAccount({
      name,
      email,
      password,
      confirmPassword
    });

    console.log('Tạo tài khoản quản trị viên thành công:', {
      id: created.id,
      name: created.name,
      email: created.email,
      status: created.status
    });
  } catch (error) {
    console.error('Không thể tạo tài khoản quản trị viên:', error.message);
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
