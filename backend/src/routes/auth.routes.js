import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../config/env.js';
import * as authController from '../controllers/auth.controller.js';
import { authenticateAdmin } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';

const router = Router();

const loginSchema = z.object({
  email: z.string().trim().email('Email không hợp lệ').max(254),
  password: z.string().min(1, 'Vui lòng nhập mật khẩu').max(200)
});

// Giới hạn tần suất đăng nhập để chống brute-force mật khẩu
const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'test' ? 100 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'TOO_MANY_REQUESTS',
      message: 'Quá nhiều lần thử đăng nhập, vui lòng thử lại sau'
    }
  }
});

router.post('/login', loginRateLimiter, validate({ body: loginSchema }), authController.login);
router.get('/me', authenticateAdmin, authController.getMe);

export default router;
