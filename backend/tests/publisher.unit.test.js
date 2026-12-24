import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBackoffSeconds,
  generateClaimToken,
  outboxPayloadSchema,
  parseAndValidateOutboxPayload
} from '../src/publisher/outboxPublisher.service.js';

describe('Giai đoạn 4 – Publisher Unit Tests', () => {
  test('outboxPayloadSchema chỉ chấp nhận đúng 3 trường tối giản', () => {
    const valid = parseAndValidateOutboxPayload(
      JSON.stringify({
        schema_version: 1,
        delivery_id: 125,
        campaign_id: 10
      })
    );
    assert.deepEqual(valid, {
      schema_version: 1,
      delivery_id: 125,
      campaign_id: 10
    });

    assert.throws(() =>
      outboxPayloadSchema.parse({
        schema_version: 1,
        delivery_id: 125,
        campaign_id: 10,
        recipient_email: 'leak@example.test'
      })
    );

    assert.throws(() =>
      outboxPayloadSchema.parse({
        schema_version: 2,
        delivery_id: 125,
        campaign_id: 10
      })
    );
  });

  test('calculateBackoffSeconds tính exponential backoff có giới hạn trần', () => {
    assert.equal(calculateBackoffSeconds(0, 5, 300, 0), 5);
    assert.equal(calculateBackoffSeconds(1, 5, 300, 0), 10);
    assert.equal(calculateBackoffSeconds(2, 5, 300, 0), 20);
    assert.equal(calculateBackoffSeconds(10, 5, 300, 2), 300);
  });

  test('generateClaimToken tạo token duy nhất và không vượt quá 100 ký tự', () => {
    const t1 = generateClaimToken('pub-host-123');
    const t2 = generateClaimToken('pub-host-123');
    assert.notEqual(t1, t2);
    assert.ok(t1.length <= 100);
    assert.ok(t2.length <= 100);
  });
});
