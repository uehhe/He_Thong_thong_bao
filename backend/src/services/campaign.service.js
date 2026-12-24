import { randomUUID } from 'node:crypto';
import { withTransaction } from '../config/database.js';
import {
  createCampaign,
  findCampaignById,
  findCampaignByIdForUpdate,
  findCampaignDetailWithStats,
  findCampaignsPaginated,
  markCampaignQueued,
  requeueCampaignAfterRetry
} from '../repositories/campaign.repository.js';
import {
  createDeliveriesBatch,
  findDeliveriesByCampaignPaginated,
  findFailedDeliveriesByCampaignForUpdate,
  findPendingDeliveriesByCampaignForUpdate,
  resetFailedDeliveryToPending
} from '../repositories/delivery.repository.js';
import { createOutboxEventsBatch } from '../repositories/outbox.repository.js';
import { findRecipientsByIds } from '../repositories/recipient.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';

/**
 * Định dạng dữ liệu thống kê chiến dịch từ kết quả aggregate của MySQL.
 */
function formatCampaignStats(row) {
  const total = Number(row.total_deliveries || 0);
  const pending = Number(row.pending_count || 0);
  const processing = Number(row.processing_count || 0);
  const sent = Number(row.sent_count || 0);
  const failed = Number(row.failed_count || 0);
  const successRate = total > 0 ? Number(((sent / total) * 100).toFixed(2)) : 0;

  return {
    total_deliveries: total,
    pending,
    processing,
    sent,
    failed,
    success_rate: successRate
  };
}

/**
 * Tạo chiến dịch mới ở trạng thái DRAFT và sinh các bản ghi deliveries PENDING
 * trong cùng một MySQL Transaction.
 */
export async function createCampaignWithDeliveries({ name, subject, content, recipient_ids: recipientIds }, adminId) {
  // Loại bỏ các ID trùng lặp trước khi kiểm tra và tạo Job
  const uniqueIds = [...new Set(recipientIds)];

  return withTransaction(async (connection) => {
    const foundRecipients = await findRecipientsByIds(uniqueIds, connection);
    const recipientMap = new Map(foundRecipients.map((r) => [Number(r.id), r]));

    const missingIds = uniqueIds.filter((id) => !recipientMap.has(id));
    if (missingIds.length > 0) {
      throw ApiError.badRequest(
        'Một số người nhận không tồn tại trong hệ thống',
        { missing_recipient_ids: missingIds },
        'RECIPIENTS_NOT_FOUND'
      );
    }

    // Kiểm tra điều kiện bắt buộc: is_active = 1 AND consent_at IS NOT NULL AND unsubscribed_at IS NULL
    const ineligible = [];
    for (const id of uniqueIds) {
      const recipient = recipientMap.get(id);
      const isEligible =
        Boolean(recipient.is_active) &&
        recipient.consent_at !== null &&
        recipient.unsubscribed_at === null;

      if (!isEligible) {
        const reasons = [];
        if (recipient.unsubscribed_at !== null) reasons.push('đã hủy đăng ký');
        if (!recipient.is_active) reasons.push('đang không hoạt động');
        if (recipient.consent_at === null) reasons.push('chưa có xác nhận đồng ý (consent_at)');
        ineligible.push({
          recipient_id: recipient.id,
          email: recipient.email,
          reasons
        });
      }
    }

    if (ineligible.length > 0) {
      throw ApiError.badRequest(
        'Danh sách chứa người nhận không đủ điều kiện nhận thông báo',
        { ineligible_recipients: ineligible },
        'INELIGIBLE_RECIPIENTS'
      );
    }

    const campaign = await createCampaign(
      {
        name: name.trim(),
        subject: subject.trim(),
        content,
        status: 'DRAFT',
        createdBy: adminId
      },
      connection
    );

    const deliveryRows = uniqueIds.map((id) => {
      const recipient = recipientMap.get(id);
      return {
        campaignId: campaign.id,
        recipientId: recipient.id,
        recipientName: recipient.name,
        recipientEmail: recipient.email
      };
    });

    const createdDeliveriesCount = await createDeliveriesBatch(deliveryRows, connection);

    return {
      ...campaign,
      deduplicated_recipient_count: uniqueIds.length,
      created_deliveries_count: createdDeliveriesCount
    };
  });
}

export async function listCampaigns(queryParams) {
  const { page, limit, offset } = parsePagination(queryParams);
  const q = typeof queryParams.q === 'string' ? queryParams.q.trim() : '';
  const status = typeof queryParams.status === 'string' ? queryParams.status.trim() : '';

  const { rows, total } = await findCampaignsPaginated({ q, status, limit, offset });

  return {
    items: rows.map((row) => ({
      id: row.id,
      name: row.name,
      subject: row.subject,
      status: row.status,
      created_by: {
        id: row.created_by,
        name: row.created_by_name,
        email: row.created_by_email
      },
      stats: formatCampaignStats(row),
      created_at: row.created_at,
      updated_at: row.updated_at,
      started_at: row.started_at,
      finished_at: row.finished_at
    })),
    pagination: buildPaginationMeta(total, page, limit)
  };
}

export async function getCampaignDetail(campaignId) {
  const row = await findCampaignDetailWithStats(campaignId);
  if (!row) {
    throw ApiError.notFound('Không tìm thấy chiến dịch');
  }

  return {
    id: row.id,
    name: row.name,
    subject: row.subject,
    content: row.content,
    status: row.status,
    creator: {
      id: row.created_by,
      name: row.creator_name,
      email: row.creator_email
    },
    stats: formatCampaignStats(row),
    created_at: row.created_at,
    updated_at: row.updated_at,
    started_at: row.started_at,
    finished_at: row.finished_at
  };
}

/**
 * Khởi chạy chiến dịch DRAFT -> QUEUED và ghi Outbox Events vào MySQL trong cùng Transaction.
 * Không publish trực tiếp RabbitMQ và không gửi email ở Giai đoạn 3.
 */
export async function startCampaign(campaignId) {
  return withTransaction(async (connection) => {
    const campaign = await findCampaignByIdForUpdate(campaignId, connection);
    if (!campaign) {
      throw ApiError.notFound('Không tìm thấy chiến dịch');
    }

    if (campaign.status !== 'DRAFT') {
      throw ApiError.conflict(
        `Chỉ có thể khởi chạy chiến dịch ở trạng thái DRAFT (trạng thái hiện tại: ${campaign.status})`,
        null,
        'CAMPAIGN_NOT_DRAFT'
      );
    }

    const pendingDeliveries = await findPendingDeliveriesByCampaignForUpdate(campaign.id, connection);
    if (pendingDeliveries.length === 0) {
      throw ApiError.badRequest(
        'Chiến dịch chưa có bản ghi Delivery PENDING nào để đưa vào hàng đợi',
        null,
        'NO_PENDING_DELIVERIES'
      );
    }

    const outboxEvents = pendingDeliveries.map((delivery) => ({
      deliveryId: delivery.id,
      eventType: 'NOTIFICATION_SEND',
      eventKey: `delivery:${delivery.id}:initial`,
      payload: {
        schema_version: 1,
        delivery_id: delivery.id,
        campaign_id: campaign.id
      },
      status: 'PENDING'
    }));

    const outboxCreated = await createOutboxEventsBatch(outboxEvents, connection);
    const updatedCampaign = await markCampaignQueued(campaign.id, connection);

    return {
      campaign: updatedCampaign,
      outbox_events_created: outboxCreated,
      message: 'Chiến dịch đã được đưa vào hàng đợi xử lý nội bộ'
    };
  });
}

export async function listCampaignDeliveries(campaignId, queryParams) {
  const campaign = await findCampaignById(campaignId);
  if (!campaign) {
    throw ApiError.notFound('Không tìm thấy chiến dịch');
  }

  const { page, limit, offset } = parsePagination(queryParams);
  const status = typeof queryParams.status === 'string' ? queryParams.status.trim() : '';
  const q = typeof queryParams.q === 'string' ? queryParams.q.trim() : '';

  const { rows, total } = await findDeliveriesByCampaignPaginated({
    campaignId,
    status,
    q,
    limit,
    offset
  });

  return {
    items: rows,
    pagination: buildPaginationMeta(total, page, limit)
  };
}

/**
 * Chạy lại các Delivery FAILED của đúng chiến dịch được chỉ định trong Transaction.
 */
export async function retryFailedDeliveries(campaignId) {
  return withTransaction(async (connection) => {
    const campaign = await findCampaignByIdForUpdate(campaignId, connection);
    if (!campaign) {
      throw ApiError.notFound('Không tìm thấy chiến dịch');
    }

    const failedDeliveries = await findFailedDeliveriesByCampaignForUpdate(campaign.id, connection);
    if (failedDeliveries.length === 0) {
      return {
        campaign_id: campaign.id,
        campaign_status: campaign.status,
        retried_count: 0,
        outbox_events_created: 0,
        message: 'Không có Job thất bại nào thuộc chiến dịch này cần chạy lại'
      };
    }

    const outboxEvents = [];
    let retriedCount = 0;

    for (const delivery of failedDeliveries) {
      const affected = await resetFailedDeliveryToPending(
        { deliveryId: delivery.id, campaignId: campaign.id },
        connection
      );

      if (affected === 1) {
        retriedCount += 1;
        outboxEvents.push({
          deliveryId: delivery.id,
          eventType: 'NOTIFICATION_SEND',
          eventKey: `delivery:${delivery.id}:retry:${randomUUID()}`,
          payload: {
            schema_version: 1,
            delivery_id: delivery.id,
            campaign_id: campaign.id
          },
          status: 'PENDING'
        });
      }
    }

    const outboxCreated = await createOutboxEventsBatch(outboxEvents, connection);
    const updatedCampaign = await requeueCampaignAfterRetry(campaign.id, connection);

    return {
      campaign_id: campaign.id,
      campaign_status: updatedCampaign.status,
      retried_count: retriedCount,
      outbox_events_created: outboxCreated,
      message: 'Đã đưa các Job thất bại của chiến dịch vào hàng đợi xử lý lại'
    };
  });
}
