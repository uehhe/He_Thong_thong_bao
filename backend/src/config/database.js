import mysql from 'mysql2/promise';
import { env } from './env.js';

let pool = null;

/**
 * Khởi tạo (singleton) connection pool tới MySQL 8.4 bằng mysql2/promise.
 */
export function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      host: env.dbHost,
      port: env.dbPort,
      database: env.dbName,
      user: env.dbUser,
      password: env.dbPassword,
      connectionLimit: env.dbConnectionLimit,
      waitForConnections: true,
      queueLimit: 0,
      charset: 'utf8mb4',
      timezone: 'Z'
    });
  }
  return pool;
}

/**
 * Thực thi câu lệnh SQL sử dụng pool hoặc connection trong transaction.
 */
export async function query(sql, params = [], connection = null) {
  const executor = connection || getPool();
  const [rows] = await executor.execute(sql, params);
  return rows;
}

/**
 * Kiểm tra kết nối MySQL thực tế trước khi báo dịch vụ sẵn sàng.
 */
export async function checkDatabaseConnection() {
  const connection = await getPool().getConnection();
  try {
    const [rows] = await connection.query(
      'SELECT DATABASE() AS database_name, VERSION() AS mysql_version, 1 AS ok'
    );
    return rows[0];
  } finally {
    connection.release();
  }
}

/**
 * Thực thi khối nghiệp vụ trong một MySQL Transaction an toàn.
 * Tự động COMMIT khi thành công và ROLLBACK khi có ngoại lệ.
 */
export async function withTransaction(callback) {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await callback(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      // Bỏ qua lỗi rollback phụ để giữ nguyên lỗi gốc
    }
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Đóng connection pool khi tắt ứng dụng (graceful shutdown).
 */
export async function closeDatabasePool() {
  if (pool) {
    const currentPool = pool;
    pool = null;
    await currentPool.end();
  }
}
