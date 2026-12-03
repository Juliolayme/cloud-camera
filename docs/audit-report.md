# Audit report — repository trước khi thêm Native iOS

Ngày audit: 2026-12-03. Phạm vi: toàn bộ repo `cloud-camera` (nhánh `claude/sleepy-knuth-lmm2k3`).

## 1. Hiện trạng

| Thành phần | Có sẵn | Ghi chú |
|---|---|---|
| Web camera (Safari PWA) | ✅ `components/RecorderScreen.tsx`, `lib/client/*` | MediaRecorder + multipart upload; đã e2e trên Chromium, **chưa** test iPhone thật |
| Backend API | ✅ Next.js 16 App Router, `app/api/**` | auth cookie, recordings, multipart (create/sign/list/complete/abort/part PUT), download Range, validate, storage, net-test, admin |
| Auth | ✅ `lib/server/auth.ts` | scrypt, session token HMAC-hash, cookie HttpOnly/SameSite=Strict, Origin check, rate limit. **Chỉ cookie** — chưa có bearer/refresh token cho app native |
| DB | ✅ SQLite (better-sqlite3, WAL) | `users`, `auth_sessions`, `recordings`, `recording_parts`, `audit_logs`. Schema áp bằng `CREATE TABLE IF NOT EXISTS` khi mở DB; lệnh `migrate` |
| Storage | ✅ `lib/server/storage/{local,s3}.ts` | `local` (đĩa VPS) và `s3` (S3-compatible: R2/AWS/Lightsail Object Storage). Multipart + presigned part. **Chưa có** presigned PUT đơn cho object nhỏ, chưa có segment |
| Validation | ✅ `lib/server/validation/*` | ffprobe đếm packet, verdict PASS_1080P_60/30, BELOW_TARGET, VALIDATION_FAILED; queue trong process |
| Admin web | ✅ `/admin` | overview, video mọi người, users (khoá/role), audit log. **Chưa có** devices, live monitor |
| Deploy | ✅ Dockerfile multi-stage + compose, Caddy HTTPS trên Lightsail (`docs/LIGHTSAIL.md`) | ffmpeg/ffprobe có trong image |
| Operator CLI | ✅ `dist/cli.cjs` (esbuild) | user:create/password/list, cleanup:multipart, validate, migrate |
| Tests | ✅ 29 unit (vitest), e2e Playwright (local + mock S3) | |
| iOS native | ❌ | chưa có gì |

## 2. Tái sử dụng cho hệ thống native

Giữ nguyên và mở rộng, **không viết lại**:

- Backend Next.js tại gốc repo tiếp tục là backend + admin web (spec §8 cho phép Next API; §1.3 "không viết lại nếu không cần"). Không tách thành `backend/` và `admin-web/` vì sẽ phá Dockerfile/compose/Caddy đang chạy trên Lightsail; cấu trúc deliverable §18 được ánh xạ: `backend/` + `admin-web/` = gốc repo, `ios/` = thư mục mới, `infra/` = `Dockerfile`, `docker-compose.yml`, `Caddyfile` trong `docs/LIGHTSAIL.md`.
- Auth: giữ scrypt + bảng users; thêm bearer access token + refresh token rotation cho app (ADR-0003). Web vẫn dùng cookie.
- Storage abstraction: thêm `putObjectTarget()` (presigned PUT đơn cho segment) và `getObjectRange()`; giữ multipart cho web.
- Validation ffprobe dùng lại nguyên vẹn cho file MP4 cuối.
- Admin: thêm tab Thiết bị và Live monitor.
- SQLite giữ nguyên (5–20 người; ADR-0005), không chuyển Postgres.

## 3. Điểm chưa biết / giả định (cần người dùng xác nhận hoặc test)

1. **Lightsail Object Storage**: endpoint `https://s3.<region>.amazonaws.com`, bucket private, presigned PUT/GET hoạt động với SDK v3. Multipart không cần cho segment (≤ ~100 MB < 5 GB PUT). Phải integration-test với bucket staging; ở môi trường này không có bucket thật, chỉ có mock S3 trong `tests/mock-s3`.
2. **iPhone 11/12 + iOS 17/18**: format 1920×1080@60 tồn tại trên cả hai máy (camera sau wide). Giữ 60 fps suốt 30–60 phút phụ thuộc nhiệt; chưa đo.
3. **AVAssetWriter chế độ HLS fMP4 với capture realtime** (ADR-0001): Apple hỗ trợ từ iOS 14; chưa chạy trên máy thật ở đây.
4. **Background URLSession**: upload file segment đã đóng khi app ra nền; iOS có thể trì hoãn khi pin thấp/Low Power Mode. Chưa đo.
5. Không có macOS/Xcode trong môi trường này: source Swift chưa được compile. Lệnh build ghi trong `docs/testflight-release.md`.
6. Credential: không có secret nào trong repo; `.env.example` là mẫu.

## 4. Rủi ro đã thấy trong code hiện tại (không chặn, nên biết)

- Validation queue và rate limit nằm trong RAM của 1 process: đủ cho 1 container, không scale ngang.
- SQLite 1 file: backup bằng copy khi WAL checkpoint (ghi trong `docs/deployment.md`).
- `auth_sessions` chưa có cột device → thêm trong phase 2.
