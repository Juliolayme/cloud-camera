# Hướng dẫn deploy

Ứng dụng cần một tiến trình Node.js dài hạn có `ffprobe` (validation), ổ đĩa cho SQLite và file tạm. Vì vậy **khuyến nghị Docker trên VPS** (hoặc Fly.io/Railway/Render với volume). Vercel/serverless không phù hợp cho validation ffprobe và SQLite.

## 1. Chuẩn bị

- Domain HTTPS (Cloudflare proxy + origin cert, hoặc Caddy/Traefik với Let's Encrypt). Safari **chỉ** mở camera trên HTTPS.
- R2 bucket + token + CORS: [R2-SETUP.md](R2-SETUP.md), [CORS.md](CORS.md).
- `.env` từ `.env.example`:

| Biến | Bắt buộc | Ghi chú |
| --- | --- | --- |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | ✔ | |
| `R2_ENDPOINT` | | override endpoint |
| `R2_BIND_PART_SIZE` | | `true` mặc định |
| `R2_FORCE_PATH_STYLE` | | `true` cho MinIO/mock |
| `SESSION_SECRET` | ✔ | ≥ 32 ký tự, `openssl rand -hex 32` |
| `SESSION_TTL_HOURS` | | 168 |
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
docker compose exec app node -e "process.exit(0)"   # kiểm tra container chạy
docker compose exec -e CC_USER_PASSWORD='mat-khau-dai' app node node_modules/tsx/dist/cli.mjs --conditions=react-server scripts/create-user.ts tenuser
```

Reverse proxy (ví dụ Caddy):

```
camera.example.com {
  reverse_proxy app:3000
  request_body { max_size 2MB }   # API chỉ nhận JSON; video không đi qua server
}
```

Nếu dùng Cloudflare proxy trước origin: bật **WebSockets không cần**, nhưng cần tắt cache cho `/api/*` (đã có `Cache-Control: no-store`).

## 3. Không Docker (PM2)

```bash
sudo apt-get install -y ffmpeg
npm ci && npm run build
NODE_ENV=production npm run db:migrate
pm2 start npm --name cloud-camera -- start
```

## 4. Vận hành

- **Dọn multipart bỏ dở:** cron mỗi giờ `npm run cleanup:multipart -- --older-than-hours 24` + lifecycle rule trên R2.
- **Validate lại thủ công:** `npm run validate -- <recordingId>`.
- **Backup:** file SQLite tại `DATABASE_PATH` (dùng `sqlite3 .backup` hoặc copy khi WAL checkpoint).
- **Log:** server chỉ log thông điệp ngắn, không log URL ký/secret. Theo dõi `[validate]` để biết kết quả ffprobe.
- **Đa instance:** chuyển DB sang Postgres, rate limit sang Redis, validation sang worker riêng (xem ARCHITECTURE.md).

## 5. Checklist bảo mật trước khi mở cho người dùng

- [ ] `APP_ORIGIN` là HTTPS và trùng domain thật.
- [ ] `SESSION_SECRET` ngẫu nhiên, không dùng giá trị mẫu.
- [ ] Bucket private, CORS chỉ có origin thật.
- [ ] Token R2 giới hạn đúng bucket, chỉ Object Read & Write.
- [ ] `.env` không nằm trong git/image (đã có `.gitignore`, `.dockerignore`).
- [ ] Lifecycle rule abort multipart đã bật.
- [ ] Tài khoản người dùng tạo bằng `user:create`, mật khẩu ≥ 10 ký tự.
