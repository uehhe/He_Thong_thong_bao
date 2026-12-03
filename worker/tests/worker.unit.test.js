import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateBackoffSeconds } from '../src/services/backoff.js';
import { classifySmtpError, ErrorCategory } from '../src/services/errorClassifier.js';
import {
  DeliveryProcessor,
  generateDeliveryClaimToken,
  parseAndValidateMessage
} from '../src/services/deliveryProcessor.service.js';

describe('Giai đoạn 5 – Worker Unit Tests', () => {
  test('1. parseAndValidateMessage chỉ chấp nhận message schema_version=1 đúng cấu trúc', () => {
    const valid = parseAndValidateMessage(
      Buffer.from(JSON.stringify({ schema_version: 1, delivery_id: 10, campaign_id: 2 }))
    );
    assert.deepEqual(valid, { schema_version: 1, delivery_id: 10, campaign_id: 2 });

    assert.throws(() => parseAndValidateMessage(Buffer.from('not-json')));
    assert.throws(() =>
      parseAndValidateMessage(
        Buffer.from(JSON.stringify({ schema_version: 1, delivery_id: 10, campaign_id: 2, extra: 1 }))
      )
    );
  });

  test('2. classifySmtpError phân biệt CONFIG_ERROR, TRANSIENT_SMTP và PERMANENT_SMTP', () => {
    assert.equal(classifySmtpError({ code: 'EAUTH' }).category, ErrorCategory.CONFIG_ERROR);
    assert.equal(classifySmtpError({ responseCode: 535 }).category, ErrorCategory.CONFIG_ERROR);
    assert.equal(
      classifySmtpError({ code: 'ECONNREFUSED' }).category,
      ErrorCategory.TRANSIENT_SMTP
    );
    assert.equal(classifySmtpError({ responseCode: 421 }).category, ErrorCategory.TRANSIENT_SMTP);
    assert.equal(classifySmtpError({ responseCode: 550 }).category, ErrorCategory.PERMANENT_SMTP);
  });

  test('3. calculateBackoffSeconds và generateDeliveryClaimToken hoạt động đúng giới hạn', () => {
    assert.equal(calculateBackoffSeconds(0, 5, 300, 0), 5);
    assert.equal(calculateBackoffSeconds(1, 5, 300, 0), 10);
    assert.equal(calculateBackoffSeconds(2, 5, 300, 0), 20);
    assert.equal(calculateBackoffSeconds(8, 5, 300, 2), 300);

    const token = generateDeliveryClaimToken('w1');
    assert.ok(token.length <= 100);
  });

  test('4. DeliveryProcessor đưa message JSON sai vào DLQ (nack false)', async () => {
    const actions = [];
    const processor = new DeliveryProcessor({
      mailer: {},
      rabbitClient: {
        ack: () => actions.push('ack'),
        nack: (_m, requeue) => actions.push(`nack:${requeue}`)
      }
    });

    const res = await processor.processMessage({ content: Buffer.from('{bad json') });
    assert.equal(res.action, 'DLQ_INVALID_MESSAGE');
    assert.deepEqual(actions, ['nack:false']);
  });

  test('5. DeliveryProcessor tạm dừng (circuit breaker) khi SMTP lỗi cấu hình EAUTH', async () => {
    const actions = [];
    let released = false;
    let trippedCategory = null;

    const processor = new DeliveryProcessor({
      mailer: {
        sendNotification: async () => {
          const err = new Error('Invalid login');
          err.code = 'EAUTH';
          throw err;
        }
      },
      rabbitClient: {
        ack: () => actions.push('ack'),
        nack: (_m, requeue) => actions.push(`nack:${requeue}`)
      },
      repositories: {
        claimDeliveryForProcessing: async () => ({
          outcome: 'CLAIMED',
          delivery: {
            id: 55,
            campaign_id: 9,
            recipient_email: 'u@example.test',
            recipient_name: 'U',
            campaign_subject: 'S',
            campaign_content: 'C',
            attempt_count: 0,
            retry_count: 0,
            max_retries: 3
          }
        }),
        releaseDeliveryLockOnInfraPause: async () => {
          released = true;
          return 1;
        },
        markDeliveryFailed: async () => {
          throw new Error('Không được đánh dấu FAILED khi SMTP lỗi cấu hình');
        }
      },
      onInfraTrip: async (_err, cat) => {
        trippedCategory = cat;
      }
    });

    const msg = {
      content: Buffer.from(JSON.stringify({ schema_version: 1, delivery_id: 55, campaign_id: 9 }))
    };
    const res = await processor.processMessage(msg);

    assert.equal(res.action, 'PAUSED_INFRA_OUTAGE');
    assert.equal(released, true);
    assert.equal(trippedCategory, 'CONFIG_ERROR');
    assert.deepEqual(actions, ['nack:true']);
  });
});
