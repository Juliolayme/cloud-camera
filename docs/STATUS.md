# Trạng thái triển khai — đã làm / chưa thể kiểm chứng

Cập nhật: 2026-12-03. Môi trường phát triển: Linux container, Node 22, Chromium (Playwright), ffprobe 6.1. **Không có iPhone, không có tài khoản R2 thật** trong môi trường này.

## Theo giai đoạn (mục 18 của spec)

| Giai đoạn | Trạng thái | Bằng chứng |
| --- | --- | --- |
| 1. Audit source | Hoàn thành | docs/AUDIT.md — repository trống |
| 2. Camera engine | Hoàn thành | `lib/client/camera-engine.ts`; e2e Chromium: bậc `exact 1920x1080@60` OK với camera giả |
| 3. Recorder engine | Hoàn thành | `lib/client/recorder-engine.ts`; e2e: `video/mp4;codecs=avc1`, chunk ~1.68 s với timeslice 1 s |
| 4. Bounded multipart upload | Hoàn thành | `lib/client/upload-engine.ts`, `part-assembler.ts`; e2e: 2 part (12 MiB + cuối), ETag, Complete |
| 5. Recovery & backpressure | Hoàn thành (logic), **chưa kiểm chứng mạng yếu thật** | `pressure.ts` + unit test; `finalizeFromRemote()`; retry/backoff quan sát được trong e2e khi endpoint bị chặn |
| 6. Video validation | Hoàn thành | `lib/server/validation/*`; e2e: ffprobe đếm 3602 packet/60 s, verdict PASS_1080P_60 |
| 7. UI | Hoàn thành | `components/RecorderScreen.tsx`; screenshot e2e 430×932 |
| 8. Security review | Hoàn thành (tự review) | mục dưới |
| 9. Test, build, tài liệu | Hoàn thành | `npm run typecheck && lint && test && build` đều pass; 27 unit test; e2e pass |
| 10. Backend `local` cho Lightsail | Hoàn thành | `lib/server/storage/local.ts`, route PUT part; e2e local: 2 part → ghép trên đĩa → ffprobe PASS → download Range 206 |

## Đã triển khai và đã kiểm chứng (trên Chromium/Linux, không phải iPhone)

- Toàn bộ API multipart, kiểm tra ownership, rate limit, Origin check, cookie session.
- Luồng: tạo bản ghi → multipart create → sign-part (presigned, content-length ký) → PUT XHR → ETag → ack → complete (đối chiếu ListParts) → ffprobe → verdict → hiển thị.
- Retry với backoff khi PUT thất bại; FAILED sau 8 lần; recorder dừng khi upload FAILED.
- Complete thất bại (502) → client retry 6 lần → bản ghi giữ `uploading` để hoàn tất lại.
- Part cùng kích thước chính xác (quy tắc R2) qua `Blob.slice()`; mock S3 và server kiểm tra.
- Backend `local`: part stream ra đĩa với MD5/ETag, ghép khi complete, ffprobe đọc tại chỗ, download Range, 507 khi đĩa gần đầy (client dừng an toàn, không retry).
- CSP runtime, header bảo mật, không log secret/URL ký.
- UI camera full màn hình (HUD góc trái, nút quay tròn, đổi camera, chip chất lượng mặc định 1080p60, sheet nhật ký) — e2e đọc log qua sheet.
- Đo băng thông upload khi mở app (`/api/net-test`), e2e kiểm tra có dòng `net-test: upload ~N Mbps` trong log. Số đo trên Chromium/localhost không nói gì về 4G/Wi-Fi thật.
- Admin: `/admin` (tổng quan, danh sách video mọi người, lọc, xem/tải/kiểm tra lại/xoá, khoá tài khoản, đổi vai trò, audit log) và trang phát `/recordings/<id>`. E2e: tester là admin, dashboard hiện bản ghi, `<video>` nạp metadata 1920×1080 từ `/download`, DELETE xoá row + file trên đĩa, audit có `recording.delete`.
- Admin › Video: ảnh thu nhỏ cho mỗi bản ghi/tệp đã xong (`GET /api/recordings/:id/thumbnail`, ffmpeg lấy 1 khung hình, cache `VIDEO_STORAGE_DIR/thumbs/<id>.jpg`, tối đa 2 ffmpeg cùng lúc, xoá khi xoá bản ghi; không trích được khung thì hiện biểu tượng). Hàng nút lọc theo tài khoản kèm số bản ghi; ở tab Người dùng bấm số bản ghi để lọc. E2e kiểm JPEG, cache, quyền truy cập, tài khoản khách mật khẩu 3 ký tự, lọc theo tài khoản.
- `download`/`status`/`validate` cho phép admin truy cập bản ghi của người khác; người thường vẫn chỉ thấy của mình (404 cho id lạ).
- `fallingBehind` chỉ bật khi có part thật đang xếp hàng (upload theo part là dạng bùng nổ, uploader rảnh giữa các part là bình thường).

## Đã triển khai nhưng **chưa thể kiểm chứng** ở đây

| Hạng mục | Lý do | Cách kiểm chứng |
| --- | --- | --- |
| Safari iOS mở 1080p@60 | không có iPhone | IPHONE-TEST.md D1–D2 |
| MediaRecorder Safari: MIME thực, bitrate thực, cadence chunk, file ghép hợp lệ | như trên | D2 + ffprobe verdict |
| 30–60 phút liên tục trên iPhone (RAM, nhiệt, Wake Lock) | như trên | D4–D5, D15 |
| Hành vi khi cuộc gọi / nền / khoá màn hình | như trên | D10–D12 |
| Máy còn 1–2 GB trống | như trên | D13–D14 |
| Tích hợp Cloudflare R2 thật (chữ ký content-length, CORS, equal-size rule, ListParts phân trang) | không có tài khoản R2 | chạy 1 bản ghi thật, xem nhật ký; nếu PUT 403 thử `R2_BIND_PART_SIZE=false` |
| Docker image | không có Docker daemon ở đây; người dùng đã chạy được trên Lightsail (Caddy, healthy) | CLI `cloud-camera` trong image: bundle `dist/cli.cjs` đã test từ thư mục standalone (migrate, user:create env/TTY, cleanup, validate) |
| Quy trình Lightsail (mount disk, nginx, certbot, systemd) | không có tài khoản AWS ở đây | làm theo LIGHTSAIL.md; các lệnh là chuẩn Ubuntu 24.04 nhưng chưa chạy thử trên Lightsail thật |
| Nginx `proxy_request_buffering off` + PUT 8 MiB từ Safari | chưa có môi trường | kiểm tra log nginx 413/499 khi test iPhone |
| Auto-pause khi Wi-Fi yếu | chỉ có unit test ngưỡng | D7 với router giới hạn băng thông |
| Phục hồi sau reload với R2 thật | chỉ có logic + mock | D19 |

## Những điều **không** tuyên bố

- Không tuyên bố iPhone 11/12 đạt 1080p60 qua Safari. Kết quả phụ thuộc phiên bản iOS và chỉ được xác nhận bởi ffprobe trên file thật.
- Không tuyên bố đã test trên thiết bị thật.
- Không đo được RAM/nhiệt độ của Safari.

## Security review (giai đoạn 8) — kết quả tự review

| Kiểm tra | Kết quả |
| --- | --- |
| Secret R2 chỉ ở server | `lib/server/*` import `server-only`; client chỉ nhận presigned URL |
| Presigned URL hết hạn, gắn kích thước | 15 phút; `content-length` trong SignedHeaders |
| Ownership | mọi route `:id` dùng `getOwnedRecording(id, user.id)` |
| Input validation | zod cho body, UUID cho id, giới hạn body 256 KB (2 MB cho complete) |
| Rate limit | login/IP, create/user, sign-part/user; 429 kèm `retryAfterSeconds` |
| CSRF | Origin/Referer check trên mọi POST + cookie SameSite=Strict |
| Cookie | HttpOnly, Secure (production), token 256-bit lưu HMAC |
| Mật khẩu | scrypt N=16384, so sánh timing-safe, dummy hash cho user không tồn tại; chính sách: ≥ 4 ký tự, khách ≥ 3, không yêu cầu phức tạp (`lib/shared/password-policy.ts`); admin tạo tài khoản khách/nhân viên trên web (`POST /api/admin/users`, ghi audit `user.create`) |
| Không public bucket | tải về qua presigned GET 10 phút |
| Log | không log URL ký, body, secret; lỗi 500 chỉ log message ngắn |
| CORS API | không mở; R2 CORS giới hạn origin |
| Headers | CSP, nosniff, DENY frame, Referrer-Policy, Permissions-Policy |
| Giới hạn tài nguyên | 3 bản ghi mở/user, 12 GiB/bản ghi, 10 000 part |
| Điểm cần cải thiện khi mở rộng | rate limit in-memory (một tiến trình); SQLite một tiến trình; chưa có 2FA/SSO; chưa có audit log; `'unsafe-inline'` trong script-src (cần nonce để siết) |

## Việc nên làm tiếp (ngoài phạm vi đã giao)

1. Chạy đủ 19 kịch bản trên iPhone 11/12 và điền TEST-CASES.md.
2. Nếu Safari chỉ cho 30 fps: đặt mặc định `1080p30` trong `QUALITY_MODES` để tránh kỳ vọng sai.
3. Cân nhắc HEVC (`video/mp4;codecs=hvc1`) nếu Safari hỗ trợ MediaRecorder HEVC trên iOS mục tiêu — giảm dung lượng ở cùng chất lượng (cần ffprobe xác nhận).
4. Postgres + Redis + worker riêng khi có nhiều người dùng.

## App iOS native (12/2026) — trạng thái

| Hạng mục | Trạng thái | Bằng chứng / giới hạn |
| --- | --- | --- |
| Backend v1 cho app (devices, Bearer+refresh, segment PUT/confirm, heartbeat, finish → ffmpeg ghép → ffprobe, playlist HLS, admin live/devices) | **Đã kiểm chứng trên Node** | `tests/app-tokens.test.ts`, `tests/segments.test.ts`, `tests/e2e/run-segments-e2e.mjs` (local + `E2E_BACKEND=s3` mock): 3 segment 1080p60 → `PASS_1080P_60`, refresh reuse, thu hồi thiết bị, playlist live |
| Mã nguồn app (SwiftUI + AVFoundation, ~3 400 dòng, 6 file XCTest) | **Biên dịch OK, 27 unit test pass** trên GitHub Actions (macos-15, Xcode 16.4, iOS Simulator) | chưa chạy trên iPhone thật; camera/upload nền chưa kiểm chứng |
| 1080p60 trên iPhone 11/12 | **Chưa kiểm chứng** | thiết kế khoá 60 fps + HUD báo FPS thật; cần đo máy thật |
| Upload nền sau khi khoá máy/đóng app | **Chưa kiểm chứng** | dùng background URLSession theo đúng API; cần test máy thật |
| Phục hồi sau crash | **Chưa kiểm chứng** | logic + unit test store; mất tối đa 1 segment đang mở (ADR-0001) |
| Live viewing | **Đã kiểm chứng API**, player trình duyệt thật chưa | hls.js chưa chạy trong Chrome thật; Safari native chưa thử |
| Lightsail Object Storage thật | **Chưa kiểm chứng** | chỉ mock S3; API dùng ở mức cơ bản (Put/Head/Get/Delete + presign) |
| TestFlight | **Chưa làm** | quy trình trong `docs/testflight-release.md` |
