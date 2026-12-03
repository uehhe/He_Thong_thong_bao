import { checkDatabaseConnection, closeDatabasePool } from './config/database.js';
import { env, validateEnv } from './config/env.js';
import { createApp } from './app.js';

let server = null;
let isShuttingDown = false;

async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`Đang dừng Campaign API (${signal})...`);

  try {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closeDatabasePool();
    console.log('Đã đóng HTTP server và MySQL connection pool an toàn.');
    process.exit(0);
  } catch (error) {
    console.error('Lỗi khi đóng tài nguyên:', error.message);
    process.exit(1);
  }
}

async function startServer() {
  validateEnv();

  // Kiểm tra kết nối MySQL thực tế trước khi mở cổng HTTP
  const dbInfo = await checkDatabaseConnection();
  console.log(
    `Kết nối MySQL thành công (${dbInfo.database_name} - MySQL ${dbInfo.mysql_version}).`
  );

  const app = createApp();
  server = app.listen(env.port, '127.0.0.1', () => {
    console.log(`Campaign API đang lắng nghe tại http://127.0.0.1:${env.port}`);
  });

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch(async (error) => {
  console.error('Không thể khởi động Campaign API:', error.message);
  await closeDatabasePool().catch(() => {});
  process.exit(1);
});
