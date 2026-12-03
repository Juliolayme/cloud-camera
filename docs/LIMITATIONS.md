# Báo cáo giới hạn kỹ thuật

Tài liệu này liệt kê những gì nền tảng (Safari/iOS, MediaRecorder, R2) **không đảm bảo** và cách ứng dụng xử lý. Không có mục nào ở đây được "giấu" trong UI: mọi giới hạn có tín hiệu đều hiển thị trong màn hình chính hoặc nhật ký.

## 1. FPS: bốn con số khác nhau

| Chỉ số | Nguồn | Ý nghĩa | Hiển thị |
| --- | --- | --- | --- |
| Requested | constraint gửi `getUserMedia` | yêu cầu, không phải cam kết | "yêu cầu 60" |
| Track | `track.getSettings().frameRate` | pipeline capture khai báo | badge preview, ô *Track thực tế* |
| Preview | `requestVideoFrameCallback` (`presentedFrames`) | frame thực sự được trình bày lên `<video>` | ô *Preview FPS* (iOS 15.4+; nếu không có hiện `n/a`) |
| File | ffprobe `nb_read_packets / duration` + phân tích PTS | frame thực sự trong file đã upload | ô *File FPS*, badge verdict |

Chỉ **File** chứng minh 60 fps. Ứng dụng không bao giờ hiển thị "đạt 1080p60" trước khi ffprobe chạy xong.

## 2. Safari / iOS

- **getUserMedia 60 fps:** iPhone 11/12 quay 1080p60 trong app native, nhưng Safari có thể giới hạn `frameRate` ở 30 tuỳ phiên bản iOS. Bậc constraint `exact 60` sẽ ném `OverconstrainedError` và app rơi xuống `ideal 60` → `ideal 30`. `getCapabilities().frameRate.max` (nếu Safari cung cấp) được log; nếu < 60 thì không có cách nào đạt 60 từ web.
- **MediaRecorder:** Safari xuất MP4 (H.264/AAC). `videoBitsPerSecond` là gợi ý; `recorder.videoBitsPerSecond` được log, bitrate thực chỉ biết sau ffprobe.
- **timeslice:** Safari không bắn `dataavailable` đúng chu kỳ (trên Chromium đo được ~1.68 s với timeslice 1000 ms). Watchdog báo `stalled` nếu > 5 s không có chunk. **iOS 26** được báo cáo bắn blob rỗng với timeslice ≤ 100 ms (WebKit bug 301507) và có lỗi file MP4 hỏng (bug 299164); app dùng timeslice 1000 ms và bỏ qua blob rỗng, nhưng lỗi file hỏng chỉ phát hiện được bằng ffprobe sau upload.
- **Ghép chunk thành file:** Chunk từ Safari là các đoạn của một MP4 phân mảnh (moov ở đầu, sau đó moof/mdat). Ghép tuần tự các chunk (đúng thứ tự part) cho ra file hợp lệ trên Chromium (đã kiểm chứng bằng ffprobe trong e2e). Trên Safari iOS **cần kiểm chứng trên máy thật**; nếu ffprobe báo lỗi container, verdict sẽ là `VALIDATION_FAILED` với thông điệp ffprobe.
- **Nền / khoá màn hình / cuộc gọi:** iOS tạm dừng hoặc thu hồi camera khi Safari không ở foreground. Track có thể `mute` (thiếu frame trong file) hoặc `ended` (recorder dừng). App cảnh báo khi `visibilitychange`, tự dừng và lưu phần đã quay khi track `ended` hoặc recorder `unexpected-stop`. **Không thể** tiếp tục quay ở nền từ web.
- **Wake Lock:** Safari 16.4+. Lock mất khi trang ẩn và được xin lại khi hiện. Nếu không hỗ trợ, UI nhắc tắt Auto-Lock; không dùng mẹo phát video ẩn.
- **RAM:** Không có API đọc bộ nhớ tab trên Safari (`performance.memory` chỉ Chrome). App **không đo** RAM mà giới hạn gián tiếp qua `pendingBytes` (≤ 160 MiB trước khi dừng an toàn). Safari có thể lưu Blob lớn ra đĩa; khi máy còn 1–2 GB trống, hành vi phải thử trên máy thật.
- **Nhiệt độ / pin:** Không có API. iOS tự giảm FPS/độ phân giải khi nóng; điều này chỉ nhìn thấy qua Preview FPS giảm và File FPS sau upload. UI không giả vờ đo nhiệt độ.
- **Reload / tab bị kill:** Chunk còn trong RAM (tối đa ≈ `partSize` + hàng đợi) mất vĩnh viễn. App chỉ phục hồi *bookkeeping* (recordingId, uploadId, part đã có ETag) và cho phép hoàn tất file một phần hoặc huỷ. Không lưu video vào IndexedDB/OPFS theo mặc định vì thiết bị thiếu dung lượng; nếu muốn, có thể thêm vùng đệm giới hạn (ví dụ 200 MB) với trade-off: tăng I/O, có thể đầy đĩa, và vẫn không cứu được dữ liệu encoder chưa flush.

## 3. Upload / R2

- **Part cùng kích thước:** R2 yêu cầu mọi part trừ part cuối có đúng cùng độ dài (khác S3). Assembler cắt bằng `Blob.slice()`. Khi tiếp tục phiên (reload), part size giữ nguyên nhờ hằng số `DEFAULT_PART_SIZE`; nếu đổi hằng số giữa chừng, các phiên cũ sẽ không complete được.
- **Presigned URL:** hết hạn 15 phút; nếu một part retry quá lâu, engine ký lại trước mỗi lần PUT nên không dùng URL cũ.
- **ETag:** cần `ExposeHeaders: ETag` trong CORS, nếu không PUT thành công nhưng client không hoàn tất được — lỗi hiển thị rõ.
- **Không retry vô hạn:** 8 lần/part, 6 lần/complete. Offline không tính attempt nhưng tổng thời gian chờ bị giới hạn bởi bộ nhớ hàng đợi (recorder sẽ bị pause rồi dừng).
- **Part thừa:** Nếu R2 giữ part nhiều hơn client khai (hiếm, do retry sau mất phản hồi), server từ chối complete để không mất dữ liệu; client đối chiếu lại bằng list-parts.
- **Validation cần ffprobe trên server** (không chạy trên iPhone). File 60 phút @12 Mbps ≈ 5.4 GB phải được tải về server (mode `download`) hoặc đọc qua HTTP range (mode `url`); cả hai tốn Class B operations và thời gian.

## 3b. Backend `local` (Lightsail)

- Mỗi part đi qua nginx → Node → đĩa; cần `client_max_body_size ≥ 32m` và `proxy_request_buffering off`. Nếu nginx trả 413, iPhone thấy lỗi không retry và dừng quay.
- Ghép part khi complete là thao tác I/O tuần tự (2.7 GB ≈ vài chục giây trên SSD); trong lúc đó bản ghi ở trạng thái `completing`.
- Đĩa đầy là rủi ro chính: app giữ `DISK_RESERVE_BYTES` (2 GiB) và trả 507; phải theo dõi `df` và dọn video cũ. Lightsail không resize disk tại chỗ.
- Một instance = một điểm hỏng; snapshot định kỳ là bắt buộc nếu video quan trọng.

## 4. Những gì không làm (theo spec)

- Không dùng canvas `captureStream` để ép FPS/độ phân giải.
- Không encode lại, không FFmpeg WASM trên iPhone.
- Không base64, không giữ toàn bộ Blob.
- Không progress bar theo %: tổng dung lượng không biết trước; UI chỉ hiện byte đã upload, hàng đợi và tốc độ.
