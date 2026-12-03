# Ước tính dung lượng và chi phí (app iOS, 5–20 người)

Giả định: 1080p60, bitrate **12 Mb/s video + 0.128 Mb/s audio** (preset mặc định của app; 1080p30 ≈ 8 Mb/s → ×0.67),
mỗi người quay **1 phiên/ngày** 30 hoặc 60 phút, **22 ngày làm việc/tháng**, segment xoá sau khi ghép
(dung lượng tạm ≈ 2× một bản ghi, không tính vào lưu trữ). Chỉ tính dung lượng lưu; băng thông upload vào server/bucket thường miễn phí.

Đơn giá dưới đây là **giá tham khảo** đã ghi trong [COST.md](COST.md) (12/2026) — **phải đối chiếu trang giá của AWS/Cloudflare
cho vùng của bạn trước khi quyết định**; không có giá nào được bịa thêm.

## Dung lượng (GB thập phân)

| Người dùng | Phút/ngày/người | GB/bản ghi | GB mới/ngày | GB mới/tháng (22 ngày) | Lưu 7 ngày | Lưu 30 ngày | Lưu 90 ngày |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 5 | 30 | 2.73 | 14 | 300 | 70 GB | 300 GB | 901 GB |
| 5 | 60 | 5.46 | 27 | 600 | 140 GB | 600 GB | 1,801 GB |
| 10 | 30 | 2.73 | 27 | 600 | 140 GB | 600 GB | 1,801 GB |
| 10 | 60 | 5.46 | 55 | 1,201 | 280 GB | 1,201 GB | 3,602 GB |
| 20 | 30 | 2.73 | 55 | 1,201 | 280 GB | 1,201 GB | 3,602 GB |
| 20 | 60 | 5.46 | 109 | 2,401 | 560 GB | 2,401 GB | 7,204 GB |

Ví dụ: 10 người × 30 phút = 2.73 GB × 10 ≈ 27 GB/ngày; giữ 30 ngày ≈ 600 GB ổn định.

## Chi phí lưu trữ/tháng ở trạng thái ổn định (chỉ phần dung lượng)

| Người dùng | Phút | Lưu 7 ngày | Lưu 30 ngày | Lưu 90 ngày |
| --- | --- | --- | --- | --- |
| **Lightsail block storage ≈ $0.1/GB-tháng** | | | | |
| 5 | 30 | $7 | $30 | $90 |
| 5 | 60 | $14 | $60 | $180 |
| 10 | 30 | $14 | $60 | $180 |
| 10 | 60 | $28 | $120 | $360 |
| 20 | 30 | $28 | $120 | $360 |
| 20 | 60 | $56 | $240 | $720 |
| **Lightsail Object Storage (vượt gói) ≈ $0.023/GB-tháng** | | | | |
| 5 | 30 | $2 | $7 | $21 |
| 5 | 60 | $3 | $14 | $41 |
| 10 | 30 | $3 | $14 | $41 |
| 10 | 60 | $6 | $28 | $83 |
| 20 | 30 | $6 | $28 | $83 |
| 20 | 60 | $13 | $55 | $166 |
| **Cloudflare R2 ≈ $0.015/GB-tháng** | | | | |
| 5 | 30 | $1 | $5 | $14 |
| 5 | 60 | $2 | $9 | $27 |
| 10 | 30 | $2 | $9 | $27 |
| 10 | 60 | $4 | $18 | $54 |
| 20 | 30 | $4 | $18 | $54 |
| 20 | 60 | $8 | $36 | $108 |

Cộng thêm: instance Lightsail (≈ $12/tháng cho 2 GB RAM — phải đủ cho ffmpeg ghép 5 GB; cân nhắc 4 GB RAM ≈ $24 nếu 20 người 60 phút),
snapshot nếu cần, và transfer ra khi tải video về (hạn mức 3 TB/tháng của instance). Lightsail Object Storage có gói 250 GB ≈ $5/tháng
đã gồm transfer; vượt mức tính theo GB. R2 egress $0; operations ~300–1300 PUT/HEAD mỗi bản ghi 60 phút (180 segment) — không đáng kể.

## Khuyến nghị
- Lưu 7–30 ngày trên Lightsail (dễ xem/tải, không CORS), xoá hoặc chuyển lưu trữ lạnh sau đó.
- 20 người × 60 phút × 90 ngày (≈ 7.2 TB) không nên để trên block storage ($720/tháng) — dùng Object Storage/R2.
- Đo bitrate thật trên máy (`fileSize / duration` ở trang chi tiết) sau tuần đầu rồi cập nhật bảng.
