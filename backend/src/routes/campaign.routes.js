import { Router } from 'express';
import { z } from 'zod';
import * as campaignController from '../controllers/campaign.controller.js';
import { authenticateAdmin } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';

const router = Router();

const campaignIdParamSchema = z.object({
  id: z.coerce.number().int().positive('ID chiến dịch phải là số nguyên dương')
});

const createCampaignSchema = z.object({
  name: z.string().trim().min(1, 'Tên chiến dịch không được để trống').max(255),
  subject: z.string().trim().min(1, 'Tiêu đề thông báo không được để trống').max(255),
  content: z.string().trim().min(1, 'Nội dung thông báo không được để trống'),
  recipient_ids: z
    .array(z.coerce.number().int().positive('ID người nhận phải là số nguyên dương'))
    .min(1, 'Cần chọn ít nhất một người nhận')
    .max(5000, 'Tối đa 5000 người nhận mỗi chiến dịch')
});

const listCampaignsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  q: z.string().trim().max(255).optional(),
  status: z
    .enum(['DRAFT', 'QUEUED', 'PROCESSING', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'CANCELLED'])
    .optional()
});

const listDeliveriesQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  status: z.enum(['PENDING', 'PROCESSING', 'SENT', 'FAILED']).optional(),
  q: z.string().trim().max(254).optional()
});

router.use(authenticateAdmin);

router.post('/', validate({ body: createCampaignSchema }), campaignController.createCampaign);
router.get('/', validate({ query: listCampaignsQuerySchema }), campaignController.listCampaigns);
router.get('/:id', validate({ params: campaignIdParamSchema }), campaignController.getCampaignById);
router.post(
  '/:id/start',
  validate({ params: campaignIdParamSchema }),
  campaignController.startCampaign
);
router.get(
  '/:id/deliveries',
  validate({ params: campaignIdParamSchema, query: listDeliveriesQuerySchema }),
  campaignController.listCampaignDeliveries
);
router.post(
  '/:id/retry-failed',
  validate({ params: campaignIdParamSchema }),
  campaignController.retryFailedDeliveries
);

export default router;
