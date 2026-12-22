# Kế hoạch app Android Cloud Camera

Mục tiêu: app Android **tương đương app iOS 0.2.2 (build 11)**, dùng nguyên API v1 hiện có của
`https://cloud-camera.duckdns.org`, không đổi API theo kiểu phá vỡ iOS/web.
Mã nằm ở `android/`, package `com.ronganminh.cameracloud`, tên hiển thị **Cloud Camera**.

Trạng thái: đã làm xong giai đoạn A–E (xem [ANDROID.md](ANDROID.md)). Đã chạy trong CI trên emulator; **chưa chạy trên điện thoại Android thật**.
Những chỗ bản làm thật khác kế hoạch được ghi “(thực tế: …)”.

## 1. Kết luận chính

| Câu hỏi | Quyết định |
| --- | --- |
| Ngôn ngữ / UI | Kotlin, Jetpack Compose (Material 3), 1 Activity, Navigation Compose |
| SDK | minSdk 26, targetSdk 37 (Android 17), compileSdk 37.2 (thư viện Compose mới đòi ≥ 37.1), AGP 9.5 (Kotlin tích hợp sẵn), Kotlin 2.5, Gradle 9.9 wrapper, JDK 21 để build (bytecode 17) |
| Camera | **Camera2 trực tiếp**, không dùng CameraX VideoCapture (lý do mục 4) |
| Mã hoá | `MediaCodec` H.264 High (mặc định), (thực tế: bản đầu chỉ H.264, chưa có HEVC); AAC-LC 48 kHz mono 128 kb/s |
| Container segment | **fMP4/CMAF tự viết bằng Kotlin** (init `ftyp+moov`, mỗi segment `moof+mdat`; thực tế không ghi `styp` vì server chỉ nối byte và ffmpeg không cần) — đúng định dạng iOS đang gửi, server chỉ nối byte + `ffmpeg -c copy` |
| Chiều video | Buffer giữ nguyên chiều sensor (1920×1080), xoay ghi bằng **ma trận `tkhd`** như iOS; góc tính từ hướng cầm máy lúc bắt đầu quay + hướng sensor + camera trước/sau; có unit test |
| Tải lên | Trong lúc quay: uploader chạy trong tiến trình. Sau khi rời app / bị kill: **WorkManager** (worker thường, không foreground service) |
| Lưu cục bộ | SQLite (`SQLiteOpenHelper` của framework) cho bản ghi/segment/tệp; tệp segment trong `filesDir` |
| Token | AES-256-GCM với khoá trong **Android Keystore**, ciphertext trong SharedPreferences (EncryptedSharedPreferences đã bị Google đánh dấu deprecated, nên làm trực tiếp với Keystore — cùng mức bảo vệ) |
| Thư viện | Chỉ AndroidX/Jetpack (Compose, WorkManager, Media3 ExoPlayer để xem HLS/MP4, Photo Picker) + thư viện Kotlin chính thức (coroutines, kotlinx.serialization). **Không** OkHttp/Retrofit/Coil/Firebase/analytics/quảng cáo — HTTP bằng `HttpURLConnection` |
| Server | **Không cần thay đổi.** `clientInfo.model/osVersion` và `device.model/osVersion` đã là chuỗi tự do (`Pixel 8`, `Android 15`). Admin hiển thị model thô khi không có trong bảng tên iPhone |

## 2. API v1 app Android dùng (giống iOS)

Mọi request có `Authorization: Bearer <access>` trừ khi ghi chú. 401 → gọi refresh một lần rồi thử lại; refresh lỗi → về màn đăng nhập.

| Chức năng | Endpoint | Ghi chú |
| --- | --- | --- |
| Đăng nhập | `POST /api/v1/auth/login` `{username,password,device:{deviceId,model,osVersion,appVersion,name}}` | không bearer; trả `{user,device,tokens}` |
| Tự đăng ký | `POST /api/v1/auth/register` (cùng body) | 201; lỗi `USERNAME_TAKEN`, `BAD_USERNAME`, `WEAK_PASSWORD`, `RATE_LIMITED`, `REGISTRATION_CLOSED` |
| Refresh | `POST /api/v1/auth/refresh` `{refreshToken}` | không bearer; xoay vòng refresh token |
| Đăng xuất | `POST /api/v1/auth/logout` | |
| Tài khoản | `GET /api/v1/me` → `storage{usedBytes,quotaBytes}`, `settings{segmentIntervalSec,qualityModes}` | |
| Xoá tài khoản | `DELETE /api/v1/me` | 409 `LAST_ADMIN` |
| Tạo bản ghi | `POST /api/v1/recordings` `{width,height,targetFps,videoBitrate,audio,segmentIntervalSec,clientInfo{model,osVersion,appVersion,qualityMode,formatDescription,codec}}` | 413 `QUOTA_EXCEEDED`, 429 `TOO_MANY_ACTIVE` |
| Đăng ký segment | `POST /api/v1/recordings/:id/segments` `{seq,kind:init|media,size,durationMs,ptsStartMs,ptsEndMs,sha256}` | trả `upload{url,method,headers}` hoặc `alreadyVerified` |
| Gửi byte | `PUT upload.url` với `upload.headers` + `Content-Length` | URL tương đối (storage local) → gửi kèm Bearer; URL tuyệt đối (S3 presigned) → **không** gửi Bearer |
| Xác nhận | `POST …/segments/:seq/confirm` `{etag}` | chỉ xoá bản cục bộ sau khi `verified` |
| Heartbeat | `POST …/heartbeat` (LiveStats) mỗi `heartbeatIntervalSec` (5 s) | fps đo được, pin, nhiệt (map `PowerManager.currentThermalStatus`), dung lượng trống, mạng |
| Kết thúc | `POST …/finish` `{segmentCount,durationMs,partial}` | server ghép khi đủ segment |
| Huỷ | `POST …/abort` | |
| Danh sách / chi tiết | `GET /api/v1/recordings`, `GET /api/v1/recordings/:id` | |
| Xem | `GET /api/v1/recordings/:id/playback` → `hls` (playlist.m3u8) hoặc `file` | Media3 ExoPlayer, header Bearer |
| Ảnh thu nhỏ | `GET /api/recordings/:id/thumbnail` | |
| Tải về | `GET /api/recordings/:id/download` | redirect sang host khác → bỏ Bearer (bài học từ iOS commit 586122e) |
| Tải tệp từ máy | `POST /api/v1/files` `{name,contentType,size,mediaType,takenAt}` → `chunkSize`; rồi mỗi chunk n=1…N như segment (`kind:media`), `finish{segmentCount:N}` | chunk n phải đúng `chunkSize` trừ chunk cuối |

## 3. Màn hình (đối chiếu iOS)

| iOS | Android | API |
| --- | --- | --- |
| LoginView (đăng nhập / tạo tài khoản, quy tắc tên ≥3, mật khẩu ≥4, link Điều khoản/Quyền riêng tư) | `LoginScreen` | login, register |
| CameraView (preview, nút quay, đổi camera, HUD: độ phân giải/fps thật/thời lượng/segment chờ/tốc độ tải/pin/nhiệt, banner hạn mức) | `CameraScreen` | recordings, segments, heartbeat, finish |
| LibraryView + RecordingDetailView (máy + server, trạng thái tải, xem, lưu về Ảnh, chia sẻ) | `LibraryScreen`, `RecordingDetailScreen` | recordings, playback, download, thumbnail |
| UploadView (chọn ảnh/video, tiến độ, giải phóng dung lượng) | `UploadScreen` dùng **Photo Picker** (`PickVisualMedia`, không cần quyền đọc bộ nhớ) | files, segments, finish |
| SettingsView (tài khoản, dung lượng/hạn mức, chất lượng, âm thanh, đăng xuất, Xoá tài khoản 2 bước, link /privacy /terms /support, nhật ký) | `SettingsScreen` | me, logout, DELETE me |

Khác biệt bắt buộc do nền tảng:
- **Giải phóng dung lượng sau khi tải lên:** Photo Picker chỉ cho quyền đọc, không xoá được ảnh gốc. iOS có nút xoá khỏi máy (xin quyền thư viện đầy đủ). Android bản đầu **không** xoá ảnh gốc (giữ đúng nguyên tắc quyền tối thiểu); có thể thêm sau bằng `MediaStore.createDeleteRequest` (người dùng xác nhận từng lần, không cần quyền).
- **Lưu về Thư viện ảnh:** API 29+ ghi qua `MediaStore` không cần quyền; API 26–28 cần `WRITE_EXTERNAL_STORAGE` (khai `maxSdkVersion="28"`).

## 4. Camera + segment (phần khó nhất)

### 4.1 Vì sao Camera2, không CameraX VideoCapture
- `VideoCapture` của CameraX chỉ ghi MP4 thường qua `MediaMuxer` vào một tệp, không chia segment, không fMP4. Server cần init + media segment CMAF để tải lên trong lúc quay và để ghép bằng `-c copy`.
- Cần **hai surface đồng thời**: preview (`SurfaceView`) + input surface của `MediaCodec`, với `CONTROL_AE_TARGET_FPS_RANGE = [60,60]`. Camera2 làm việc này trực tiếp; CameraX chỉ làm được qua Camera2Interop + hack surface.

### 4.2 Đường ống
```
Camera2 ──► SurfaceView (preview, Compose AndroidView)
        └─► MediaCodec H.264/HEVC (input Surface) ─► EncodedSample ┐
AudioRecord 48k mono ─► MediaCodec AAC ────────────► EncodedSample ┴► SegmentCutter ─► Fmp4Writer ─► seg-00000.mp4 (init)
                                                                                             └► seg-00001.m4s …
                                                                                                   ▼
                                                                                      SQLite queue ─► Uploader
```
- `KEY_I_FRAME_INTERVAL` = khoảng segment; ngoài ra gửi `PARAMETER_KEY_REQUEST_SYNC_FRAME` đúng ranh giới. `SegmentCutter` cắt segment tại keyframe video đầu tiên ≥ ranh giới, audio đi theo PTS. `KEY_MAX_B_FRAMES = 0` (giống iOS: không B-frame → DTS = PTS, `trun` đơn giản).
- **Init segment** (seq 0): `ftyp(iso6 cmfc)` + `moov` (`mvhd`, `trak` video: `tkhd` có ma trận xoay, `avcC`/`hvcC` từ CSD của encoder; `trak` audio: `esds` từ CSD AAC; `mvex/trex`). Chỉ ghi được khi encoder trả `INFO_OUTPUT_FORMAT_CHANGED`.
- **Media segment**: `moof` (`mfhd` seq, `traf` mỗi track: `tfhd` default-base-is-moof, `tfdt` baseMediaDecodeTime, `trun` duration/size/flags/composition offset) + `mdat`. Timescale video 90000, audio 48000.
- Segment chỉ được đưa vào hàng đợi tải lên khi đã `fsync` và đóng; segment đang ghi dở khi app bị kill sẽ bị bỏ.
- `Fmp4Writer` là Kotlin thuần (module JVM `:media`), test được không cần Android.

### 4.3 Chiều video (bài học iOS 0.2.2)
- Buffer encoder luôn là chiều sensor 1920×1080, không xoay pixel (không tốn CPU).
- Góc `tkhd` = `(sensorOrientation + sign·deviceRotation + 360) % 360`, với `sign = +1` camera sau, `−1` camera trước (công thức chuẩn của Android cho JPEG/MediaRecorder). `deviceRotation` lấy từ `OrientationEventListener` (cảm biến, không phải hướng UI vì UI khoá dọc), làm tròn về 0/90/180/270, chốt lúc bấm quay.
- Camera trước: luồng tới encoder **không bị lật gương** (ghi đúng như ống kính thấy, giống iOS). Chỉ preview được lật gương cho dễ nhìn.
- Preview: `SurfaceView` + biến đổi theo `sensorOrientation`/hướng hiển thị.
- Unit test bảng đầy đủ: 2 camera × 4 hướng × sensor 90/270 → góc mong đợi; test ma trận `tkhd` đúng 4 giá trị chuẩn ISO (0/90/180/270); e2e kiểm tra `ffprobe` đọc ra `rotation`/displaymatrix đúng.

### 4.4 Rủi ro 60 fps trên Android
| Rủi ro | Xử lý |
| --- | --- |
| Nhiều máy không liệt kê `[60,60]` trong `CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES` ở 1080p (chỉ hỗ trợ 60 trong high-speed session hoặc chỉ app camera hệ thống được dùng) | Chọn dải `[60,60]` nếu có; không có thì `[30,30]` và **báo rõ trên HUD + gửi `qualityMode`/`formatDescription` đúng thực tế** (không bao giờ nói 60 khi không phải) |
| Có `[60,60]` nhưng bị giới hạn khi ghép 2 stream (preview + encoder) | Kiểm `StreamConfigurationMap.getOutputMinFrameDuration(1920×1080)` ≤ 16.67 ms cho cả 2 surface; preview dùng kích thước nhỏ hơn nếu cần |
| Constrained high-speed session (120/240) | Không dùng: chỉ cho phép đúng 1–2 surface, preview bị giới hạn, máy rẻ không có |
| Encoder không theo kịp 60 fps 1080p (máy yếu) | `MediaCodecInfo.VideoCapabilities.areSizeAndRateSupported(1920,1080,60)`; đo fps thật trên HUD và heartbeat; gợi ý hạ chất lượng như iOS (không tự hạ) |
| Đèn yếu: AE kéo dài phơi sáng dưới 60 fps | Dải cố định `[60,60]` buộc AE giữ 60 (ảnh tối hơn); HUD hiển thị fps đo được |
| Nhiệt / tiết kiệm pin | `PowerManager.addThermalStatusListener` (API 29+) gửi trong heartbeat; cảnh báo trên HUD |
| HEVC encoder lỗi trên một số chip | Mặc định H.264; HEVC là tuỳ chọn |
| Không có máy thật trong CI | Emulator không quay 60 fps thật. Kết quả 60 fps **chỉ được xác nhận trên máy thật** và sẽ ghi rõ là chưa kiểm khi chưa có |

## 5. Tải lên, nền, phục hồi
- Hàng đợi SQLite: `recording(local_id, server_id, state, …)`, `segment(recording, seq, kind, path, size, sha256, state: queued|uploading|uploaded|verified, attempts, next_try_at)`.
- Trong lúc quay: uploader trong tiến trình, tối đa 2 PUT song song, thử lại với backoff, giới hạn dung lượng chờ (backpressure như iOS).
- **Chỉ quay ở foreground.** Rời app khi đang quay → dừng quay, kết thúc segment hiện tại, đánh dấu chờ `finish`.
- Sau khi rời app / tắt máy / bị kill: `WorkManager` unique work `upload`, ràng buộc có mạng, worker thường (≤ 10 phút mỗi lần chạy, tự xếp lịch lại khi còn việc). **Không foreground service** → không cần `FOREGROUND_SERVICE` / `POST_NOTIFICATIONS`. Đánh đổi: Android có thể trì hoãn worker khi máy ngủ sâu; ghi rõ trong ANDROID.md.
- Phục hồi khi mở lại app: bản ghi còn trạng thái `recording` → segment đã đóng vẫn tải lên, gọi `finish{partial:true, segmentCount: seq cuối đã đóng}`.

## 6. Quyền (tối thiểu)
| Quyền | Vì sao |
| --- | --- |
| `CAMERA`, `RECORD_AUDIO` | quay (runtime) |
| `INTERNET` | API |
| `ACCESS_NETWORK_STATE`, `WAKE_LOCK`, `RECEIVE_BOOT_COMPLETED` | do WorkManager tự gộp vào manifest (quyền thường, không hỏi người dùng) |
| `WRITE_EXTERNAL_STORAGE` `maxSdkVersion=28` | chỉ để lưu video về thư viện trên Android 8–9 |
Không xin: vị trí, danh bạ, đọc bộ nhớ (Photo Picker không cần), thông báo, foreground service. `FOREGROUND_SERVICE` do WorkManager gộp vào sẽ bị gỡ bằng `tools:node="remove"`.

## 7. Cấu trúc mã
```
android/
  settings.gradle.kts, build.gradle.kts, gradle/libs.versions.toml, gradlew
  media/   (Kotlin/JVM thuần) Fmp4Writer, SegmentCutter, Mp4Boxes, Rotation, FileChunkPlan + test JVM
  app/     (Android) ui/ (Compose screens), api/ (HttpURLConnection client, DTO kotlinx.serialization),
           auth/ (TokenStore Keystore), camera/ (Camera2Controller, VideoEncoder, AudioEncoder),
           upload/ (UploadQueue SQLite, Uploader, UploadWorker), recovery/, res/values{,-vi}/strings.xml
  tools/segtool (JVM) – ghép H.264/AAC thô thành segment bằng chính :media, dùng cho e2e
```

## 8. Kiểm thử
- Unit test JVM (`:media`, logic `:app` không phụ thuộc Android): box MP4, cắt segment, xoay, kế hoạch chunk, map lỗi API, quy tắc tên/mật khẩu.
- **e2e segments Android** (`tests/e2e/run-android-segments-e2e.mjs`): ffmpeg sinh H.264 1080p60 + AAC thô → `segtool` (cùng `Fmp4Writer` của app) tạo init + N segment → đi qua API thật của server test (register → PUT → confirm → finish) → ghép → `ffprobe` → yêu cầu `PASS_1080P_60` và rotation đúng. Chạy trong CI như `e2e-segments`.
- CI: job `android` (build debug APK, unit test, lint, upload APK artifact); smoke test trên emulator (mở app, màn đăng nhập hiện ra) nếu thời gian CI cho phép. Workflow `android-release` chạy tay, ký AAB khi có secrets.
- **Không có kiểm thử trên máy Android thật** cho tới khi chủ dự án chạy thử; mọi báo cáo sẽ ghi rõ.

## 9. Giai đoạn
| | Nội dung | Xong khi |
| --- | --- | --- |
| A | Kế hoạch này | commit + CI xanh |
| B | Khung project, đăng nhập/đăng ký, token Keystore, /me, CI build APK + release workflow | APK build trong CI, unit test qua |
| C | Camera2 + encoder + fMP4 + upload + WorkManager + phục hồi + HUD + e2e ffprobe | e2e Android segments `PASS_1080P_60` trong CI |
| D | Thư viện, Tải lên (Photo Picker), Cài đặt, Xoá tài khoản, song ngữ | |
| E | Test, lint sạch, `docs/ANDROID.md`, `docs/PLAY-STORE.md` | |
