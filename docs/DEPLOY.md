# Hướng dẫn deploy

Ứng dụng cần một tiến trình Node.js dài hạn có `ffprobe` (validation), ổ đĩa cho SQLite, file tạm và (backend `local`) cho video. **Khuyến nghị AWS Lightsail theo [LIGHTSAIL.md](LIGHTSAIL.md)** (hướng dẫn từng lệnh). Tài liệu này là phần chung cho VPS/Docker bất kỳ. Vercel/serverless không phù hợp.

## 1. Chuẩn bị

- Domain HTTPS (Cloudflare proxy + origin cert, hoặc Caddy/Traefik với Let's Encrypt). Safari **chỉ** mở camera trên HTTPS.
- Backend `local`: ổ đĩa đủ lớn cho video (≈ 2.7 GB / 30 phút @ 12 Mbps). Backend `s3`: bucket + token + CORS theo [R2-SETUP.md](R2-SETUP.md), [CORS.md](CORS.md).
- `.env` từ `.env.example`:

| Biến | Bắt buộc | Ghi chú |
| --- | --- | --- |
| `STORAGE_BACKEND` | | `local` (mặc định) hoặc `s3` |
| `VIDEO_STORAGE_DIR` | local | thư mục video, nên là ổ riêng (`/mnt/videos`) |
| `DISK_RESERVE_BYTES` | | ngưỡng đĩa trống tối thiểu, mặc định 2 GiB |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | s3 | |
| `R2_ACCOUNT_ID` hoặc `R2_ENDPOINT` | s3 | R2 account id, hoặc endpoint S3 khác |
| `R2_REGION` | | `auto` (R2) hoặc region AWS |
| `R2_BIND_PART_SIZE` | | `true` mặc định |
| `R2_FORCE_PATH_STYLE` | | `true` cho MinIO/mock |
| `SESSION_SECRET` | ✔ | ≥ 32 ký tự, `openssl rand -hex 32` |
| `SESSION_TTL_HOURS` | | 2160 (90 ngày, tự gia hạn khi còn dùng) |
| `APP_ORIGIN` | ✔ | `https://camera.example.com` |
| `DATABASE_PATH` | | `/app/data/cloud-camera.db` trong Docker |
| `MAX_RECORDING_BYTES` | | mặc định 12 GiB |
| `MAX_ACTIVE_RECORDINGS_PER_USER` | | 3 |
| `FFPROBE_PATH` | | `ffprobe` |
| `VALIDATION_MODE` | | `download` (file tạm) hoặc `url` |
| `VALIDATION_TMP_DIR` | | cần đủ chỗ cho 1 file lớn nhất (≈ 2.7 GB/30 phút @ 12 Mbps) |
| `VALIDATION_AUTO` | | `true` |

## 2. Docker

```bash
docker compose build
docker compose up -d
docker compose ps                                   # healthy
# CLI bundle sẵn trong image: user:create | cleanup:multipart | validate | migrate
docker compose exec -e CC_USER_PASSWORD='mat-khau-dai' app cloud-camera user:create tenuser
docker compose exec -T app cloud-camera cleanup:multipart --older-than-hours 24
```

Reverse proxy (ví dụ Caddy):

```
camera.example.com {
  reverse_proxy app:3000 {
    flush_interval -1
  }
  request_body { max_size 32MB }   # backend local: mỗi part 8 MiB đi qua server; backend s3 chỉ có JSON
}
```

Nginx: xem khối cấu hình trong LIGHTSAIL.md (`client_max_body_size 32m`, `proxy_request_buffering off`).

Nếu dùng Cloudflare proxy trước origin: bật **WebSockets không cần**, nhưng cần tắt cache cho `/api/*` (đã có `Cache-Control: no-store`).

## 3. Không Docker (PM2)

```bash
sudo apt-get install -y ffmpeg
npm ci && npm run build
NODE_ENV=production npm run db:migrate
pm2 start npm --name cloud-camera -- start
```

## 4. Vận hành

- **Dọn multipart bỏ dở:** cron mỗi giờ `npm run cleanup:multipart -- --older-than-hours 24` (local: xoá thư mục `uploads/<id>`; s3: AbortMultipartUpload) + lifecycle rule nếu dùng R2.
- **Validate lại thủ công:** `npm run validate -- <recordingId>`.
- **Backup:** file SQLite tại `DATABASE_PATH` (dùng `sqlite3 .backup` hoặc copy khi WAL checkpoint).
- **Log:** server chỉ log thông điệp ngắn, không log URL ký/secret. Theo dõi `[validate]` để biết kết quả ffprobe.
- **Đa instance:** chuyển DB sang Postgres, rate limit sang Redis, validation sang worker riêng (xem ARCHITECTURE.md).

## 5. Checklist bảo mật trước khi mở cho người dùng

- [ ] `APP_ORIGIN` là HTTPS và trùng domain thật.
- [ ] `SESSION_SECRET` ngẫu nhiên, không dùng giá trị mẫu.
- [ ] Backend s3: bucket private, CORS chỉ có origin thật, token giới hạn đúng bucket. Backend local: thư mục video chỉ user chạy app đọc/ghi được, cổng 3000 không mở ra ngoài.
- [ ] `.env` không nằm trong git/image (đã có `.gitignore`, `.dockerignore`).
- [ ] Lifecycle rule abort multipart đã bật.
- [ ] Tài khoản người dùng tạo bằng `user:create`, mật khẩu ≥ 4 ký tự (không yêu cầu hoa/thường/số/ký tự đặc biệt). Tài khoản khách tạo ở /admin › Người dùng hoặc `user:create <tên> --guest`, mật khẩu ≥ 3 ký tự.
