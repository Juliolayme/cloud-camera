# Cloud Camera — quay video trên Safari iPhone, upload trực tiếp lên Cloudflare R2

Web app (Next.js 16 + TypeScript) chạy trên Safari iPhone 11/12 (và trình duyệt khác), quay video với **mục tiêu** 1920×1080 @ 60 fps, bitrate 10–12 Mbps, trong 30–60 phút, và **upload theo luồng** (multipart) lên bucket R2 private trong lúc đang quay. Không cần cài app native, không giữ toàn bộ video trên máy.

> **Lưu ý trung thực:** 1080p/60 là *yêu cầu*, không phải cam kết. Ứng dụng đo và hiển thị tách biệt 4 chỉ số FPS (yêu cầu / track / preview / file) và chỉ kết luận đạt 60 fps khi **ffprobe trên server** đếm được frame trong file đã upload. Chi tiết tại [docs/LIMITATIONS.md](docs/LIMITATIONS.md) và [docs/STATUS.md](docs/STATUS.md).

## Tính năng

- Camera sau mặc định, đổi camera trước/sau, chọn chế độ chất lượng (1080p60, 1080p30, 720p60, 720p30).
- Bậc thang constraint rõ ràng (exact → ideal → 30 fps → bất kỳ), hiển thị `getSettings()` / `getCapabilities()` thực tế.
- MediaRecorder với MIME type phát hiện bằng `isTypeSupported()` (Safari: MP4/H.264+AAC), bitrate cấu hình.
- Upload engine: bounded queue, part 8–16 MiB (mặc định 12 MiB), 1–2 upload đồng thời, backpressure 3 mức (cảnh báo → tự pause recorder → dừng an toàn), retry với exponential backoff + jitter, xử lý offline/online, phục hồi phiên multipart khi reload trang.
- Backend: presigned URL hết hạn 15 phút, multipart create/sign/list/complete/abort, đối chiếu part với R2 trước khi complete, kiểm tra ownership, rate limit, auth session cookie thật (scrypt + HttpOnly cookie), không bao giờ đưa secret R2 xuống client.
- Validation sau upload bằng **ffprobe**: đếm packet, phân tích khoảng cách timestamp, phân biệt `avg_frame_rate` / `r_frame_rate`, kết luận `PASS_1080P_60 | PASS_1080P_30 | BELOW_TARGET | VALIDATION_FAILED`.
- UI mobile-first cho Safari iPhone, hiển thị trạng thái mạng/cloud/hàng đợi/tốc độ, không có progress bar giả.
- Script dọn multipart bỏ dở, script validate thủ công, script tạo user.

## Cấu trúc

```
app/                      Next.js App Router (trang + API routes)
  api/auth/*              login / logout / me
  api/recordings/*        create, [id]/multipart/{create,sign-part,list-parts,complete,abort}, status, download, validate
components/               RecorderScreen, RecordingsList, ValidationBadge
lib/client/               camera-engine, recorder-engine, upload-engine, part-assembler, pressure, backoff, session-store, recorder-controller
lib/server/               env, db (SQLite), auth, r2, recordings-repo, rate-limit, api helpers, validation/{ffprobe,classify,run,queue}
lib/shared/               constants, types (dùng chung client/server)
scripts/                  migrate, create-user, cleanup-multipart, validate-recording
tests/                    unit tests (vitest), mock S3, e2e Playwright (Chromium camera giả)
docs/                     tài liệu (kiến trúc, R2, CORS, deploy, test iPhone, test cases, giới hạn, chi phí, trạng thái)
```

## Chạy nhanh (local)

Yêu cầu: Node 20.9+ (khuyến nghị 22), `ffprobe` (gói ffmpeg) trên server, tài khoản Cloudflare R2.

```bash
npm ci
cp .env.example .env   # điền R2_*, SESSION_SECRET (openssl rand -hex 32), APP_ORIGIN
npm run db:migrate
CC_USER_PASSWORD='mat-khau-dai-hon-10-ky-tu' npm run user:create -- tenuser
npm run dev
```

Safari iPhone **bắt buộc HTTPS** để mở camera. Khi test local hãy dùng tunnel HTTPS (Cloudflare Tunnel, ngrok, Tailscale Funnel…) và đặt `APP_ORIGIN` đúng origin HTTPS đó. Xem [docs/IPHONE-TEST.md](docs/IPHONE-TEST.md).

## Kiểm tra chất lượng mã

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

End-to-end trên Chromium (camera giả + mock S3 + ffprobe), không cần tài khoản R2:

```bash
node tests/e2e/run-e2e.mjs 60
```

## Tài liệu

| Tài liệu | Nội dung |
| --- | --- |
| [docs/AUDIT.md](docs/AUDIT.md) | Giai đoạn 1: kết quả audit repository |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Kiến trúc, luồng dữ liệu, state machine, schema DB |
| [docs/R2-SETUP.md](docs/R2-SETUP.md) | Tạo bucket R2, API token, lifecycle cleanup multipart |
| [docs/CORS.md](docs/CORS.md) | Cấu hình CORS cho R2 (expose ETag) |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Deploy Docker/VPS, biến môi trường, vận hành |
| [docs/IPHONE-TEST.md](docs/IPHONE-TEST.md) | Hướng dẫn test trên iPhone 11/12 |
| [docs/TEST-CASES.md](docs/TEST-CASES.md) | 19 test case theo spec + kết quả |
| [docs/LIMITATIONS.md](docs/LIMITATIONS.md) | Báo cáo giới hạn kỹ thuật Safari/iOS |
| [docs/COST.md](docs/COST.md) | Ước tính dung lượng và chi phí R2 |
| [docs/STATUS.md](docs/STATUS.md) | Đã triển khai / chưa thể kiểm chứng |

## Giấy phép

Private — thuộc chủ sở hữu repository.
