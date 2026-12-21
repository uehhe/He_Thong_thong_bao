-- ==============================================================================
-- Seed: 001_dev_seed.sql
-- Mục đích: Tạo dữ liệu người nhận mẫu phục vụ phát triển và kiểm thử ở Giai đoạn 2.
-- Quy tắc :
--   - Chỉ sử dụng email giả thuộc miền example.test (RFC 2606).
--   - Bao gồm cả người nhận đang hoạt động và người nhận đã hủy đăng ký.
--   - Idempotent: dùng INSERT IGNORE trên khóa UNIQUE(email) để chạy nhiều lần
--     không tạo bản ghi trùng lặp.
--   - Không tạo mật khẩu quản trị giả hoặc mật khẩu dạng plaintext.
-- ==============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

INSERT IGNORE INTO recipients (name, email, is_active, consent_at, unsubscribed_at)
VALUES
    -- Nhóm người nhận đang hoạt động và đã đồng ý nhận thông báo
    ('Nguyễn Văn An', 'an.nguyen@example.test', TRUE, '2026-01-10 08:30:00', NULL),
    ('Trần Thị Bình', 'binh.tran@example.test', TRUE, '2026-01-12 09:15:00', NULL),
    ('Lê Hoàng Chi', 'chi.le@example.test', TRUE, '2026-01-15 14:20:00', NULL),
    ('Phạm Minh Dũng', 'dung.pham@example.test', TRUE, '2026-01-18 10:00:00', NULL),
    -- Nhóm người nhận đã hủy đăng ký (is_active = FALSE và có unsubscribed_at)
    ('Võ Thị Hoa', 'hoa.vo@example.test', FALSE, '2026-01-05 11:00:00', '2026-02-01 16:45:00'),
    ('Đặng Quốc Khánh', 'khanh.dang@example.test', FALSE, '2026-01-08 13:10:00', '2026-02-10 09:30:00');
