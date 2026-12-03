import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../config/env.js';
import * as recipientController from '../controllers/recipient.controller.js';
import { authenticateAdmin } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { ApiError } from '../utils/ApiError.js';

const router = Router();

// Cấu hình upload CSV trong bộ nhớ với giới hạn dung lượng chặt chẽ
const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.csvMaxFileSizeBytes,
    files: 1
  },
  fileFilter: (_req, file, cb) => {
    const isCsvMime =
      file.mimetype === 'text/csv' ||
      file.mimetype === 'application/vnd.ms-excel' ||
      file.mimetype === 'text/plain';
    const isCsvExt = file.originalname?.toLowerCase().endsWith('.csv');

    if (isCsvMime || isCsvExt) {
      cb(null, true);
      return;
    }
    cb(ApiError.badRequest('Chỉ chấp nhận tệp định dạng CSV (.csv)'));
  }
});

const listQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  q: z.string().trim().max(150).optional(),
  status: z.enum(['all', 'active', 'inactive', 'unsubscribed', 'eligible']).optional()
});

const idParamSchema = z.object({
  id: z.coerce.number().int().positive('ID người nhận phải là số nguyên dương')
});

const createRecipientSchema = z.object({
  name: z.string().trim().min(1, 'Tên không được để trống').max(150),
  email: z.string().trim().email('Định dạng email không hợp lệ').max(254),
  is_active: z.boolean().optional(),
  has_consent: z.boolean().optional(),
  consent_at: z.string().trim().nullable().optional()
});

const updateRecipientSchema = z
  .object({
    name: z.string().trim().min(1, 'Tên không được để trống').max(150).optional(),
    email: z.string().trim().email('Định dạng email không hợp lệ').max(254).optional(),
    is_active: z.boolean().optional(),
    has_consent: z.boolean().optional(),
    consent_at: z.string().trim().nullable().optional(),
    unsubscribed_at: z.string().trim().nullable().optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Cần cung cấp ít nhất một trường cần cập nhật'
  });

router.use(authenticateAdmin);

router.get('/', validate({ query: listQuerySchema }), recipientController.listRecipients);
router.post('/', validate({ body: createRecipientSchema }), recipientController.createRecipient);
router.put(
  '/:id',
  validate({ params: idParamSchema, body: updateRecipientSchema }),
  recipientController.updateRecipient
);
router.post('/import', csvUpload.single('file'), recipientController.importRecipients);

export default router;
