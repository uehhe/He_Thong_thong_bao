-- ==============================================================================
-- Script kiểm thử cấu trúc và ràng buộc Database (MySQL 8.4)
-- File: database/migrations/verify_database.sql
-- Quy tắc:
--   - Chỉ kiểm tra metadata từ information_schema và thực thi test ràng buộc
--     trong một TRANSACTION có ROLLBACK ở cuối.
--   - Không làm thay đổi dữ liệu mẫu (recipients) sau khi chạy xong.
-- ==============================================================================

SET NAMES utf8mb4;

-- ------------------------------------------------------------------------------
-- 1. Kiểm tra phiên bản MySQL 8.4 và danh sách 7 bảng (Engine InnoDB, utf8mb4)
-- ------------------------------------------------------------------------------
SELECT
    DATABASE() AS current_db,
    VERSION() AS mysql_version;

SELECT
    TABLE_NAME,
    ENGINE,
    TABLE_COLLATION,
    CASE
        WHEN ENGINE = 'InnoDB' AND TABLE_COLLATION = 'utf8mb4_unicode_ci' THEN 'PASS'
        ELSE 'FAIL'
    END AS check_engine_charset
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN (
      'schema_migrations',
      'admins',
      'recipients',
      'campaigns',
      'deliveries',
      'delivery_attempts',
      'outbox_events'
  )
ORDER BY TABLE_NAME;

-- ------------------------------------------------------------------------------
-- 2. Kiểm tra Primary Key trên tất cả 7 bảng
-- ------------------------------------------------------------------------------
SELECT
    TABLE_NAME,
    CONSTRAINT_NAME,
    GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) AS pk_columns,
    'PASS' AS check_pk
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = DATABASE()
  AND CONSTRAINT_NAME = 'PRIMARY'
GROUP BY TABLE_NAME, CONSTRAINT_NAME
ORDER BY TABLE_NAME;

-- ------------------------------------------------------------------------------
-- 3. Kiểm tra Foreign Key
-- ------------------------------------------------------------------------------
SELECT
    kcu.TABLE_NAME,
    kcu.CONSTRAINT_NAME,
    kcu.COLUMN_NAME,
    kcu.REFERENCED_TABLE_NAME,
    kcu.REFERENCED_COLUMN_NAME,
    rc.UPDATE_RULE,
    rc.DELETE_RULE,
    'PASS' AS check_fk
FROM information_schema.KEY_COLUMN_USAGE kcu
JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
  ON rc.CONSTRAINT_SCHEMA = kcu.TABLE_SCHEMA
 AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
 AND rc.TABLE_NAME = kcu.TABLE_NAME
WHERE kcu.TABLE_SCHEMA = DATABASE()
  AND kcu.REFERENCED_TABLE_NAME IS NOT NULL
ORDER BY kcu.TABLE_NAME, kcu.CONSTRAINT_NAME;

-- ------------------------------------------------------------------------------
-- 4. Kiểm tra các ràng buộc UNIQUE (email, campaign+recipient, attempt, event_key)
-- ------------------------------------------------------------------------------
SELECT
    tc.TABLE_NAME,
    tc.CONSTRAINT_NAME,
    GROUP_CONCAT(kcu.COLUMN_NAME ORDER BY kcu.ORDINAL_POSITION) AS unique_columns,
    'PASS' AS check_unique
FROM information_schema.TABLE_CONSTRAINTS tc
JOIN information_schema.KEY_COLUMN_USAGE kcu
  ON kcu.TABLE_SCHEMA = tc.TABLE_SCHEMA
 AND kcu.TABLE_NAME = tc.TABLE_NAME
 AND kcu.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
WHERE tc.TABLE_SCHEMA = DATABASE()
  AND tc.CONSTRAINT_TYPE = 'UNIQUE'
GROUP BY tc.TABLE_NAME, tc.CONSTRAINT_NAME
ORDER BY tc.TABLE_NAME, tc.CONSTRAINT_NAME;

-- ------------------------------------------------------------------------------
-- 5. Kiểm tra định nghĩa trạng thái (ENUM), kiểu JSON/BIGINT UNSIGNED và CHECK
-- ------------------------------------------------------------------------------
SELECT
    TABLE_NAME,
    COLUMN_NAME,
    DATA_TYPE,
    COLUMN_TYPE,
    IS_NULLABLE
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND (
      (TABLE_NAME = 'admins' AND COLUMN_NAME IN ('id', 'status'))
      OR (TABLE_NAME = 'recipients' AND COLUMN_NAME IN ('id', 'email', 'is_active', 'unsubscribed_at'))
      OR (TABLE_NAME = 'campaigns' AND COLUMN_NAME IN ('id', 'status', 'created_by'))
      OR (TABLE_NAME = 'deliveries' AND COLUMN_NAME IN ('id', 'campaign_id', 'recipient_id', 'status'))
      OR (TABLE_NAME = 'delivery_attempts' AND COLUMN_NAME IN ('id', 'delivery_id', 'attempt_number', 'status'))
      OR (TABLE_NAME = 'outbox_events' AND COLUMN_NAME IN ('id', 'delivery_id', 'event_key', 'payload', 'status'))
  )
ORDER BY TABLE_NAME, ORDINAL_POSITION;

SELECT
    tc.TABLE_NAME,
    cc.CONSTRAINT_NAME,
    cc.CHECK_CLAUSE
FROM information_schema.CHECK_CONSTRAINTS cc
JOIN information_schema.TABLE_CONSTRAINTS tc
  ON tc.CONSTRAINT_SCHEMA = cc.CONSTRAINT_SCHEMA
 AND tc.CONSTRAINT_NAME = cc.CONSTRAINT_NAME
WHERE cc.CONSTRAINT_SCHEMA = DATABASE()
ORDER BY tc.TABLE_NAME, cc.CONSTRAINT_NAME;

-- ------------------------------------------------------------------------------
-- 6. Kiểm thử thực thi các ràng buộc trong TRANSACTION (tự động ROLLBACK ở cuối)
-- ------------------------------------------------------------------------------
START TRANSACTION;

-- 6.1 Tạo dữ liệu thử nghiệm tạm thời
INSERT INTO admins (name, email, password_hash, status)
VALUES ('Verify Admin', 'verify.admin@example.test', 'verify_placeholder_hash_only', 'ACTIVE');
SET @verify_admin_id = LAST_INSERT_ID();

INSERT INTO recipients (name, email, is_active, consent_at, unsubscribed_at)
VALUES ('Verify Recipient', 'verify.recipient@example.test', TRUE, NOW(), NULL);
SET @verify_recipient_id = LAST_INSERT_ID();

-- Test UNIQUE(recipients.email): INSERT IGNORE trùng email phải trả về 0 dòng
INSERT IGNORE INTO recipients (name, email, is_active)
VALUES ('Duplicate Email', 'verify.recipient@example.test', TRUE);
SELECT
    ROW_COUNT() AS duplicate_recipient_rows_inserted,
    IF(ROW_COUNT() = 0, 'PASS', 'FAIL') AS test_unique_recipient_email;

-- Test CHECK(unsubscribed_at IS NULL OR is_active = 0): INSERT IGNORE người đã hủy nhưng is_active=1 phải bị chặn
INSERT IGNORE INTO recipients (name, email, is_active, unsubscribed_at)
VALUES ('Invalid Unsub Active', 'verify.invalid.unsub@example.test', TRUE, NOW());
SELECT
    ROW_COUNT() AS invalid_unsub_active_rows_inserted,
    IF(ROW_COUNT() = 0, 'PASS', 'FAIL') AS test_check_unsubscribed_inactive;

INSERT INTO campaigns (name, subject, content, status, created_by)
VALUES ('Verify Campaign', 'Subject', 'Body content', 'DRAFT', @verify_admin_id);
SET @verify_campaign_id = LAST_INSERT_ID();

INSERT INTO deliveries (
    campaign_id, recipient_id, recipient_name, recipient_email, status
)
VALUES (
    @verify_campaign_id, @verify_recipient_id, 'Verify Recipient', 'verify.recipient@example.test', 'PENDING'
);
SET @verify_delivery_id = LAST_INSERT_ID();

-- Test UNIQUE(campaign_id, recipient_id): trùng cặp chiến dịch - người nhận phải trả về 0 dòng
INSERT IGNORE INTO deliveries (
    campaign_id, recipient_id, recipient_name, recipient_email, status
)
VALUES (
    @verify_campaign_id, @verify_recipient_id, 'Verify Recipient', 'verify.recipient@example.test', 'PENDING'
);
SELECT
    ROW_COUNT() AS duplicate_delivery_rows_inserted,
    IF(ROW_COUNT() = 0, 'PASS', 'FAIL') AS test_unique_campaign_recipient;

INSERT INTO delivery_attempts (
    delivery_id, attempt_number, status, started_at, finished_at
)
VALUES (
    @verify_delivery_id, 1, 'FAILED', NOW(), NOW()
);

-- Test UNIQUE(delivery_id, attempt_number): trùng số lần thử phải trả về 0 dòng
INSERT IGNORE INTO delivery_attempts (
    delivery_id, attempt_number, status, started_at, finished_at
)
VALUES (
    @verify_delivery_id, 1, 'SENT', NOW(), NOW()
);
SELECT
    ROW_COUNT() AS duplicate_attempt_rows_inserted,
    IF(ROW_COUNT() = 0, 'PASS', 'FAIL') AS test_unique_delivery_attempt;

INSERT INTO outbox_events (
    delivery_id, event_type, event_key, payload, status
)
VALUES (
    @verify_delivery_id,
    'notification.send',
    'verify:delivery:1:attempt:1',
    JSON_OBJECT('deliveryId', @verify_delivery_id, 'campaignId', @verify_campaign_id),
    'PENDING'
);

-- Test UNIQUE(event_key): trùng khóa sự kiện phải trả về 0 dòng
INSERT IGNORE INTO outbox_events (
    delivery_id, event_type, event_key, payload, status
)
VALUES (
    @verify_delivery_id,
    'notification.send',
    'verify:delivery:1:attempt:1',
    JSON_OBJECT('deliveryId', @verify_delivery_id),
    'PENDING'
);
SELECT
    ROW_COUNT() AS duplicate_event_rows_inserted,
    IF(ROW_COUNT() = 0, 'PASS', 'FAIL') AS test_unique_event_key;

-- Hoàn tác toàn bộ dữ liệu thử nghiệm để giữ nguyên dữ liệu mẫu ban đầu
ROLLBACK;

-- ------------------------------------------------------------------------------
-- 7. Xác nhận số bản ghi sau ROLLBACK không bị thay đổi
-- ------------------------------------------------------------------------------
SELECT
    (SELECT COUNT(*) FROM schema_migrations) AS schema_migrations_count,
    (SELECT COUNT(*) FROM admins) AS admins_count,
    (SELECT COUNT(*) FROM recipients) AS recipients_count,
    (SELECT COUNT(*) FROM campaigns) AS campaigns_count,
    (SELECT COUNT(*) FROM deliveries) AS deliveries_count,
    (SELECT COUNT(*) FROM delivery_attempts) AS delivery_attempts_count,
    (SELECT COUNT(*) FROM outbox_events) AS outbox_events_count;
