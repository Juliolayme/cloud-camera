# ADR-0001: Pipeline quay video và cắt segment trên iOS

Trạng thái: chấp nhận (2026-12-03). Chưa kiểm chứng trên thiết bị thật.

## Bối cảnh
Cần quay 1920×1080@60 trong 30–60 phút, không giữ cả video trên máy, upload từng phần khi đang quay, mỗi phần phải phát lại được theo thứ tự, và phải đo được gap giữa các phần.

## Phương án đã so sánh

### A. AVCaptureMovieFileOutput, xoay file bằng stop/start
- Ưu: ít code. Nhược: mỗi lần stop/start mất ~100–500 ms, chắc chắn có gap; không kiểm soát keyframe/bitrate chi tiết. **Loại.**

### B. AVCaptureVideoDataOutput + AVCaptureAudioDataOutput + AVAssetWriter
- B1 — *xoay writer thủ công*: tạo writer kế tiếp trước (pre-warm), tại ranh giới chuyển mẫu sang writer mới, `finishWriting` writer cũ ở nền. Mỗi segment là MP4 độc lập, phát được một mình. Gap lý thuyết = 0 vì không bỏ mẫu, nhưng phải tự xử lý PTS/`startSession`, audio priming, encoder warm-up và rủi ro khi `finishWriting` chậm.
- B2 — *AVAssetWriter chế độ HLS fMP4* (`outputFileTypeProfile = .mpeg4AppleHLS`, `preferredOutputSegmentInterval`, `initialSegmentStartTime`, delegate `assetWriter(_:didOutputSegmentData:segmentType:segmentReport:)`, iOS 14+). Apple cắt segment CMAF tại keyframe, **không có gap theo thiết kế**, một writer duy nhất suốt phiên, timestamp liên tục. Segment đầu là *init segment* (moov), các segment sau là moof+mdat. Media segment **không** phát được một mình mà cần init (vài KB).

### C. HLS/fMP4 tự dựng hoặc WebRTC
- Chỉ cần nếu cần live < 3 s. Không làm trong MVP.

## Quyết định
**B2**: AVCaptureVideoDataOutput + AudioDataOutput → một AVAssetWriter chế độ `.mpeg4AppleHLS`, `preferredOutputSegmentInterval = 20 s` (cấu hình 10–60, số nguyên giây theo yêu cầu API), `AVVideoMaxKeyFrameIntervalDurationKey = segment interval` để ranh giới nằm đúng keyframe, H.264 High profile, `AVVideoAverageBitRateKey` 12 Mbps mặc định, AAC 128 kbps. Delegate ghi `Data` của mỗi segment ra file (`init.mp4`, `seg-00001.m4s`…), đóng → QUEUED cho upload. Server ghép bằng concat init+segments (hợp lệ với CMAF, khác "nối MP4 ngây thơ") rồi `ffmpeg -c copy -movflags +faststart` ra MP4 thường.

Lý do: ít code tự viết nhất ở chỗ dễ sai nhất (timestamp/keyframe), do Apple bảo trì, được thiết kế cho live capture (WWDC20 "Author fragmented MPEG-4 content with AVAssetWriter"), playback HLS native trên Safari/AVPlayer cho live monitor.

## Hệ quả
- Đổi độ phân giải/FPS giữa phiên = kết thúc phiên (cùng giới hạn với mọi phương án).
- Phải upload init segment trước; app lưu nó cùng recording cho tới khi verified.
- Một segment trong RAM tạm thời (≤ 12 Mbps × 20 s ≈ 30 MB) trước khi ghi đĩa; chấp nhận được, không giữ nhiều segment trong RAM.
- Nếu máy thật cho thấy B2 không đạt (ví dụ writer không ra segment đúng chu kỳ), fallback là B1; `SegmentWriter` được đặt sau protocol `SegmentWriting` để thay thế.
- Gap phải **đo** bằng `segmentReport` (PTS đầu/cuối mỗi segment) và ffprobe trên file ghép; không tuyên bố seamless trước khi đo.
