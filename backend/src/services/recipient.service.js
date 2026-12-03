import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import {
  createRecipient,
  findRecipientByEmail,
  findRecipientById,
  findRecipientsPaginated,
  updateRecipient
} from '../repositories/recipient.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';

const emailSchema = z.string().trim().email('Định dạng email không hợp lệ').max(254);

/**
 * Chuyển chuỗi ngày giờ sang đối tượng Date cho MySQL DATETIME.
 * Không tự ý suy đoán consent nếu dữ liệu đầu vào không cung cấp rõ ràng.
 */
function resolveConsentDate({ consent_at: consentAt, has_consent: hasConsent }) {
  if (consentAt !== undefined && consentAt !== null && consentAt !== '') {
    const parsedDate = new Date(consentAt);
    if (Number.isNaN(parsedDate.getTime())) {
      throw ApiError.badRequest('Giá trị consent_at không đúng định dạng ngày giờ');
    }
    return parsedDate;
  }

  if (hasConsent === true) {
    return new Date();
  }

  return null;
}

export async function listRecipients(queryParams) {
  const { page, limit, offset } = parsePagination(queryParams);
  const q = typeof queryParams.q === 'string' ? queryParams.q.trim() : '';
  const status = typeof queryParams.status === 'string' ? queryParams.status.trim() : 'all';

  const { rows, total } = await findRecipientsPaginated({ q, status, limit, offset });

  return {
    items: rows.map((row) => ({
      ...row,
      is_active: Boolean(row.is_active)
    })),
    pagination: buildPaginationMeta(total, page, limit)
  };
}

export async function createSingleRecipient(payload) {
  const normalizedEmail = payload.email.trim().toLowerCase();
  const existing = await findRecipientByEmail(normalizedEmail);
  if (existing) {
    throw ApiError.conflict('Email người nhận đã tồn tại trong hệ thống', null, 'DUPLICATE_EMAIL');
  }

  const consentAt = resolveConsentDate(payload);
  const isActive = payload.is_active !== undefined ? Boolean(payload.is_active) : true;

  const created = await createRecipient({
    name: payload.name.trim(),
    email: normalizedEmail,
    isActive,
    consentAt,
    unsubscribedAt: null
  });

  return {
    ...created,
    is_active: Boolean(created.is_active)
  };
}

export async function updateExistingRecipient(id, payload) {
  const existing = await findRecipientById(id);
  if (!existing) {
    throw ApiError.notFound('Không tìm thấy người nhận');
  }

  const nextEmail =
    payload.email !== undefined ? payload.email.trim().toLowerCase() : existing.email;

  if (nextEmail !== existing.email) {
    const duplicate = await findRecipientByEmail(nextEmail);
    if (duplicate && duplicate.id !== existing.id) {
      throw ApiError.conflict('Email người nhận đã được sử dụng bởi bản ghi khác', null, 'DUPLICATE_EMAIL');
    }
  }

  const nextName = payload.name !== undefined ? payload.name.trim() : existing.name;

  let nextUnsubscribedAt = existing.unsubscribed_at;
  if (payload.unsubscribed_at !== undefined) {
    if (payload.unsubscribed_at === null) {
      nextUnsubscribedAt = null;
    } else {
      const parsedUnsub = new Date(payload.unsubscribed_at);
      if (Number.isNaN(parsedUnsub.getTime())) {
        throw ApiError.badRequest('Giá trị unsubscribed_at không hợp lệ');
      }
      nextUnsubscribedAt = parsedUnsub;
    }
  }

  let nextIsActive =
    payload.is_active !== undefined ? Boolean(payload.is_active) : Boolean(existing.is_active);

  // Tuân thủ CHECK (unsubscribed_at IS NULL OR is_active = 0)
  if (nextUnsubscribedAt !== null && nextIsActive) {
    if (payload.is_active === true) {
      throw ApiError.badRequest(
        'Không thể đặt is_active = true khi người nhận đang có thời điểm hủy đăng ký (unsubscribed_at)'
      );
    }
    nextIsActive = false;
  }

  let nextConsentAt = existing.consent_at;
  if (payload.consent_at !== undefined) {
    nextConsentAt =
      payload.consent_at === null ? null : resolveConsentDate({ consent_at: payload.consent_at });
  } else if (payload.has_consent === true && !nextConsentAt) {
    nextConsentAt = new Date();
  }

  const updated = await updateRecipient(id, {
    name: nextName,
    email: nextEmail,
    isActive: nextIsActive,
    consentAt: nextConsentAt,
    unsubscribedAt: nextUnsubscribedAt
  });

  return {
    ...updated,
    is_active: Boolean(updated.is_active)
  };
}

/**
 * Đọc và kiểm tra từng dòng CSV người nhận, không tự suy đoán consent.
 */
export async function importRecipientsFromCsv(fileBuffer) {
  if (!fileBuffer || fileBuffer.length === 0) {
    throw ApiError.badRequest('Vui lòng tải lên tệp CSV có dữ liệu');
  }

  let records;
  try {
    records = parseCsv(fileBuffer.toString('utf8'), {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      bom: true
    });
  } catch {
    throw ApiError.badRequest('Định dạng tệp CSV không hợp lệ');
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw ApiError.badRequest('Tệp CSV không có dòng dữ liệu nào');
  }

  const seenEmailsInFile = new Set();
  const created = [];
  const errors = [];

  for (let index = 0; index < records.length; index += 1) {
    const rowNumber = index + 2; // Tính cả dòng tiêu đề CSV
    const row = records[index];

    const rawName = typeof row.name === 'string' ? row.name.trim() : '';
    const rawEmail = typeof row.email === 'string' ? row.email.trim().toLowerCase() : '';

    if (!rawName || rawName.length > 150) {
      errors.push({
        row: rowNumber,
        email: rawEmail || null,
        reason: 'Tên người nhận không hợp lệ (bắt buộc từ 1 đến 150 ký tự)'
      });
      continue;
    }

    const emailCheck = emailSchema.safeParse(rawEmail);
    if (!emailCheck.success) {
      errors.push({
        row: rowNumber,
        email: rawEmail || null,
        reason: 'Email không đúng định dạng'
      });
      continue;
    }

    if (seenEmailsInFile.has(rawEmail)) {
      errors.push({
        row: rowNumber,
        email: rawEmail,
        reason: 'Email bị trùng lặp ngay trong tệp CSV'
      });
      continue;
    }
    seenEmailsInFile.add(rawEmail);

    // Xác định consent tường minh từ cột consent_at hoặc has_consent (không suy đoán mặc định)
    let consentAt = null;
    try {
      const hasConsentFlag =
        typeof row.has_consent === 'string' &&
        ['true', '1', 'yes'].includes(row.has_consent.trim().toLowerCase());
      consentAt = resolveConsentDate({
        consent_at: row.consent_at,
        has_consent: hasConsentFlag
      });
    } catch (dateError) {
      errors.push({
        row: rowNumber,
        email: rawEmail,
        reason: dateError.message
      });
      continue;
    }

    const existing = await findRecipientByEmail(rawEmail);
    if (existing) {
      errors.push({
        row: rowNumber,
        email: rawEmail,
        reason: existing.unsubscribed_at
          ? 'Email đã tồn tại và người nhận đã hủy đăng ký trước đó'
          : 'Email đã tồn tại trong cơ sở dữ liệu'
      });
      continue;
    }

    const inserted = await createRecipient({
      name: rawName,
      email: rawEmail,
      isActive: true,
      consentAt,
      unsubscribedAt: null
    });

    created.push({
      ...inserted,
      is_active: Boolean(inserted.is_active)
    });
  }

  return {
    total_rows: records.length,
    success_count: created.length,
    failed_count: errors.length,
    created,
    errors
  };
}
