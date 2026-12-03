# Upload nền và phục hồi (app iOS)

Mã: `Services/UploadService/UploadService.swift`, `Services/Recovery/RecoveryService.swift`,
`Core/Persistence/RecordingStore.swift`. Quyết định: [adr/0002-storage-and-upload.md](adr/0002-storage-and-upload.md).

> Cơ chế dưới đây dựa trên `URLSessionConfiguration.background` của iOS — là cách duy nhất để tiếp tục
> truyền khi app bị treo/đóng. Chưa được chạy trên máy thật; checklist kiểm chứng ở cuối.

## State machine một segment

```
closed ──register──▶ queued ──uploadTask──▶ uploading ──2xx──▶ uploaded ──confirm──▶ verified ──rm──▶ deletedLocal
   ▲                   │ lỗi (≤10 lần, backoff)        │ lỗi           │ SIZE_MISMATCH / NOT_UPLOADED
   └───────────────────┴───────────────────────────────┴───────────────┘            └─▶ queued (đăng ký lại, PUT lại)
                                                   > 10 lần hoặc lỗi vĩnh viễn ──▶ failed (người dùng "Thử upload lại")
```

Toàn bộ trạng thái nằm trong SQLite (`segments`: state, attempts, task_id, upload_url/headers/expires, etag, last_error).
Không có gì chỉ nằm trong RAM.

## Luồng

1. **register** `POST /api/v1/recordings/:id/segments {seq, kind, size, durationMs, pts…}` → server tạo hàng
   `expected` và trả **một** mục tiêu PUT: presigned S3 (`Content-Length` được ký, ~15 phút) hoặc same-origin
   `/segments/:seq/blob` (backend local; cần Bearer). Nếu server trả `alreadyVerified` → nhảy thẳng `verified`.
2. **PUT** bằng `session.uploadTask(with:fromFile:)` trên session nền id `com.ronganminh.cameracloud.upload`,
   `isDiscretionary = false`, `sessionSendsLaunchEvents = true`, tối đa 2 task song song, `allowsCellularAccess`
   theo *Chỉ Wi‑Fi*. Token Bearer chỉ gắn cho same-origin; URL S3 không nhận header lạ.
3. **confirm** `POST …/segments/:seq/confirm {etag}` → server `HEAD` object, so kích thước với `declared_size`
   → `verified`. Chỉ khi đó app xoá file local (ADR-0002: *không tin ETag, không tin 200 của PUT*).
4. **finish**: khi recording ở `uploading` và init + mọi segment 1..N `verified` → `POST …/finish
   {segmentCount, durationMs, partial}` → server ghép. App đánh dấu `finishing`/`completed` theo phản hồi.

## Retry / backoff

`Backoff.delay(attempt) = min(120 s, 2 s × 2^(attempt-1)) × U(0.5, 1)`; tối đa 10 lần (≈ dưới 15 phút chờ).
Mọi lần retry **xin mục tiêu PUT mới** (presigned hết hạn, token xoay). Lỗi phân loại:

| Lỗi | Xử lý |
| --- | --- |
| Mạng / 5xx / 429 | retry với backoff |
| 401 / 403 khi PUT | mục tiêu/token cũ → đăng ký lại (APIClient tự refresh token) |
| 409 `SIZE_MISMATCH`, `NOT_UPLOADED` khi confirm | object sai → PUT lại |
| 409 `BAD_STATE` (recording không còn nhận segment), 413 | `failed` (vĩnh viễn) |
| file local biến mất | `failed` |

## Backpressure (spec §7)

`Backpressure(pendingQuotaBytes)` (mặc định 600 MB, chỉnh trong Cài đặt 300 MB–2.4 GB):
`warn` ≥ 60 % hạn mức hoặc đĩa < 1 GB; `stop` ≥ 100 % hoặc đĩa < 500 MB → `RecordingService.stop(reason:)`.
Không bao giờ bắt đầu quay khi đang `stop`. "Upload chậm hơn quay" (tốc độ upload < 90 % tốc độ sinh và ≥ 2 segment chờ)
→ cảnh báo + gợi ý preset thấp hơn cho **lần sau**.

## Phục hồi khi mở app (RecoveryService.reconcileOnLaunch)

| Trạng thái local | Hành động |
| --- | --- |
| `creating` (chưa có id server) | xoá thư mục + hàng |
| `recording` / `stopping` (app chết khi đang quay) | nhận lại **file mồ côi** trong thư mục (segment đã ghi nhưng chưa vào DB) → `interrupted`; Thư viện hiện *Giữ phần đã quay* (finish `partial=true`) hoặc *Huỷ* (`POST …/abort`, xoá file) |
| `uploading` / `finishing` | hỏi `GET /recordings/:id`: `validated/completed` → `completed` + xoá thư mục; `failed/aborted` → cập nhật; còn lại giữ |
| `completed` | đảm bảo thư mục đã xoá |

Sau đó `UploadService.resume()`: `getAllTasks` của session nền → segment `uploading` mà không còn task
→ `queued`; rồi bơm hàng đợi. Khi iOS khởi động lại app vì task nền xong,
`AppDelegate.handleEventsForBackgroundURLSession` giữ completion handler trong `BackgroundSessionRegistry`
và gọi khi `urlSessionDidFinishEvents`.

Segment cuối cùng khi app bị kill giữa chừng: AVAssetWriter chỉ giao segment đã **đóng**, nên phần đang
mở (≤ 1 khoảng segment) mất — đây là giới hạn đã nêu trong ADR-0001; độ dài segment ngắn hơn = mất ít hơn
nhưng nhiều request hơn.

## Mất mạng

Session nền tự chờ kết nối. `NWPathMonitor` báo `wifi/cellular/none` cho HUD/heartbeat; *Chỉ Wi‑Fi* bật
→ hàng đợi đứng yên khi ở 4G (không lỗi). Quay vẫn tiếp tục offline cho tới khi chạm hạn mức chờ.
**Bắt đầu** quay cần mạng (phải tạo phiên trên server) — giới hạn có chủ ý: không có id server thì không
đăng ký được segment; có thể nới sau nếu cần.

## Checklist kiểm chứng trên iPhone thật

1. Quay 2 phút, khoá màn hình ngay khi dừng → mở lại sau 5 phút: mọi segment `verified`, thư mục local trống.
2. Quay, bật chế độ máy bay 1 phút, tắt: hàng chờ tăng rồi tự về 0.
3. Quay, vuốt tắt app: mở lại → "Cần quyết định" → *Giữ phần đã quay* → admin thấy `partial`, ffprobe PASS.
4. Backend `s3` với Lightsail Object Storage thật: PUT presigned thành công, `confirm` không `SIZE_MISMATCH`.
5. Admin thu hồi thiết bị khi đang upload: segment `failed` với 401, app về màn hình đăng nhập; *Cho phép lại*
   + đăng nhập + *Thử upload lại* → tiếp tục.
