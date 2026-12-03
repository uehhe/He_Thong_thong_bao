export const ErrorCategory = {
  CONFIG_ERROR: 'CONFIG_ERROR',
  TRANSIENT_SMTP: 'TRANSIENT_SMTP',
  PERMANENT_SMTP: 'PERMANENT_SMTP'
};

const TRANSIENT_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ESOCKET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ECONNECTION',
  'EAI_AGAIN',
  'ENOTFOUND'
]);

const CONFIG_CODES = new Set([
  'EAUTH',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
]);

/**
 * Phân loại lỗi gửi SMTP để quyết định:
 * - CONFIG_ERROR: Tạm dừng consumer, không đánh dấu FAILED hàng loạt.
 * - TRANSIENT_SMTP: Lỗi mạng/4xx tạm thời -> Auto Retry qua Outbox hoặc trip circuit breaker nếu sập diện rộng.
 * - PERMANENT_SMTP: Lỗi 5xx không thể phục hồi -> FAILED + DLQ.
 */
export function classifySmtpError(error) {
  const code = String(error?.code || '').toUpperCase();
  const responseCode = Number(error?.responseCode || 0);
  const command = String(error?.command || '').toUpperCase();

  if (CONFIG_CODES.has(code) || responseCode === 535 || command === 'AUTH') {
    return {
      category: ErrorCategory.CONFIG_ERROR,
      isInfraFailure: true,
      retryable: false
    };
  }

  if (TRANSIENT_CODES.has(code) || (responseCode >= 400 && responseCode < 500)) {
    return {
      category: ErrorCategory.TRANSIENT_SMTP,
      isInfraFailure: TRANSIENT_CODES.has(code) || responseCode === 421,
      retryable: true
    };
  }

  if (responseCode >= 500 && responseCode < 600) {
    return {
      category: ErrorCategory.PERMANENT_SMTP,
      isInfraFailure: false,
      retryable: false
    };
  }

  // Lỗi không xác định (như ETIMEDOUT wrapper không có responseCode) coi là tạm thời để có thể retry có giới hạn
  return {
    category: ErrorCategory.TRANSIENT_SMTP,
    isInfraFailure: true,
    retryable: true
  };
}
