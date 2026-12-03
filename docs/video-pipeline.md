# Video pipeline (app iOS native)

Chi tiết quyết định: [adr/0001-video-pipeline.md](adr/0001-video-pipeline.md), [adr/0004-final-assembly.md](adr/0004-final-assembly.md).
Mã: `ios/CameraCloud/CameraCloud/Services/{CameraService,SegmentWriter,RecordingService}`.

> Mọi con số FPS/bitrate trong tài liệu này là **mục tiêu thiết kế**. Chưa có số đo trên iPhone thật
> (môi trường phát triển không có Xcode). Phía server đã chứng minh bằng e2e rằng segment fMP4 1080p60
> do ffmpeg sinh được ghép và kiểm định `PASS_1080P_60`.

## 1. Capture (CameraService)

```
AVCaptureSession (.inputPriority)
 ├─ AVCaptureDeviceInput  builtInWideAngleCamera (back | front)
 ├─ AVCaptureDeviceInput  micro (tuỳ chọn)
 ├─ AVCaptureVideoDataOutput  420v, alwaysDiscardsLateVideoFrames, connection landscapeRight
 └─ AVCaptureAudioDataOutput
```

- **Chọn format**: `FormatSelector` duyệt thang `1080p60 → 1080p30 → 720p60 → 720p30` (theo preset người dùng),
  chỉ nhận format 8-bit 4:2:0 SDR (`420v`/`420f`, không `x420`/HDR), ưu tiên video-range, không binned,
  max FPS **thấp nhất** đủ dùng (tránh chế độ 120/240 fps). Có unit test `FormatSelectorTests`.
- **Khoá FPS**: `activeVideoMinFrameDuration = activeVideoMaxFrameDuration = 1/fps`. Nếu không khoá được,
  `Selected.achievedFps` ghi FPS thật và HUD hiển thị chip *thiếu 1080p60*.
- **Tắt HDR / wide color**: `automaticallyAdjustsVideoHDREnabled = false`, `isVideoHDREnabled = false`, `activeColorSpace = .sRGB`.
- **Ổn định hình**: `.standard` (chi phí thấp; `.cinematic` làm giảm FPS trên iPhone 11).
- **Đo FPS thật**: đếm callback `didOutput` mỗi 1 s → `measuredFps`; `didDrop` → `droppedFrames`.
- **Audio session**: `.playAndRecord` + `.videoRecording`, `allowBluetooth`, cấu hình thủ công (`automaticallyConfiguresApplicationAudioSession = false`).

## 2. Encode + segment (SegmentWriter, ADR-0001 phương án B2)

Một `AVAssetWriter` duy nhất cho cả phiên:

| Thuộc tính | Giá trị |
| --- | --- |
| `outputFileTypeProfile` | `.mpeg4AppleHLS` (fMP4/CMAF) |
| `preferredOutputSegmentInterval` | `SEGMENT_INTERVAL_SEC` (server gửi, mặc định 20 s) |
| `initialSegmentStartTime` | PTS của frame video đầu tiên |
| Video | H.264 High, `AVVideoAverageBitRateKey` (12 Mb/s cho 1080p60), `AVVideoExpectedSourceFrameRateKey`, **`AVVideoMaxKeyFrameIntervalDurationKey` = độ dài segment** (keyframe đúng đầu mỗi segment), không B-frame, CABAC |
| Audio | AAC 48 kHz mono 128 kb/s (hoặc `recommendedAudioSettingsForAssetWriter`) |
| `transform` | metadata xoay theo hướng máy lúc bấm Quay (buffer giữ landscape, không xoay pixel) |

Writer gọi `assetWriter(_:didOutputSegmentData:segmentType:segmentReport:)`:

- `.initialization` → `init.mp4` (seq 0, `moov` không có sample).
- `.separable` → `seg-00001.m4s`, `seg-00002.m4s`, … mỗi file là `moof+mdat` độc lập, bắt đầu bằng keyframe.
- `AVAssetSegmentReport` cho `duration` và PTS đầu → gửi lên server (`durationMs`, `ptsStartMs/EndMs`) để dựng playlist HLS và đối soát.

File được ghi `atomic` vào `Application Support/CameraCloud/Recordings/<localId>/` (loại khỏi backup), rồi
`RecordingService` lưu vào SQLite (`closed`) và đẩy sang `UploadService`.

Tại sao không `AVCaptureMovieFileOutput`: không cho segment; không `AVAssetWriter` xoay tay (B1): mất frame tại điểm
đổi writer, không đồng bộ audio, phải tự quản keyframe. B1 vẫn có thể cắm vào `SegmentWriting` nếu máy thật cho thấy
B2 không giữ được 60 fps.

## 3. Rails khi đang quay (RecordingService)

Mỗi 1 s: elapsed, writer FPS (`appendedVideoFrames / elapsed`), tốc độ sinh dữ liệu, mức áp lực
(`Backpressure`): `warn` ở 60 % hạn mức chờ hoặc đĩa trống < 1 GB; `stop` ở 100 % hạn mức hoặc đĩa < 500 MB.
Mỗi 5 s: heartbeat `POST /recordings/:id/heartbeat` (LiveStats) → admin Live.

Dừng an toàn (giữ toàn bộ segment đã đóng, upload tiếp, server ghép `partial` nếu thiếu) khi: camera bị
gián đoạn (ra nền, cuộc gọi, app khác lấy camera), `AVCaptureSessionRuntimeError`, nhiệt `critical`,
hết đĩa / vượt hạn mức, writer lỗi. Nhiệt `serious`, pin < 10 %, upload chậm hơn sinh dữ liệu → chỉ cảnh báo;
có thể **gợi ý** preset thấp hơn cho lần quay sau (không bao giờ tự hạ giữa chừng).

## 4. Server: ghép và kiểm định (ADR-0004)

`finish` → khi init + mọi segment 1..N đã `verified` (HEAD đúng kích thước): nối byte `init.mp4 + seg-*.m4s`
→ `ffmpeg -c copy -movflags +faststart` → `final.mp4` → ffprobe (đếm frame, avg fps) → verdict
`PASS_1080P_60 | PASS_1080P_30 | BELOW_TARGET | VALIDATION_FAILED` → xoá object segment
(`DELETE_SEGMENTS_AFTER_VALIDATION`). Bằng chứng: `tests/e2e/run-segments-e2e.mjs` (3 segment 1080p60 → 9.18 MB, 59.84 fps).

## 5. Những gì cần đo trên máy thật

| Câu hỏi | Cách đo | Chỉ số đạt |
| --- | --- | --- |
| Camera khoá được 60 fps 1080p? | HUD *khoá 60 fps*; log `camera` | achievedFps = 60 |
| Encoder theo kịp? | HUD *Writer ≈ 59–60 fps*, `rớt` ≈ 0 sau 30 phút | writer ≥ 58 fps, drop < 0.5 % |
| Segment có keyframe đầu? | server ghép không lỗi, ffprobe `PASS` | mọi bản ghi PASS |
| Nhiệt 60 phút | nhật ký `thermal`, có dừng an toàn không | không `critical` ở 1080p30; ghi nhận 1080p60 |
| Audio sync | xem final.mp4 ở phút 0 và phút 55 | lệch < 50 ms |
