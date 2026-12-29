import { env } from '../config/env.js';

/**
 * Tính thời gian trễ exponential backoff có giới hạn trần và jitter nhỏ.
 */
export function calculateBackoffSeconds(
  currentRetryCount,
  baseSeconds = env.workerBaseBackoffSeconds,
  maxSeconds = env.workerMaxBackoffSeconds,
  jitterSeconds = Math.floor(Math.random() * 3)
) {
  const safeRetry = Math.max(0, Number(currentRetryCount || 0));
  const exponential = baseSeconds * 2 ** safeRetry;
  const capped = Math.min(exponential, maxSeconds);
  return Math.min(capped + Math.max(0, jitterSeconds), maxSeconds);
}
