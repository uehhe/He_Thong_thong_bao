import { Router } from 'express';
import { checkDatabaseConnection } from '../config/database.js';

const router = Router();

router.get('/', (_req, res) => {
  res.status(200).json({
    success: true,
    data: {
      status: 'ok',
      service: 'campaign-api',
      timestamp: new Date().toISOString()
    }
  });
});

router.get('/ready', async (_req, res) => {
  try {
    const dbInfo = await checkDatabaseConnection();
    res.status(200).json({
      success: true,
      data: {
        status: 'ready',
        database: {
          connected: true,
          name: dbInfo.database_name,
          version: dbInfo.mysql_version
        },
        timestamp: new Date().toISOString()
      }
    });
  } catch {
    res.status(503).json({
      success: false,
      error: {
        code: 'DATABASE_UNAVAILABLE',
        message: 'Không thể kết nối tới MySQL'
      }
    });
  }
});

export default router;
