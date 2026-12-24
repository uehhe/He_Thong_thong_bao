import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middlewares/error.middleware.js';
import authRoutes from './routes/auth.routes.js';
import campaignRoutes from './routes/campaign.routes.js';
import healthRoutes from './routes/health.routes.js';
import recipientRoutes from './routes/recipient.routes.js';

export function createApp() {
  const app = express();

  // Thiết lập HTTP security headers và CORS cho Admin Client (localhost:5173)
  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigin,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization']
    })
  );

  // Giới hạn kích thước JSON payload để tránh lạm dụng bộ nhớ
  app.use(express.json({ limit: '1mb' }));

  // Rate limit tổng thể cho API
  const apiRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: env.nodeEnv === 'test' ? 1000 : 300,
    standardHeaders: true,
    legacyHeaders: false
  });
  app.use('/api', apiRateLimiter);

  // Định tuyến các module nghiệp vụ của Giai đoạn 3
  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/recipients', recipientRoutes);
  app.use('/api/campaigns', campaignRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
