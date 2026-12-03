-- ==============================================================================
-- Migration: 001_initial_schema.sql
-- Hệ thống: Gửi thông báo hàng loạt (Đề tài 11)
-- Mục đích : Khởi tạo bảng theo dõi phiên bản migration và 6 bảng nghiệp vụ
--            trên MySQL 8.4 (InnoDB, utf8mb4_unicode_ci).
-- Lưu ý    : Chỉ sử dụng các câu lệnh an toàn (IF NOT EXISTS / INSERT IGNORE),
--            không xóa dữ liệu hiện có, không DROP TABLE hay TRUNCATE.
-- ==============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- ------------------------------------------------------------------------------
-- Bảng theo dõi phiên bản migration (tránh áp dụng lặp và lưu lịch sử schema)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(100) NOT NULL,
    description VARCHAR(255) NOT NULL,
    applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- BẢNG 1: admins - Quản trị viên tạo và vận hành chiến dịch thông báo
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admins (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(150) NOT NULL,
    email VARCHAR(254) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    status ENUM('ACTIVE', 'DISABLED') NOT NULL DEFAULT 'ACTIVE',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    -- Email quản trị viên là duy nhất trong toàn hệ thống
    UNIQUE KEY uq_admins_email (email),
    INDEX idx_admins_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- BẢNG 2: recipients - Danh sách người nhận thông báo
-- Ràng buộc: Email duy nhất; người đã hủy đăng ký không được ở trạng thái active
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recipients (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(150) NOT NULL,
    email VARCHAR(254) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    consent_at DATETIME NULL,
    unsubscribed_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    -- Kiểm tra trùng lặp email người nhận
    UNIQUE KEY uq_recipients_email (email),
    INDEX idx_recipients_active_unsub (is_active, unsubscribed_at),
    -- Đảm bảo người đã hủy đăng ký (unsubscribed_at IS NOT NULL) không được is_active = TRUE
    CONSTRAINT chk_recipients_unsubscribed_inactive
        CHECK (unsubscribed_at IS NULL OR is_active = 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- BẢNG 3: campaigns - Chiến dịch gửi thông báo hàng loạt
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS campaigns (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(255) NOT NULL,
    subject VARCHAR(255) NOT NULL,
    content TEXT NOT NULL,
    status ENUM(
        'DRAFT',
        'QUEUED',
        'PROCESSING',
        'COMPLETED',
        'COMPLETED_WITH_ERRORS',
        'CANCELLED'
    ) NOT NULL DEFAULT 'DRAFT',
    created_by BIGINT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    started_at DATETIME NULL,
    finished_at DATETIME NULL,
    PRIMARY KEY (id),
    INDEX idx_campaigns_status (status),
    INDEX idx_campaigns_created_by (created_by),
    INDEX idx_campaigns_created_at (created_at),
    -- Liên kết chiến dịch với quản trị viên khởi tạo
    CONSTRAINT fk_campaigns_created_by
        FOREIGN KEY (created_by) REFERENCES admins (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- BẢNG 4: deliveries - Mỗi bản ghi tương ứng 1 Job gửi cho 1 người nhận trong chiến dịch
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS deliveries (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    campaign_id BIGINT UNSIGNED NOT NULL,
    recipient_id BIGINT UNSIGNED NOT NULL,
    -- Snapshot tên và email tại thời điểm tạo Job để giữ lịch sử gửi chính xác
    recipient_name VARCHAR(150) NOT NULL,
    recipient_email VARCHAR(254) NOT NULL,
    status ENUM('PENDING', 'PROCESSING', 'SENT', 'FAILED') NOT NULL DEFAULT 'PENDING',
    attempt_count INT UNSIGNED NOT NULL DEFAULT 0,
    retry_count INT UNSIGNED NOT NULL DEFAULT 0,
    max_retries INT UNSIGNED NOT NULL DEFAULT 3,
    error_message TEXT NULL,
    available_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    locked_at DATETIME NULL,
    locked_by VARCHAR(100) NULL,
    sent_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    -- Chống tạo trùng 2 Job cho cùng 1 người nhận trong 1 chiến dịch
    UNIQUE KEY uq_deliveries_campaign_recipient (campaign_id, recipient_id),
    -- Các index phục vụ thống kê, tra cứu và phân phối Job
    INDEX idx_deliveries_campaign_id (campaign_id),
    INDEX idx_deliveries_recipient_id (recipient_id),
    INDEX idx_deliveries_status (status),
    INDEX idx_deliveries_available_at (available_at),
    INDEX idx_deliveries_campaign_status (campaign_id, status),
    INDEX idx_deliveries_status_available (status, available_at),
    CONSTRAINT fk_deliveries_campaign_id
        FOREIGN KEY (campaign_id) REFERENCES campaigns (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_deliveries_recipient_id
        FOREIGN KEY (recipient_id) REFERENCES recipients (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- BẢNG 5: delivery_attempts - Nhật ký từng lần Worker thử gửi thông báo
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS delivery_attempts (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    delivery_id BIGINT UNSIGNED NOT NULL,
    attempt_number INT UNSIGNED NOT NULL,
    status ENUM('SENT', 'FAILED') NOT NULL,
    error_message TEXT NULL,
    provider_message_id VARCHAR(255) NULL,
    started_at DATETIME NOT NULL,
    finished_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    -- Không cho phép trùng số thứ tự lần thử trong cùng một delivery
    UNIQUE KEY uq_delivery_attempts_delivery_attempt (delivery_id, attempt_number),
    INDEX idx_delivery_attempts_delivery_id (delivery_id),
    INDEX idx_delivery_attempts_status (status),
    CONSTRAINT chk_delivery_attempts_number
        CHECK (attempt_number >= 1),
    CONSTRAINT fk_delivery_attempts_delivery_id
        FOREIGN KEY (delivery_id) REFERENCES deliveries (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- BẢNG 6: outbox_events - Outbox Pattern quản lý sự kiện đẩy Job sang RabbitMQ
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS outbox_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    delivery_id BIGINT UNSIGNED NOT NULL,
    event_type VARCHAR(100) NOT NULL,
    -- Khóa sự kiện duy nhất nhằm chống phát sinh trùng lặp sự kiện cho cùng Job/lần retry
    event_key VARCHAR(191) NOT NULL,
    payload JSON NOT NULL,
    status ENUM('PENDING', 'PROCESSING', 'PUBLISHED', 'FAILED') NOT NULL DEFAULT 'PENDING',
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    available_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    locked_at DATETIME NULL,
    locked_by VARCHAR(100) NULL,
    published_at DATETIME NULL,
    last_error TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_outbox_events_event_key (event_key),
    INDEX idx_outbox_events_delivery_id (delivery_id),
    -- Index tổng hợp giúp Publisher truy vấn các sự kiện PENDING đến hạn và khóa an toàn (SKIP LOCKED)
    INDEX idx_outbox_events_poll (status, available_at, id),
    -- Index hỗ trợ phát hiện và thu hồi các sự kiện bị kẹt ở trạng thái PROCESSING
    INDEX idx_outbox_events_status_locked_at (status, locked_at),
    CONSTRAINT fk_outbox_events_delivery_id
        FOREIGN KEY (delivery_id) REFERENCES deliveries (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- Ghi nhận phiên bản migration đã áp dụng (idempotent với INSERT IGNORE)
-- ------------------------------------------------------------------------------
INSERT IGNORE INTO schema_migrations (version, description)
VALUES (
    '001_initial_schema',
    'Khởi tạo bảng schema_migrations và 6 bảng nghiệp vụ (admins, recipients, campaigns, deliveries, delivery_attempts, outbox_events)'
);
