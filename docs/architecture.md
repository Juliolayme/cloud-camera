# Kiến trúc hệ thống (Web + Native iOS + Backend + Admin)

```text
iPhone (Native, SwiftUI + AVFoundation)        Safari iPhone (Web/PWA, đã có)
  CameraService → RecordingService                MediaRecorder → multipart
  AVAssetWriter (fMP4 segment, ADR-0001)           part 8 MiB → PUT
  SegmentStore (đĩa app, SQLite state)
  UploadService (background URLSession)
          │ HTTPS  Bearer access token (1 h) + refresh (30 ngày, xoay vòng)
          ▼
Lightsail VPS — Next.js (API + Admin web), SQLite, ffmpeg/ffprobe
  /api/v1/auth/*, /api/v1/devices/*, /api/v1/recordings/* (segments, heartbeat, finish, playback)
  /api/recordings/* (web multipart, giữ nguyên), /api/admin/*
          │ local: đĩa VPS (PUT same-origin)      │ s3: presigned PUT/GET (Lightsail Object Storage)
          ▼                                         ▼
  VIDEO_STORAGE_DIR/objects/…                     bucket private
    recordings/<user>/<y>/<m>/<rec>/init.mp4, seg-00001.m4s, …, final.mp4
```

## Luồng quay native (segment)

1. `POST /api/v1/recordings` → recording `created` (mode `segments`), trả `recordingId`, `segmentIntervalSec`, giới hạn.
2. App bắt đầu capture; AVAssetWriter phát **init segment** rồi các **media segment** (mỗi N giây, bắt đầu bằng keyframe). Mỗi segment ghi ra file trong thư mục của recording; state `CLOSED` trong SQLite app.
3. Với mỗi segment: `POST /api/v1/recordings/:id/segments` `{seq, kind: init|media, size, durationMs, sha256?}` → server tạo hàng `recording_segments` (`expected`) và trả **upload target** (local: `PUT /api/v1/recordings/:id/segments/:seq/blob` với Bearer; s3: presigned PUT 15 phút).
4. App `URLSessionUploadTask(fromFile:)` trên background session → `POST …/segments/:seq/confirm` `{etag?}` → server HEAD object, so size → `verified`. App xoá file local **chỉ sau** `verified`.
5. `POST …/heartbeat` mỗi 5 s khi đang quay: elapsed, fps đo được, pending bytes, upload Mbps, pin, nhiệt (thermalState enum công khai). Admin live monitor đọc từ đây.
6. `POST …/finish` `{segmentCount, durationMs}` → server kiểm tra đủ segment liên tục 1..n đã `verified` → `assembling`: ghép init + segments (CMAF concat hợp lệ, không phải "nối MP4 ngây thơ") rồi `ffmpeg -c copy -movflags +faststart` → `final.mp4` → ffprobe → `validated`.
7. Playback: `GET …/playback` trả `{type: "hls", url}` (m3u8 ký/same-origin, dùng khi đang quay hoặc chưa ghép xong) hoặc `{type: "mp4", url}` (final). Admin web dùng `<video>` (Safari HLS native) hoặc hls.js.

## Ranh giới trách nhiệm

- **VPS không proxy video với backend s3**: byte đi thẳng từ iPhone lên bucket bằng presigned PUT. Với backend `local`, VPS nhận PUT và ghi thẳng ra đĩa (stream, không buffer).
- VPS chỉ giữ metadata, auth, quyền, signed URL, ghép file và validate.
- Secrets chỉ ở VPS (`.env`), iOS chỉ nhận URL ký ngắn hạn.

## Dữ liệu

Xem `docs/adr/0005-database.md` và `lib/server/db.ts`: `users`, `auth_sessions` (web cookie + app access token, có `device_id`), `refresh_tokens`, `devices`, `recordings` (+ `mode`, `device_id`, `segment_count`, `heartbeat_at`, `live_stats`), `recording_segments`, `recording_parts` (web), `audit_logs`.

## Trạng thái recording (native)

```text
created → recording → finishing → assembling → completed → validating → validated
                   ↘ failed / aborted
```

`recording` được đặt khi segment đầu được đăng ký. `finishing` khi app gọi finish mà còn segment chưa verified (server chờ tối đa 10 phút rồi mới ghép phần liên tục, đánh dấu `partial`).

## Trạng thái segment

```text
expected → uploaded → verified
                   ↘ failed
```

(Phía app: CREATED → RECORDING → CLOSED → QUEUED → UPLOADING → UPLOADED → VERIFIED → DELETED_LOCAL / FAILED.)

## Tài liệu liên quan

- `docs/ARCHITECTURE.md`: chi tiết nội bộ web client + API multipart (giữ nguyên).
- `docs/video-pipeline.md`, `docs/upload-recovery.md`, `docs/live-monitor.md`, `docs/privacy-and-security.md`, `docs/testflight-release.md`, `docs/deployment.md`, `docs/cost-estimate.md`, `docs/adr/`.
