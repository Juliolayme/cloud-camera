# Kiến trúc hệ thống

## Tổng quan

```
┌──────────────── iPhone Safari (HTTPS) ────────────────┐
│ getUserMedia ──► MediaStream ──► MediaRecorder        │
│   camera-engine      │              recorder-engine   │
│   (constraint ladder,│              (isTypeSupported, │
│    getSettings,      ▼               timeslice 1 s,   │
│    rVFC preview fps) <video>         watchdog)        │
│                                        │ Blob chunk   │
│                                        ▼              │
│                       upload-engine (bounded queue)   │
│   PartAssembler ─► queue ─► 1–2 PUT in flight ─► ETag │
│        │                      ▲         │             │
│        │ pressure ok/warn/    │ presign │ PUT part    │
│        ▼ pause/hard           │         ▼             │
│   recorder-controller    ┌────┴──── Next.js API ──────┼────► SQLite
│   (pause/resume/stop)    │  create / multipart/*      │      recordings
└──────────────────────────┼──── status / download ─────┘      recording_parts
                           │                 │
                           │ AWS SDK v3      │ enqueueValidation
                           ▼                 ▼
                    Cloudflare R2        ffprobe worker (in-process queue)
                    (private bucket)    download → probe → classify → DB
```

Sơ đồ trên là backend **`s3`** (R2/S3/Lightsail bucket): video không đi qua server Next.js, trình duyệt PUT thẳng từng part bằng presigned URL.

Backend **`local`** (mặc định, dùng cho Lightsail): `sign-part` trả về URL cùng origin `/api/recordings/:id/multipart/part/:n`; trình duyệt PUT part vào server, route handler **stream** body ra đĩa (`uploads/<uploadId>/part-000001`) vừa ghi vừa tính MD5, trả `ETag` giống S3. `complete` ghép part theo thứ tự thành `objects/<key>` (đổi tên part 1 rồi append các part còn lại, xoá dần → đĩa dư tạm ≈ 1 part), ffprobe đọc file tại chỗ, `download` stream file có hỗ trợ Range. Khi đĩa trống dưới `DISK_RESERVE_BYTES`, server trả **507** và client dừng quay an toàn. Mọi logic client (assembler, queue, backpressure, retry, recovery) giống hệt giữa hai backend.

Lớp trừu tượng: `lib/server/storage/{types,local,s3,index}.ts`; các route chỉ gọi `getStorage()`.

## Client

### `lib/client/camera-engine.ts`
- `detectCameraSupport()`: secure context, `mediaDevices`, `getSupportedConstraints()`, rVFC, Wake Lock, MediaRecorder.
- `buildConstraintLadder()`: 6 bậc, từ `exact` (fail nhanh với `OverconstrainedError`) đến `facingMode` only. Mọi bậc đều được log để người dùng thấy bậc nào thành công.
- Sau khi có track: `getSettings()`, `getCapabilities()` (nếu có), thử `applyConstraints({frameRate})` một lần nếu phần cứng khai báo max ≥ mục tiêu.
- `startPreviewFpsMeter()`: dùng `requestVideoFrameCallback` và `metadata.presentedFrames` để đo *preview FPS*.
- `watchTrack()`: `mute`/`unmute`/`ended`/`devicechange`, trả về hàm unsubscribe.
- `acquireWakeLock()`: Screen Wake Lock, tự xin lại khi `visibilitychange`.

### `lib/client/net-test.ts`
- `runNetCheck()`: GET nhỏ để đo RTT, rồi POST 2 MiB ngẫu nhiên bằng XHR; Mbps tính từ byte đầu tiên lên dây đến khi có phản hồi.
- `requiredMbps(quality)` = (video + audio bitrate) × 1,15 overhead; `netVerdict()` = good (≥1,5×) / marginal (≥1×) / poor.
- Controller chạy khi mở màn hình, khi `online` quay lại, và theo yêu cầu; **không** chạy khi đang quay (sẽ tranh băng thông với upload thật). Kết quả chỉ mang tính tư vấn; backpressure vẫn là cơ chế bảo vệ thật.

### `lib/client/recorder-engine.ts`
- Danh sách MIME ứng viên (MP4/H.264 trước, WebM sau), chọn bằng `isTypeSupported()`; fallback về MIME cơ bản nếu constructor từ chối codecs string.
- `start(timeslice=1000)`; mỗi `dataavailable` được đẩy ngay cho consumer, **không** tích luỹ.
- Watchdog: không có chunk trong 5× timeslice → sự kiện `stalled`.
- `stop()` resolve sau khi `stop` event đã bắn (chunk cuối đã ra). Phát hiện `unexpected-stop` khi trình duyệt tự dừng.
- `stats()`: `mimeType`, `videoBitsPerSecond` trình duyệt chọn, tốc độ sinh dữ liệu 10 s, thời gian ghi trừ pause.

### `lib/client/upload-engine.ts`
- `PartAssembler` (`part-assembler.ts`): gom chunk đến khi ≥ `partSize` (mặc định 8 MiB, kẹp 8–16 MiB). Không bao giờ emit part < 5 MiB trừ part cuối. `new Blob(chunks)` chỉ là danh sách tham chiếu, không copy.
- Hàng đợi có giới hạn: `pendingBytes = buffered + queued + inflight`. `classifyPressure()` (có hysteresis):
  - `warn` ≥ 48 MiB: UI "upload chậm"
  - `pause` ≥ 96 MiB: controller `recorder.pause()`; tự resume khi về `ok`
  - `hard` ≥ 160 MiB: dừng quay an toàn, tiếp tục upload phần còn lại
- Concurrency 2 (cấu hình 1–2). Mỗi part: `sign-part` (kèm ack các part trước) → XHR PUT → đọc `ETag` → lưu → `blob = null`.
- Retry: tối đa 8 lần/part, backoff mũ + full jitter (1 s → 30 s). Offline: chờ `online` event, không đếm attempt. PUT có stall-timeout 30 s không tiến triển và cap 10 phút.
- Lỗi không retry (401/403/404/409/413) → `FAILED` ngay → controller dừng recorder.
- `finish()`: flush part cuối, chờ drain, `complete`. Nếu server trả `PARTS_MISMATCH` → `list-parts` một lần để lấy ETag từ R2; nếu R2 thiếu part → FAILED (không complete thiếu part).
- `finalizeFromRemote()`: đường phục hồi sau reload: `list-parts` → complete **prefix liên tục** 1..k. Phần còn trong RAM lúc trang chết thì mất.
- Persist (localStorage, < 10 KB): recordingId, uploadId, key, danh sách part đã có ETag. **Không** lưu video.

### State machine upload

```
IDLE → CONNECTED → UPLOADING ⇄ NETWORK_DEGRADED ⇄ RECOVERING
                      │  ▲            │
                      ▼  │            ▼
                 NETWORK_OFFLINE ─────┘
UPLOADING/… → COMPLETING → COMPLETED
bất kỳ       → FAILED (terminal: lỗi không retry, hết attempt, abort)
PAUSED: trạng thái UI khi recorder pause (upload vẫn chạy)
```

### `lib/client/recorder-controller.ts`
Điều phối 3 engine, giữ snapshot cho React (`useSyncExternalStore`). Xử lý: `visibilitychange`, `beforeunload`, track ended, recorder error/unexpected-stop, upload FAILED, pressure. Sau khi complete, poll `status` mỗi 5 s tới khi `validated`.

## Server

| Module | Vai trò |
| --- | --- |
| `env.ts` | Validate env bằng zod, cache; secret chỉ nằm ở đây |
| `db.ts` | SQLite (better-sqlite3, WAL). Schema trong `SCHEMA_SQL` |
| `auth.ts` | scrypt password, session token ngẫu nhiên 256-bit lưu dạng HMAC-SHA256, cookie HttpOnly/Secure/SameSite=Strict, kiểm tra Origin cho request thay đổi dữ liệu |
| `rate-limit.ts` | Sliding window in-memory (login 10/15 phút/IP, create 30/giờ/user, sign-part 1200/giờ/user) |
| `storage/local.ts` | Backend đĩa: part sidecar `.json` ghi atomic (không cần lock), ghép part khi complete, `statfs` cho dung lượng trống |
| `storage/s3.ts` | S3Client (`region`, checksum `WHEN_REQUIRED`), presign UploadPart (ContentLength gắn vào chữ ký), ListParts phân trang, Complete, Abort, Head, Get, ListMultipartUploads |
| `recordings-repo.ts` | CRUD recordings/parts, ownership |
| `validation/*` | ffprobe runner (giới hạn output), classifier thuần, orchestrator (download → temp file → probe → cleanup), hàng đợi tuần tự in-process |

### API

| Method | Path | Ghi chú |
| --- | --- | --- |
| POST | `/api/auth/login` | rate limit theo IP, Origin check |
| POST | `/api/auth/logout` | |
| GET | `/api/auth/me` | |
| GET | `/api/recordings` | danh sách của user |
| POST | `/api/recordings/create` | giới hạn số bản ghi đang mở/user; cấp object key `recordings/<user>/<yyyy>/<mm>/<id>.<ext>` |
| POST | `/api/recordings/:id/multipart/create` | idempotent |
| POST | `/api/recordings/:id/multipart/sign-part` | `partNumber`, `size`, `ack[]`; kiểm tra tổng dung lượng; local: kiểm tra đĩa trống |
| PUT | `/api/recordings/:id/multipart/part/:n` | **local only**: body thô của part, stream ra đĩa, trả `ETag` |
| GET | `/api/storage` | backend + đĩa trống (UI hiển thị) |
| GET/DELETE | `/api/recordings/:id` | chi tiết / xoá (chủ sở hữu hoặc admin; abort multipart dở, xoá object, xoá row, ghi audit) |
| GET | `/api/admin/overview` | số người dùng, bản ghi, dung lượng, đĩa (admin) |
| GET | `/api/admin/recordings?user=&status=&limit=&offset=` | mọi bản ghi kèm username, thiết bị, chế độ (admin) |
| GET | `/api/admin/users` | người dùng + số bản ghi / dung lượng (admin) |
| PATCH | `/api/admin/users/:id` | `{disabled?, role?}`; không tự sửa chính mình; khoá = xoá mọi session (admin) |
| GET | `/api/admin/audit` | 200 hành động gần nhất (admin) |
| GET/POST | `/api/net-test` | đo RTT (GET) và băng thông upload (POST tối đa 8 MiB, server drain stream không buffer); rate limit 60/10 phút/user |
| GET | `/api/recordings/:id/multipart/list-parts` | nguồn sự thật từ R2; đồng bộ DB |
| POST | `/api/recordings/:id/multipart/complete` | đối chiếu ListParts, yêu cầu 1..N liên tục, part ≥ 5 MiB và cùng kích thước trừ cuối, idempotent nếu đã completed; `partial: true` (chỉ recovery) cho phép bỏ part rời rạc |
| POST | `/api/recordings/:id/multipart/abort` | |
| GET | `/api/recordings/:id/status` | |
| GET | `/api/recordings/:id/download` | s3: presigned GET 10 phút (JSON hoặc `?redirect=1`); local: stream file, hỗ trợ `Range` |
| POST | `/api/recordings/:id/validate` | xếp hàng ffprobe lại |

Mọi lỗi trả JSON `{ error, code, details? }`. Server không log URL ký, body hay secret.

## Database

```sql
recordings(id, user_id, object_key, upload_id, status, mime_type, width, height,
           target_fps, actual_track_fps, verified_avg_fps, bitrate, duration, file_size,
           created_at, completed_at, validation_status, validation_report, client_info,
           error_message, updated_at)
recording_parts(recording_id, part_number, etag, size, uploaded_at)
users(id, username, password_hash, role, created_at, disabled_at)
auth_sessions(id, user_id, token_hash, created_at, expires_at, user_agent)
```

`status`: `created → uploading → completing → completed → validating → validated`, nhánh `aborted` / `failed`.
`validation_status`: `PASS_1080P_60 | PASS_1080P_30 | BELOW_TARGET | VALIDATION_FAILED`.

SQLite phù hợp một tiến trình (Docker/VPS). Đa instance: thay `db.ts` bằng Postgres (SQL thuần, không ORM) và rate limit bằng Redis; hàng đợi validation bằng BullMQ/Cloudflare Queues gọi `npm run validate -- <id>`.

## Validation (ffprobe)

1. `HeadObject` lấy size.
2. Tải object về file tạm bằng stream (không buffer RAM) — hoặc `VALIDATION_MODE=url` để ffprobe đọc presigned URL qua HTTP range.
3. `ffprobe -show_format -show_streams -count_packets`: width/height/codec/pix_fmt/duration/bit_rate, `avg_frame_rate`, `r_frame_rate`, `nb_read_packets`.
4. `ffprobe -select_streams v:0 -show_entries packet=pts_time`: lấy toàn bộ PTS → khoảng cách trung bình, độ lệch chuẩn, khoảng cách lớn nhất, ước lượng frame rơi (gap ≥ 1.5× median).
5. `measuredFps = nb_read_packets / duration` (ưu tiên) → `1000/meanInterval` → `avg_frame_rate` (có ghi chú là fallback).
6. Verdict: 1920×1080 (hoặc 1080×1920) và `measuredFps ≥ 57` → `PASS_1080P_60`; ≥ 28.5 → `PASS_1080P_30`; khác → `BELOW_TARGET`; không có video stream / duration 0 / ffprobe lỗi → `VALIDATION_FAILED` với thông điệp cụ thể.
