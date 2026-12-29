import { closeDatabasePool } from './config/database.js';
import { WorkerRunner } from './runners/workerRunner.js';

const runner = new WorkerRunner();
let shuttingDown = false;

async function handleShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  try {
    await runner.stop(signal);
    process.exit(0);
  } catch (error) {
    console.error('Lỗi khi dừng Notification Worker:', error.message);
    process.exit(1);
  }
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));

runner.start().catch(async (error) => {
  console.error('Không thể khởi động Notification Worker:', error.message);
  await closeDatabasePool().catch(() => {});
  process.exit(1);
});
