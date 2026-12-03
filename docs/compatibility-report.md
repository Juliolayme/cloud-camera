# Báo cáo tương thích thiết bị (mẫu — chưa có số liệu)

Điền sau mỗi vòng QA trên máy thật. Mọi ô trống nghĩa là **chưa đo**. Không ghi số ước lượng.

| Ngày | Máy / iOS | App build | Server (local/s3) | Preset | Camera khoá (fps) | Writer fps (30 phút) | Rớt frame | Nhiệt tối đa | Pin /30 phút | Verdict server | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | iPhone 11 / iOS | | | 1080p60 | | | | | | | |
| | iPhone 11 / iOS | | | 1080p30 | | | | | | | |
| | iPhone 12 / iOS | | | 1080p60 | | | | | | | |
| | iPhone 12 / iOS | | | 1080p30 | | | | | | | |

Nguồn số liệu: HUD (*khoá*, *Writer*, *rớt*), sheet *Nhật ký* (dòng `camera`/`writer`/`thermal`), admin › Live, trang chi tiết (ffprobe).

## Kết quả ma trận QA ([testflight-release.md](testflight-release.md) §5)

| # | iPhone 11 | iPhone 12 | Ghi chú |
| --- | --- | --- | --- |
| Q1 | | | |
| Q2 | | | |
| … | | | |

## Quyết định sau QA
- Preset mặc định cho đội: ☐ 1080p60 ☐ 1080p30 (lý do: …)
- `SEGMENT_INTERVAL_SEC`: … s
- Lỗi mở: …
