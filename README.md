# Cloud Camera — quay video trên Safari iPhone, upload theo luồng lên server của bạn

Web app (Next.js 16 + TypeScript) chạy trên Safari iPhone 11/12 (và trình duyệt khác), quay video với **mục tiêu** 1920×1080 @ 60 fps, bitrate 10–12 Mbps, trong 30–60 phút, và **upload theo luồng** (multipart, part 8 MiB) trong lúc đang quay. Không cần cài app native, không giữ toàn bộ video trên máy.

Hai backend lưu trữ, chọn bằng `STORAGE_BACKEND`:
- **`local` (mặc định)** — video nằm trên đĩa của chính server (AWS Lightsail / VPS). iPhone PUT part thẳng vào server cùng origin, không CORS, không presigned URL. Hướng dẫn: [docs/LIGHTSAIL.md](docs/LIGHTSAIL.md).
- **`s3`** — bucket S3-compatible private (Cloudflare R2, AWS S3, Lightsail bucket) với presigned URL. Hướng dẫn: [docs/R2-SETUP.md](docs/R2-SETUP.md).

> **Lưu ý trung thực:** 1080p/60 là *yêu cầu*, không phải cam kết. Ứng dụng đo và hiển thị tách biệt 4 chỉ số FPS (yêu cầu / track / preview / file) và chỉ kết luận đạt 60 fps khi **ffprobe trên server** đếm được frame trong file đã upload. Chi tiết tại [docs/LIMITATIONS.md](docs/LIMITATIONS.md) và [docs/STATUS.md](docs/STATUS.md).

## Tính năng

- Camera sau mặc định, đổi camera trước/sau, chọn chế độ chất lượng (1080p60, 1080p30, 720p60, 720p30).
- Bậc thang constraint rõ ràng (exact → ideal → 30 fps → bất kỳ), hiển thị `getSettings()` / `getCapabilities()` thực tế.
- MediaRecorder với MIME type phát hiện bằng `isTypeSupported()` (Safari: MP4/H.264+AAC), bitrate cấu hình.
- Upload engine: bounded queue, part 8–16 MiB (mặc định 8 MiB), 1–2 upload đồng thời, backpressure 3 mức (cảnh báo → tự pause recorder → dừng an toàn), retry với exponential backoff + jitter, xử lý offline/online, phục hồi phiên multipart khi reload trang.
- Backend: multipart create/sign/list/complete/abort trên cả hai backend; local: part stream thẳng ra đĩa (hash MD5 khi ghi, ETag như S3, từ chối khi đĩa gần đầy với HTTP 507); s3: presigned URL hết hạn 15 phút, đối chiếu part với bucket trước khi complete. Kiểm tra ownership, rate limit, auth session cookie thật (scrypt + HttpOnly cookie), không bao giờ đưa secret xuống client.
- Validation sau upload bằng **ffprobe**: đếm packet, phân tích khoảng cách timestamp, phân biệt `avg_frame_rate` / `r_frame_rate`, kết luận `PASS_1080P_60 | PASS_1080P_30 | BELOW_TARGET | VALIDATION_FAILED`.
- UI kiểu app camera: preview full màn hình, thông số nhỏ góc trên-trái (track/preview FPS, bitrate, tốc độ quay vs upload, part đang gom, hàng đợi, mạng), nút quay tròn, nút đổi camera, chip chất lượng (mặc định 1080p60), sheet thông tin/nhật ký. Không có progress bar giả.
- Đo băng thông upload khi mở app (POST 2 MiB tới `/api/net-test`) và báo "mạng tốt / sát ngưỡng / yếu" so với bitrate của chế độ đang chọn; đo lại khi có mạng trở lại hoặc bấm "Đo lại".
- Trang xem video `/recordings/<id>`: phát trực tiếp từ server (Range) hoặc qua presigned URL, tải về, xoá (chủ sở hữu hoặc admin).
- Trang quản trị `/admin` (tài khoản `--admin`): tổng quan (người dùng, bản ghi, dung lượng, đĩa trống), danh sách video của mọi người lọc theo người/trạng thái, xem/tải/kiểm tra lại/xoá, khoá/mở khoá tài khoản, cấp/bỏ quyền admin, nhật ký hành động (audit log).
- Script dọn multipart bỏ dở, script validate thủ công, script tạo user / đặt lại mật khẩu / liệt kê.

## Cấu trúc

```
app/                      Next.js App Router (trang + API routes)
  api/auth/*              login / logout / me
  api/recordings/*        create, [id]/multipart/{create,sign-part,list-parts,complete,abort}, status, download, validate
components/               RecorderScreen, RecordingsList, ValidationBadge
lib/client/               camera-engine, recorder-engine, upload-engine, part-assembler, pressure, backoff, session-store, recorder-controller
lib/server/               env, db (SQLite), auth, recordings-repo, rate-limit, api helpers, storage/{local,s3,keys}, validation/{ffprobe,classify,run,queue}
lib/shared/               constants, types (dùng chung client/server)
scripts/                  cli (bundle bằng esbuild → dist/cli.cjs cho Docker), migrate, create-user, cleanup-multipart, validate-recording
lib/server/commands/      logic của các lệnh vận hành (user:create, cleanup:multipart, validate, migrate)
tests/                    unit tests (vitest), mock S3, e2e Playwright (Chromium camera giả)
docs/                     tài liệu (kiến trúc, R2, CORS, deploy, test iPhone, test cases, giới hạn, chi phí, trạng thái)
```

## Chạy nhanh (local)

Yêu cầu: Node 20.9+ (khuyến nghị 22), `ffprobe` (gói ffmpeg) trên server. Mặc định lưu video vào `./data/videos`.

```bash
npm ci
cp .env.example .env   # điền SESSION_SECRET (openssl rand -hex 32), APP_ORIGIN; R2_* chỉ khi STORAGE_BACKEND=s3
npm run db:migrate
CC_USER_PASSWORD='mat-khau' npm run user:create -- tenuser   # mật khẩu ≥ 4 ký tự (khách: thêm --guest, ≥ 3), không yêu cầu phức tạp; bỏ biến để được hỏi (ẩn). Admin cũng tạo được ở /admin › Người dùng
# đổi mật khẩu / liệt kê: npm run cli -- user:password tenuser ; npm run cli -- user:list
npm run dev
```

Safari iPhone **bắt buộc HTTPS** để mở camera. Khi test local hãy dùng tunnel HTTPS (Cloudflare Tunnel, ngrok, Tailscale Funnel…) và đặt `APP_ORIGIN` đúng origin HTTPS đó. Xem [docs/IPHONE-TEST.md](docs/IPHONE-TEST.md).

## Kiểm tra chất lượng mã

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run build:cli      # dist/cli.cjs — CLI vận hành cho Docker image
```

End-to-end trên Chromium (camera giả + ffprobe), không cần tài khoản cloud:

```bash
node tests/e2e/run-e2e.mjs 60                 # backend local (đĩa)
E2E_BACKEND=s3 node tests/e2e/run-e2e.mjs 60  # backend s3 với mock S3 server
```

## Tài liệu

| Tài liệu | Nội dung |
| --- | --- |
| [docs/AUDIT.md](docs/AUDIT.md) | Giai đoạn 1: kết quả audit repository |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Kiến trúc, luồng dữ liệu, state machine, schema DB |
| [docs/LIGHTSAIL.md](docs/LIGHTSAIL.md) | **Deploy AWS Lightsail, lưu video trên instance (khuyến nghị)** |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Deploy Docker/VPS chung, biến môi trường, vận hành |
| [docs/R2-SETUP.md](docs/R2-SETUP.md) | (tuỳ chọn) Tạo bucket R2, API token, lifecycle cleanup multipart |
| [docs/CORS.md](docs/CORS.md) | (tuỳ chọn, backend s3) Cấu hình CORS (expose ETag) |
| [docs/IPHONE-TEST.md](docs/IPHONE-TEST.md) | Hướng dẫn test trên iPhone 11/12 |
| [docs/TEST-CASES.md](docs/TEST-CASES.md) | 19 test case theo spec + kết quả |
| [docs/LIMITATIONS.md](docs/LIMITATIONS.md) | Báo cáo giới hạn kỹ thuật Safari/iOS |
| [docs/COST.md](docs/COST.md) | Ước tính dung lượng và chi phí R2 |
| [docs/STATUS.md](docs/STATUS.md) | Đã triển khai / chưa thể kiểm chứng |
| **App iOS native** | |
| [ios/CameraCloud/README.md](ios/CameraCloud/README.md) | Mã nguồn SwiftUI + AVFoundation, cách build trên Mac (**chưa build** — không có Xcode) |
| [docs/architecture.md](docs/architecture.md), [docs/adr/](docs/adr/) | Kiến trúc app + backend v1, 5 ADR (pipeline, upload, token, ghép, DB) |
| [docs/implementation-plan.md](docs/implementation-plan.md) | Kế hoạch 8 phase và trạng thái |
| [docs/video-pipeline.md](docs/video-pipeline.md) | Capture → AVAssetWriter fMP4 → segment → ghép/kiểm định |
| [docs/upload-recovery.md](docs/upload-recovery.md) | Upload nền, retry/backoff, backpressure, phục hồi sau crash |
| [docs/live-monitor.md](docs/live-monitor.md) | Heartbeat, admin Live, HLS playback |
| [docs/privacy-and-security.md](docs/privacy-and-security.md) | Dữ liệu, token, quyền, tự rà soát |
| [docs/testflight-release.md](docs/testflight-release.md), [docs/compatibility-report.md](docs/compatibility-report.md) | Quy trình TestFlight nội bộ, ma trận QA (chưa có số liệu máy thật) |
| [docs/deployment.md](docs/deployment.md), [docs/cost-estimate.md](docs/cost-estimate.md) | Biến môi trường cho app, backend lưu trữ, chi phí 5/10/20 người |
| [docs/app-store-submission.md](docs/app-store-submission.md) | Checklist App Store Connect: kênh phân phối, privacy labels, trang `/privacy` `/terms` `/support` |
| [docs/APP-STORE-PUBLIC.md](docs/APP-STORE-PUBLIC.md) | Nộp App Store công khai: tự đăng ký, xoá tài khoản, hạn mức, nội dung App Store Connect, deploy server |
| [docs/ANDROID.md](docs/ANDROID.md) | App Android: build, cài APK thử, CI/e2e trên emulator, checklist máy thật, ký release |
| [docs/PLAY-STORE.md](docs/PLAY-STORE.md) | Nộp Google Play: store listing, Data safety, content rating, tài khoản reviewer, closed testing 12 người/14 ngày |
| [docs/MAC-AGENT-HANDOFF.md](docs/MAC-AGENT-HANDOFF.md) | Bàn giao cho agent/người trên Mac: clone, xcodegen, ký, chạy iPhone thật, TestFlight (kèm prompt) |

## Giấy phép

Private — thuộc chủ sở hữu repository.
