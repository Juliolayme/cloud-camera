# Ước tính dung lượng và chi phí Cloudflare R2

Giá tham khảo từ trang pricing của Cloudflare (kiểm tra tại thời điểm viết, 12/2026; giá có thể thay đổi):

| Hạng mục | Standard |
| --- | --- |
| Storage | $0.015 / GB-tháng |
| Class A (PutObject, UploadPart, CreateMultipart, Complete, List…) | $4.50 / triệu |
| Class B (GetObject, HeadObject…) | $0.36 / triệu |
| Egress | $0 |
| Free tier mỗi tháng | 10 GB-tháng, 1 triệu Class A, 10 triệu Class B |

## Giả định

- 10 video/ngày, 30 phút/video, 1080p60, bitrate **thực** 12 Mbps video + 0.128 Mbps audio ≈ 12.13 Mbps.
- 30 ngày/tháng → 300 video/tháng.
- Part 12 MiB; lưu trữ **không xoá** trong tháng (tích luỹ), ghi nhận cả trường hợp giữ 12 tháng.
- Validation: 1 HEAD + 1 GET toàn file (mode download) hoặc ~hàng trăm GET range (mode url).

## Dung lượng

- 1 video: 12.13 Mbps × 1800 s / 8 ≈ 2 730 MB ≈ **2.73 GB** (≈ 2.54 GiB).
- 1 ngày: 27.3 GB. 1 tháng: **≈ 819 GB** mới.
- Số part/video: 2.54 GiB / 12 MiB ≈ 217 part.

## Operations mỗi tháng

| Thao tác | Số lượng | Loại |
| --- | --- | --- |
| CreateMultipartUpload | 300 | A |
| UploadPart | 300 × 217 ≈ 65 100 | A |
| ListParts (complete + đối chiếu) | ~600 | A |
| CompleteMultipartUpload | 300 | A |
| HeadObject (complete + validate) | 600 | B |
| GetObject (validate, mode download) | 300 | B |
| Retry (giả định +10 %) | ~6 600 | A |
| **Tổng Class A** | **≈ 73 000** | nằm trong free tier 1 triệu |
| **Tổng Class B** | **≈ 1 000** | nằm trong free tier 10 triệu |

Chi phí operations ≈ **$0** (free tier). Nếu không có free tier: 73 000 × $4.50/1M ≈ $0.33 + Class B ≈ $0.0004.

## Storage

Storage tính theo GB-tháng trung bình. Tháng đầu, dữ liệu tăng tuyến tính từ 0 → 819 GB nên trung bình ≈ 410 GB-tháng:

| Kịch bản | GB-tháng | Chi phí/tháng |
| --- | --- | --- |
| Tháng 1 (tích luỹ dần) | ≈ 410 | ≈ $6.0 (trừ 10 GB free ≈ $6.0) |
| Mỗi tháng ở trạng thái ổn định, giữ video 1 tháng rồi xoá | ≈ 819 | ≈ $12.1 |
| Giữ 12 tháng (sau 1 năm) | ≈ 9 830 | ≈ $147/tháng |

Egress (tải video về) **miễn phí** trên R2, kể cả tải toàn bộ.

## Multipart bỏ dở

Part của upload chưa complete/abort **bị tính storage** cho đến khi abort. Với lifecycle rule abort sau 2 ngày và cron `cleanup:multipart` mỗi giờ, chi phí rò rỉ tối đa ≈ dung lượng các phiên hỏng trong 1–2 ngày (ví dụ 5 phiên hỏng × 2.7 GB × 2/30 tháng ≈ $0.01).

## Chi phí ngoài R2

- Server Node.js + ffprobe: VPS 2 vCPU/4 GB (≈ $12–24/tháng) đủ cho 10 validation/ngày. ffprobe quét 2.7 GB mất ~1–3 phút I/O.
- Ổ tạm cho validation: ≥ 10 GB (một file lớn nhất + dự phòng). Mode `url` không cần ổ tạm nhưng đọc qua HTTP chậm hơn.
- Băng thông server tải file về để validate: 819 GB/tháng từ R2 → server; R2 không tính egress, nhà cung cấp VPS thường không tính ingress.

## Ví dụ tổng (ổn định, giữ video 1 tháng)

| Khoản | Ước tính |
| --- | --- |
| R2 storage | ≈ $12 |
| R2 operations | ≈ $0 (free tier) |
| VPS | ≈ $15 |
| **Tổng** | **≈ $27/tháng** |

Nếu bitrate thực trên iPhone thấp hơn 12 Mbps (thường gặp, Safari có thể chọn 6–10 Mbps), dung lượng và chi phí giảm tương ứng; đọc `overallBitrate` trong report ffprobe để tính lại.
