# Hệ Thống Gửi Thông Báo Hàng Loạt (Đề tài 11)

Đồ án môn **Phát triển ứng dụng phân tán**.  
Họ Và Tên: Đinh Xuân Mạnh

Mã Sinh Viên: DTC245200270

Kiến trúc tổng thể: `Admin Client → Campaign API → MySQL / RabbitMQ → Notification Workers`.

> Tài liệu này hướng dẫn thiết lập, vận hành hạ tầng **Giai đoạn 1**, **Database MySQL (Giai đoạn 2)**, **Campaign API (Giai đoạn 3)**, **Outbox Publisher (Giai đoạn 4)**, **Notification Workers (Giai đoạn 5)** và **Frontend Admin Client (Giai đoạn 6)**.

---

## 1. Yêu cầu môi trường

Để chạy dự án ở môi trường phát triển local, máy cần cài đặt sẵn:

- **Node.js** (khuyến nghị bản LTS trở lên) và **npm**
- **Git**
- **Docker Desktop** (đã bật Docker Engine / daemon)
- **Docker Compose** (đi kèm Docker Desktop dưới dạng `docker compose`)

Kiểm tra nhanh phiên bản trên terminal:

```bash
node -v
npm -v
git --version
docker --version
docker compose version
```

---

## 2. Cấu trúc dự án

```text
notification-system/
├── frontend/             # Admin Client (ReactJS + Vite + Bootstrap)
├── backend/              # Campaign API (Node.js + Express.js)
├── worker/               # Notification Workers xử lý job từ RabbitMQ
├── database/
│   ├── migrations/       # Các script khởi tạo & cập nhật schema MySQL
│   └── seeds/            # Dữ liệu mẫu cho môi trường phát triển
├── docs/                 # Tài liệu thiết kế và đặc tả hệ thống
├── docker-compose.yml    # Khai báo hạ tầng MySQL 8.4, RabbitMQ 4, Mailpit
├── .env.example          # Mẫu biến môi trường cho local dev
├── .gitignore            # Loại trừ node_modules, .env, dist, logs và dữ liệu nhạy cảm
└── README.md             # Hướng dẫn thiết lập và vận hành
```

---

## 3. Cách khởi động Docker Compose

Di chuyển vào thư mục `notification-system/`:

```bash
cd notification-system
```

### Bước 1: Tạo file `.env` từ `.env.example`

- **Windows (PowerShell):**
  ```powershell
  Copy-Item .env.example .env
  ```
- **Linux / macOS / Git Bash:**
  ```bash
  cp .env.example .env
  ```

> **Lưu ý bảo mật:** Các mật khẩu trong `.env.example` chỉ dùng cho môi trường phát triển trên máy cá nhân (`127.0.0.1`). Không dùng mật khẩu thật và không commit file `.env` lên Git.

### Bước 2: Kiểm tra cú pháp cấu hình Docker Compose

```bash
docker compose config
```

### Bước 3: Khởi động các dịch vụ chạy nền

```bash
docker compose up -d
```

### Bước 4: Kiểm tra trạng thái và healthcheck các container

```bash
docker compose ps
```

Đợi đến khi cột `STATUS` của các dịch vụ (`notification_mysql`, `notification_rabbitmq`, `notification_mailpit`) hiển thị `(healthy)`.

---

## 4. Cách kiểm tra MySQL

- **Cổng kết nối trên máy host:** `127.0.0.1:3307` (ánh xạ vào cổng `3306` bên trong container)
- **Database mặc định:** `notification_system` (theo `MYSQL_DATABASE` trong `.env`)

Kiểm tra kết nối MySQL bên trong container bằng tài khoản ứng dụng (thay `<MYSQL_USER>` theo file `.env`, mặc định trong mẫu là `notif_user`):

```bash
docker compose exec mysql mysql -u notif_user -p notification_system
```

Hoặc kiểm tra nhanh bằng một câu lệnh SQL:

```bash
docker compose exec mysql mysql -u notif_user -p<MYSQL_PASSWORD> -e "SELECT DATABASE(), CURRENT_USER(), VERSION();" notification_system
```

Kiểm tra trạng thái healthcheck của MySQL:

```bash
docker inspect --format "{{.State.Health.Status}}" notification_mysql
```

---

## 5. Cách truy cập RabbitMQ Management

- **Cổng AMQP:** `127.0.0.1:5672`
- **Giao diện quản trị (Management UI):** [http://localhost:15672](http://localhost:15672) (hoặc `http://127.0.0.1:15672`)
- **Tài khoản đăng nhập:** Giá trị `RABBITMQ_DEFAULT_USER` và `RABBITMQ_DEFAULT_PASS` trong file `.env` (mẫu: `notif_rabbit` / `dev_rabbit_password_change_me`).

Kiểm tra trạng thái healthcheck của RabbitMQ:

```bash
docker inspect --format "{{.State.Health.Status}}" notification_rabbitmq
```

---

## 6. Cách truy cập Mailpit

Mailpit đóng vai trò SMTP server thử nghiệm để hứng toàn bộ email gửi ra trong quá trình phát triển:

- **Cổng SMTP:** `127.0.0.1:1025`
- **Giao diện web xem email:** [http://localhost:8025](http://localhost:8025) (hoặc `http://127.0.0.1:8025`)

Kiểm tra trạng thái healthcheck của Mailpit:

```bash
docker inspect --format "{{.State.Health.Status}}" notification_mailpit
```

---

## 7. Cách dừng các dịch vụ

Dừng container nhưng giữ nguyên dữ liệu trong Docker volumes (`mysql_data`, `rabbitmq_data`):

```bash
docker compose down
```

Hoặc tạm dừng mà không xóa container:

```bash
docker compose stop
```

> **Lưu ý:** Chỉ dùng `docker compose down -v` khi muốn **xóa toàn bộ dữ liệu** trong volume MySQL và RabbitMQ để khởi tạo lại từ đầu.

---

## 8. Database MySQL (Giai đoạn 2)

Database `notification_system` chạy trên **MySQL 8.4** với storage engine `InnoDB` và bộ ký tự `utf8mb4` (`utf8mb4_unicode_ci`).

### 8.1. Mô tả 6 bảng nghiệp vụ

1. **`admins`**: Lưu tài khoản quản trị viên (`id`, `name`, `email` UNIQUE, `password_hash`, `status` là `ACTIVE`/`DISABLED`, `created_at`, `updated_at`).
2. **`recipients`**: Lưu danh sách người nhận (`id`, `name`, `email` UNIQUE, `is_active`, `consent_at`, `unsubscribed_at`, `created_at`, `updated_at`), có ràng buộc `CHECK (unsubscribed_at IS NULL OR is_active = 0)` để không tự động gửi cho người đã hủy đăng ký.
3. **`campaigns`**: Lưu chiến dịch thông báo (`id`, `name`, `subject`, `content`, `status` gồm `DRAFT`/`QUEUED`/`PROCESSING`/`COMPLETED`/`COMPLETED_WITH_ERRORS`/`CANCELLED`, `created_by` FK → `admins.id`, `started_at`, `finished_at`, `created_at`, `updated_at`).
4. **`deliveries`**: Mỗi bản ghi ứng với 1 Job gửi cho 1 người nhận trong 1 chiến dịch (`id`, `campaign_id`, `recipient_id`, snapshot `recipient_name`/`recipient_email`, `status` là `PENDING`/`PROCESSING`/`SENT`/`FAILED`, `attempt_count`, `retry_count`, `max_retries`, `error_message`, `available_at`, `locked_at`, `locked_by`, `sent_at`, `created_at`, `updated_at`). Có `UNIQUE(campaign_id, recipient_id)` và index cho `campaign_id`, `recipient_id`, `status`, `available_at`.
5. **`delivery_attempts`**: Lưu lịch sử từng lần Worker thử gửi (`id`, `delivery_id`, `attempt_number`, `status` là `SENT`/`FAILED`, `error_message`, `provider_message_id`, `started_at`, `finished_at`, `created_at`). Có `UNIQUE(delivery_id, attempt_number)`.
6. **`outbox_events`**: Áp dụng Outbox Pattern để Publisher đẩy sự kiện vào RabbitMQ an toàn (`id`, `delivery_id`, `event_type`, `event_key` UNIQUE, `payload` kiểu `JSON`, `status` là `PENDING`/`PROCESSING`/`PUBLISHED`/`FAILED`, `attempts`, `available_at`, `locked_at`, `locked_by`, `published_at`, `last_error`, `created_at`, `updated_at`), có index tối ưu cho truy vấn đồng thời các sự kiện `PENDING`.

### 8.2. Mối quan hệ giữa các bảng

```text
admins (1) ──────────< (N) campaigns
campaigns (1) ───────< (N) deliveries >─────── (1) recipients
deliveries (1) ──────< (N) delivery_attempts
deliveries (1) ──────< (N) outbox_events
```

- Một quản trị viên (`admins`) có thể tạo nhiều chiến dịch (`campaigns.created_by → admins.id`).
- Một chiến dịch (`campaigns`) có nhiều Job gửi (`deliveries.campaign_id → campaigns.id`) và một người nhận (`recipients`) có thể xuất hiện ở nhiều chiến dịch (`deliveries.recipient_id → recipients.id`), nhưng tối đa **1 Job / người nhận / chiến dịch** nhờ `UNIQUE(campaign_id, recipient_id)`.
- Một Job gửi (`deliveries`) có nhiều lần thử gửi (`delivery_attempts.delivery_id → deliveries.id`) và nhiều sự kiện outbox (`outbox_events.delivery_id → deliveries.id`).

### 8.3. Cách chạy migration

- **Windows (PowerShell):**
  ```powershell
  Get-Content -Raw -Encoding UTF8 .\database\migrations\001_initial_schema.sql | docker compose exec -T mysql sh -lc 'MYSQL_PWD="$MYSQL_PASSWORD" mysql --default-character-set=utf8mb4 -u"$MYSQL_USER" "$MYSQL_DATABASE"'
  ```
- **Linux / macOS / Git Bash:**
  ```bash
  docker compose exec -T mysql sh -lc 'MYSQL_PWD="$MYSQL_PASSWORD" mysql --default-character-set=utf8mb4 -u"$MYSQL_USER" "$MYSQL_DATABASE"' < database/migrations/001_initial_schema.sql
  ```

### 8.4. Cách chạy seed dữ liệu mẫu

File `database/seeds/001_dev_seed.sql` sử dụng `INSERT IGNORE` trên khóa `UNIQUE(email)` nên có thể chạy lặp lại an toàn mà không sinh bản ghi trùng:

- **Windows (PowerShell):**
  ```powershell
  Get-Content -Raw -Encoding UTF8 .\database\seeds\001_dev_seed.sql | docker compose exec -T mysql sh -lc 'MYSQL_PWD="$MYSQL_PASSWORD" mysql --default-character-set=utf8mb4 -u"$MYSQL_USER" "$MYSQL_DATABASE"'
  ```
- **Linux / macOS / Git Bash:**
  ```bash
  docker compose exec -T mysql sh -lc 'MYSQL_PWD="$MYSQL_PASSWORD" mysql --default-character-set=utf8mb4 -u"$MYSQL_USER" "$MYSQL_DATABASE"' < database/seeds/001_dev_seed.sql
  ```

### 8.5. Cách kiểm tra dữ liệu và ràng buộc

Kiểm tra nhanh danh sách bảng, phiên bản migration và dữ liệu `recipients`:

```powershell
"SHOW TABLES; SELECT * FROM schema_migrations; SELECT * FROM recipients;" | docker compose exec -T mysql sh -lc 'MYSQL_PWD="$MYSQL_PASSWORD" mysql --default-character-set=utf8mb4 -u"$MYSQL_USER" "$MYSQL_DATABASE"'
```

Chạy script kiểm thử cấu trúc và ràng buộc (tự động `ROLLBACK` để không làm thay đổi dữ liệu):

```powershell
Get-Content -Raw -Encoding UTF8 .\database\migrations\verify_database.sql | docker compose exec -T mysql sh -lc 'MYSQL_PWD="$MYSQL_PASSWORD" mysql --default-character-set=utf8mb4 -u"$MYSQL_USER" "$MYSQL_DATABASE"'
```

### 8.6. Cách quản lý phiên bản Database

- Bảng `schema_migrations` lưu lịch sử các bản migration đã áp dụng (`version`, `description`, `applied_at`).
- Các file migration trong `database/migrations/` được đặt tên theo số thứ tự tăng dần (`001_initial_schema.sql`, `002_...sql`, ...).
- Trước khi áp dụng migration mới, kiểm tra bảng `schema_migrations` để chắc chắn phiên bản đó chưa chạy; mỗi file migration chỉ tạo/cập nhật schema theo hướng tăng tiến và ghi nhận vào `schema_migrations`, tránh chạy lặp gây sai lệch dữ liệu.

---

## 9. Backend Campaign API (Giai đoạn 3)

Backend được xây dựng bằng **Node.js (ES Modules) + Express.js**, kết nối MySQL 8.4 qua `mysql2/promise` connection pool và sử dụng Outbox Pattern trong MySQL (chưa tích hợp RabbitMQ Publisher, Worker hoặc Frontend).

### 9.1. Cài đặt dependencies

```powershell
cd backend
npm install
```

### 9.2. Cấu hình môi trường

Backend đọc biến môi trường từ file `.env` ở thư mục gốc `notification-system/.env` (tham khảo mẫu trong `.env.example`). Trước khi chạy `npm start` hoặc `npm run dev`, hãy đảm bảo `.env` có thêm các biến cho Backend API:

```dotenv
NODE_ENV=development
PORT=3000
DB_HOST=127.0.0.1
DB_PORT=3307
CORS_ORIGIN=http://localhost:5173
JWT_SECRET=<chuoi_bi_mat_it_nhat_32_ky_tu>
JWT_EXPIRES_IN=8h
```

> **Lưu ý:** Giữ nguyên `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD` đã dùng cho Docker Compose; Backend tự đọc các biến này để kết nối MySQL trên `127.0.0.1:3307`.

### 9.3. Tạo tài khoản Admin đầu tiên

Hệ thống không tạo tài khoản admin mặc định. Chạy lệnh sau trong `backend/` để tạo admin mới (mật khẩu được nhập ẩn và băm bằng `bcryptjs`):

```powershell
cd backend
npm run admin:create
```

### 9.4. Chạy Backend Campaign API

Đảm bảo container MySQL đang chạy và `healthy`, sau đó chạy trong `backend/`:

```powershell
# Chế độ phát triển (tự restart khi sửa file)
npm run dev

# Hoặc chạy tiêu chuẩn
npm start
```

Server kiểm tra kết nối MySQL trước khi lắng nghe tại `http://127.0.0.1:3000`.

### 9.5. Danh sách API hiện có

| Nhóm | Method & Endpoint | Xác thực | Mô tả |
| :--- | :--- | :---: | :--- |
| **Health** | `GET /api/health` | Công khai | Trạng thái tiến trình API |
| **Health** | `GET /api/health/ready` | Công khai | Kiểm tra kết nối thực tế tới MySQL 8.4 |
| **Auth** | `POST /api/auth/login` | Công khai (Rate limit) | Đăng nhập admin (`ACTIVE`), trả JWT |
| **Auth** | `GET /api/auth/me` | Bearer JWT | Lấy thông tin admin đang đăng nhập |
| **Recipients** | `GET /api/recipients` | Bearer JWT | Danh sách người nhận (phân trang, tìm kiếm, lọc) |
| **Recipients** | `POST /api/recipients` | Bearer JWT | Thêm người nhận mới (chặn trùng email) |
| **Recipients** | `PUT /api/recipients/:id` | Bearer JWT | Cập nhật thông tin / trạng thái người nhận |
| **Recipients** | `POST /api/recipients/import` | Bearer JWT | Nhập CSV (`multipart/form-data`, field `file`, giới hạn 2MB) |
| **Campaigns** | `POST /api/campaigns` | Bearer JWT | Tạo chiến dịch `DRAFT` + sinh `deliveries` `PENDING` trong transaction |
| **Campaigns** | `GET /api/campaigns` | Bearer JWT | Danh sách chiến dịch kèm thống kê trạng thái |
| **Campaigns** | `GET /api/campaigns/:id` | Bearer JWT | Chi tiết chiến dịch, người tạo, thống kê & tỷ lệ thành công |
| **Campaigns** | `POST /api/campaigns/:id/start` | Bearer JWT | Khởi chạy `DRAFT → QUEUED` + tạo `outbox_events` (`HTTP 202`) |
| **Deliveries** | `GET /api/campaigns/:id/deliveries` | Bearer JWT | Tra cứu danh sách Job theo chiến dịch (lọc trạng thái, tìm email) |
| **Deliveries** | `POST /api/campaigns/:id/retry-failed` | Bearer JWT | Chuyển các Job `FAILED → PENDING` và sinh `outbox_events` mới |

### 9.6. Hướng dẫn kiểm thử nhanh bằng Postman

1. Gọi `GET http://127.0.0.1:3000/api/health/ready` để xác nhận API và MySQL sẵn sàng.
2. Gọi `POST http://127.0.0.1:3000/api/auth/login` với JSON `{"email":"...","password":"..."}`, sao chép `data.access_token`.
3. Ở các request tiếp theo, mở tab **Authorization → Type: Bearer Token** và dán `access_token`.
4. Kiểm thử luồng chính:
   - `GET /api/recipients` (xem 6 người nhận mẫu) hoặc `POST /api/recipients/import` (chọn file CSV tại **Body → form-data**, key `file` kiểu `File`).
   - `POST /api/campaigns` với `recipient_ids` gồm các người nhận đủ điều kiện (`is_active = 1`, `consent_at != null`, `unsubscribed_at = null`).
   - `POST /api/campaigns/:id/start` → nhận `202 Accepted` và kiểm tra bảng `outbox_events` trong MySQL.
   - `GET /api/campaigns/:id` và `GET /api/campaigns/:id/deliveries` để xem thống kê và chi tiết từng Job.

### 9.7. Chạy bộ kiểm thử tự động

Bộ kiểm thử sử dụng Node.js Test Runner + Supertest kết nối MySQL 8.4.13 và RabbitMQ 4 thực tế (tự tạo dữ liệu test riêng và dọn dẹp sạch sau khi chạy, không ảnh hưởng dữ liệu mẫu):

```powershell
cd backend
npm test
```

---

## 10. RabbitMQ Outbox Publisher (Giai đoạn 4)

Outbox Publisher chạy như một **tiến trình OS độc lập** với Campaign API, đọc các bản ghi `outbox_events` có `status = 'PENDING'` từ MySQL và đẩy sang **RabbitMQ 4** theo mẫu Outbox Pattern.

### 10.1. Topology RabbitMQ 4

- **Exchange chính:** `notification.exchange` (`direct`, `durable: true`)
- **Routing key chính:** `notification.send`
- **Queue chính:** `notification.send.queue` (Classic Durable Queue, gắn Dead Letter Exchange `notification.dlx`)
- **Dead Letter Exchange & Queue (chuẩn bị cho Worker Giai đoạn 5):** `notification.dlx` (`direct`, `durable: true`) → `notification.send.dlq` (`durable: true`)

### 10.2. Đặc điểm đảm bảo tin cậy

- **Payload tối giản:** Chỉ gửi đúng `{ "schema_version": 1, "delivery_id": ..., "campaign_id": ... }` (không chứa thông tin người nhận hay nội dung chiến dịch).
- **Chống xử lý trùng:** Claim bằng `SELECT ... FOR UPDATE SKIP LOCKED` kèm **fencing token** duy nhất (`locked_by`) cho mỗi lượt claim; mọi cập nhật trạng thái đều kiểm tra khớp `id`, `status = 'PROCESSING'` và `locked_by`.
- **Publisher Confirm & `mandatory = true`:** Sử dụng `ConfirmChannel`, message đánh dấu `persistent: true`, `messageId = event_key`, và theo dõi đồng thời `basic.ack` lẫn `basic.return` (unroutable).
- **Retry, Backoff & Stale Lock Recovery:** Tự động retry với exponential backoff khi publish lỗi (tối đa `OUTBOX_MAX_ATTEMPTS`, vượt ngưỡng chuyển `FAILED` và giữ lại `last_error`); định kỳ thu hồi các bản ghi `PROCESSING` bị treo quá `OUTBOX_LOCK_TIMEOUT_SECONDS` theo nguyên tắc At-least-once.

### 10.3. Chạy Outbox Publisher độc lập

Đảm bảo cả container `notification_mysql` và `notification_rabbitmq` đang `healthy`, sau đó mở terminal riêng trong thư mục `backend/`:

```powershell
cd backend
npm run publisher:start
```

Hoặc chế độ phát triển:

```powershell
cd backend
npm run publisher:dev
```

Kiểm tra Exchange & Queue trực tiếp trên RabbitMQ (trong `notification-system/`):

```powershell
docker compose exec rabbitmq rabbitmqctl list_exchanges name type durable
docker compose exec rabbitmq rabbitmqctl list_queues name type durable messages arguments
```

---

## 11. Notification Workers (Giai đoạn 5)

Notification Worker chạy độc lập trong thư mục `worker/`, nhận Job từ `notification.send.queue`, gửi email qua **Mailpit SMTP (`127.0.0.1:1025`)**, ghi nhận `delivery_attempts`, cập nhật `deliveries` (`SENT`/`FAILED`) và đồng bộ trạng thái `campaigns`.

### 11.1. Cài đặt dependencies cho Worker

```powershell
cd worker
npm install
```

Worker đọc cấu hình từ file `.env` gốc `notification-system/.env` (không tạo `worker/.env`, xem các biến mẫu `SMTP_*` và `WORKER_*` trong `.env.example`).

### 11.2. Chạy một hoặc nhiều Worker song song

Mỗi Worker là một tiến trình OS độc lập (có thể mở nhiều terminal chạy song song để xử lý đồng thời):

```powershell
# Terminal Worker 1
cd worker
$env:WORKER_ID="worker-1"
npm start

# Terminal Worker 2 (tùy chọn)
cd worker
$env:WORKER_ID="worker-2"
npm start
```

### 11.3. Cơ chế an toàn & Retry

- **Claim & Locking:** Dùng `SELECT ... FOR UPDATE` + fencing token `locked_by`, kiểm tra trạng thái `SENT`, `CANCELLED` và điều kiện người nhận trước khi gửi.
- **Auto Retry qua Outbox:** Khi gặp lỗi SMTP tạm thời và `retry_count < max_retries` (mặc định `3`), Worker ghi `delivery_attempts(FAILED)`, đưa `deliveries` về `PENDING` (`retry_count + 1`, `available_at` theo exponential backoff) và tạo `outbox_events` mới trong cùng transaction rồi `ACK` message cũ để Outbox Publisher phát lại.
- **Dead Letter Queue (`notification.send.dlq`):** Message sai schema, không tìm thấy Delivery, hoặc Delivery hết lượt Retry (sau khi đã lưu `FAILED` vào MySQL) được `nack(false)` để chuyển vào DLQ.
- **Circuit Breaker / Pause:** Khi SMTP gặp lỗi cấu hình (`EAUTH`) hoặc mất kết nối diện rộng, Worker tạm dừng consume (không đánh dấu `FAILED` hàng loạt).
- **Giới hạn SMTP:** Giao thức SMTP không hỗ trợ 2PC hay idempotency key với MySQL nên hệ thống bảo đảm **At-least-once** (không tuyên bố Exactly-once khi SMTP gửi xong nhưng Worker crash trước khi commit DB).

### 11.4. Chạy kiểm thử Worker

```powershell
cd worker
npm test
```

Xem email đã gửi thực tế trên giao diện Mailpit tại [http://localhost:8025](http://localhost:8025).

---

## 12. Frontend Admin Client (Giai đoạn 6)

Giao diện quản trị xây dựng bằng **ReactJS + Vite + Bootstrap 5 + React Router + Axios + Chart.js** trong thư mục `frontend/`, kết nối tới Backend Campaign API tại `http://localhost:3000/api`.

### 12.1. Cài đặt và cấu hình

```powershell
cd frontend
npm install
```

Biến môi trường mẫu nằm trong `frontend/.env.example` (`VITE_API_BASE_URL=http://localhost:3000/api`, giá trị mặc định đã trỏ sẵn tới Backend local).

### 12.2. Chạy toàn bộ hệ thống trên máy local

Mở 4 terminal riêng biệt trong `notification-system/` (sau khi đã `docker compose up -d`):

1. **Terminal 1 – Campaign API (`http://127.0.0.1:3000`):**
   ```powershell
   cd backend && npm start
   ```
2. **Terminal 2 – Outbox Publisher:**
   ```powershell
   cd backend && npm run publisher:start
   ```
3. **Terminal 3 – Notification Worker (có thể mở thêm terminal chạy nhiều Worker):**
   ```powershell
   cd worker && npm start
   ```
4. **Terminal 4 – Admin Client (`http://localhost:5173`):**
   ```powershell
   cd frontend && npm run dev
   ```

### 12.3. Kiểm thử & Build Frontend

```powershell
cd frontend
npm test
npm run build
```
