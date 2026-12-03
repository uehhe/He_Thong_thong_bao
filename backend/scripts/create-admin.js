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

function askHidden(promptText) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;

    if (!stdin.isTTY) {
      const rl = readline.createInterface({ input: stdin, output: stdout });
      rl.question(promptText, (ans) => {
        rl.close();
        resolve(ans);
      });
      return;
    }

    stdout.write(promptText);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const onData = (char) => {
      if (char === '\r' || char === '\n' || char === '\u0004') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        stdout.write('\n');
        resolve(value);
      } else if (char === '\u0003') {
        stdin.setRawMode(false);
        stdout.write('\n');
        process.exit(130);
      } else if (char === '\u007f' || char === '\b') {
        if (value.length > 0) {
          value = value.slice(0, -1);
        }
      } else {
        value += char;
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
