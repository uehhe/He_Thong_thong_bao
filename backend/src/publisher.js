import { closeDatabasePool } from './config/database.js';
import { PublisherRunner } from './publisher/publisherRunner.js';

const runner = new PublisherRunner();
let shuttingDown = false;

async function handleShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  try {
    await runner.stop(signal);
    process.exit(0);
  } catch (error) {
    console.error('Lỗi khi dừng Outbox Publisher:', error.message);
    process.exit(1);
  }
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));

runner.start().catch(async (error) => {
  console.error('Không thể khởi động Outbox Publisher:', error.message);
  await closeDatabasePool().catch(() => {});
  process.exit(1);
});
