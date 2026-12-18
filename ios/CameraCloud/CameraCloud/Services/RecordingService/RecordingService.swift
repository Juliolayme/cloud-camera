import Foundation
import AVFoundation
import UIKit
import Combine

/// Orchestrates one recording: server session → writer → segments → upload queue. Also owns the
/// safety rails of spec §5/§7: heartbeat, idle-timer, interruption / thermal / disk / backpressure
/// stop-safe. "Stop safe" always means: finish the writer so the last segment is complete, keep
/// everything recorded so far, and let the uploader continue.
@MainActor
final class RecordingService: ObservableObject {
    enum Phase: Equatable { case idle, preparing, recording, stopping }

    struct HUD: Equatable {
        var requestedFps = 0
        var lockedFps = 0            // camera frame-duration lock
        var measuredFps = 0.0        // capture callback cadence
        var writerFps = 0.0          // frames appended / elapsed
        var droppedFrames = 0
        var elapsedMs: Int64 = 0
        var segments = 0
        var generatedBytes: Int64 = 0
        var generationMbps = 0.0
        var pressure: PressureLevel = .ok
    }

    @Published private(set) var phase: Phase = .idle
    @Published private(set) var current: LocalRecording?
    @Published private(set) var hud = HUD()
    @Published private(set) var warning: String?
    @Published private(set) var errorMessage: String?
    @Published private(set) var suggestedPreset: QualityPreset?

    let camera: CameraService
    private let api: APIClient
    private let store: RecordingStore
    private let settings: AppSettings
    private let uploads: UploadService
    private var writer: SegmentWriting?
    private var startedAt: Date?
    private var ticker: Timer?
    private var heartbeatTick = 0
    private var lastWarningAt: Date?

    init(camera: CameraService, api: APIClient, store: RecordingStore, settings: AppSettings, uploads: UploadService) {
        self.camera = camera; self.api = api; self.store = store; self.settings = settings; self.uploads = uploads
        camera.onEvent = { [weak self] e in Task { @MainActor in self?.handle(e) } }
    }

    var isRecording: Bool { phase == .recording || phase == .preparing || phase == .stopping }

    // MARK: start / stop

    func start(deviceInfo: DeviceInfoDTO) async {
        guard phase == .idle, let sel = camera.selected else { return }
        errorMessage = nil; warning = nil; suggestedPreset = nil
        phase = .preparing
        let preset = settings.quality
        let width = sel.format.width, height = sel.format.height, fps = sel.achievedFps
        let bitrate = preset.defaultBitrate
        let localId = UUID().uuidString.lowercased()
        var rec = LocalRecording(localId: localId, serverId: nil, state: .creating, createdAt: Date(), width: width, height: height, requestedFps: fps,
                                 bitrate: bitrate, segmentIntervalSec: settings.segmentIntervalSec, segmentCount: nil, durationMs: 0, finishedAt: nil,
                                 error: nil, serverStatus: nil, validationStatus: nil, fileSize: nil)
        store.insert(rec)
        current = rec

        // Pre-flight rails (spec §7): never start into a full disk / full queue.
        let bp = Backpressure(pendingQuotaBytes: settings.pendingQuotaBytes)
        if bp.level(pendingBytes: uploads.pendingBytes, freeDiskBytes: DiskSpace.available()) == .stop {
            fail(String(localized: "Hàng đợi upload hoặc dung lượng máy đã đầy. Chờ upload xong rồi quay tiếp."), abortLocal: true); return
        }

        do {
            let info = CreateRecordingRequest.ClientInfo(model: deviceInfo.model, osVersion: deviceInfo.osVersion, appVersion: deviceInfo.appVersion,
                                                         qualityMode: preset.rawValue, formatDescription: sel.format.description, codec: SegmentWriter.codecName)
            let res = try await api.createRecording(CreateRecordingRequest(width: width, height: height, targetFps: Double(fps), videoBitrate: bitrate,
                                                                           audio: settings.audioEnabled, segmentIntervalSec: settings.segmentIntervalSec, clientInfo: info))
            rec.serverId = res.recording.id
            rec.segmentIntervalSec = res.segmentIntervalSec
        } catch {
            let msg = error.localizedDescription
            let hint = msg.contains("TOO_MANY_ACTIVE") ? String(localized: "\nVào Thư viện › Máy chủ, mở phiên đang treo và bấm \"Huỷ phiên trên máy chủ\".") : ""
            fail(String(localized: "Không tạo được phiên quay trên máy chủ: \(msg)\(hint)"), abortLocal: true); return
        }

        let cfg = WriterConfig(width: width, height: height, fps: fps, videoBitrate: bitrate, segmentIntervalSec: rec.segmentIntervalSec,
                               audio: settings.audioEnabled, audioSettings: settings.audioEnabled ? camera.recommendedAudioSettings() : nil,
                               transform: Self.transform(for: OrientationTracker.shared.current, position: camera.position))
        let w = SegmentWriter(config: cfg, outputDir: FileLayout.recordingDir(localId))
        w.delegate = self
        do { try w.start() } catch { fail(String(localized: "Không khởi tạo được bộ ghi: \(error.localizedDescription)"), abortLocal: true); return }
        writer = w

        rec.state = .recording
        store.update(rec)
        current = rec
        startedAt = Date()
        hud = HUD(requestedFps: preset.fps, lockedFps: fps)
        camera.resetCounters()
        camera.sampleSink = { [weak w] buf, type in w?.append(buf, type: type) }
        phase = .recording
        UIApplication.shared.isIdleTimerDisabled = true
        heartbeatTick = 0
        ticker = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in Task { @MainActor in self?.tick() } }
        Log.app.ui("rec", "bắt đầu \(localId.prefix(8)) server \(rec.serverId?.prefix(8) ?? "-") \(width)×\(height)@\(fps) \(bitrate / 1_000_000) Mb/s")
    }

    /// Normal stop (user) or stop-safe (rails). The last segment is flushed before the recording moves to `uploading`.
    func stop(reason: String? = nil) {
        guard phase == .recording, var rec = current, let w = writer else { return }
        phase = .stopping
        camera.sampleSink = nil
        ticker?.invalidate(); ticker = nil
        UIApplication.shared.isIdleTimerDisabled = false
        rec.state = .stopping
        if let reason { rec.error = reason; warning = reason }
        store.update(rec); current = rec
        let elapsed = startedAt.map { Int64(Date().timeIntervalSince($0) * 1000) } ?? 0
        Log.app.ui("rec", "dừng\(reason.map { " (\($0))" } ?? "")")
        w.finish { [weak self] err in
            Task { @MainActor in
                guard let self, var rec = self.current else { return }
                rec.segmentCount = w.mediaSegmentCount
                rec.durationMs = elapsed
                rec.state = .uploading
                if let err { rec.error = (rec.error.map { $0 + "; " } ?? "") + err.localizedDescription }
                self.store.update(rec)
                self.current = rec
                self.writer = nil
                self.phase = .idle
                self.uploads.maybeFinish(recordingLocalId: rec.localId)
                self.uploads.pump()
                Log.app.ui("rec", "writer đóng: \(w.mediaSegmentCount) segment, \(Fmt.duration(ms: elapsed))")
            }
        }
    }

    private func fail(_ message: String, abortLocal: Bool) {
        errorMessage = message
        Log.app.ui("rec", "LỖI: \(message)")
        if var rec = current {
            if abortLocal, rec.serverId == nil {
                store.delete(recording: rec.localId)
                try? FileManager.default.removeItem(at: FileLayout.recordingDir(rec.localId))
            } else {
                rec.state = .failed; rec.error = message; store.update(rec)
            }
        }
        current = nil
        writer = nil
        phase = .idle
        UIApplication.shared.isIdleTimerDisabled = false
    }

    // MARK: rails

    private func tick() {
        guard phase == .recording, let startedAt else { return }
        var h = hud
        h.elapsedMs = Int64(Date().timeIntervalSince(startedAt) * 1000)
        h.measuredFps = camera.measuredFps
        h.droppedFrames = camera.droppedFrames
        if let w = writer, h.elapsedMs > 0 { h.writerFps = Double(w.appendedVideoFrames) / (Double(h.elapsedMs) / 1000) }
        if h.elapsedMs > 0 { h.generationMbps = Double(h.generatedBytes) * 8 / (Double(h.elapsedMs) / 1000) / 1_000_000 }

        let bp = Backpressure(pendingQuotaBytes: settings.pendingQuotaBytes)
        let free = DiskSpace.available()
        h.pressure = bp.level(pendingBytes: uploads.pendingBytes, freeDiskBytes: free)
        hud = h

        switch h.pressure {
        case .stop:
            stop(reason: free < bp.minFreeDiskBytes ? String(localized: "Dung lượng máy sắp hết, đã dừng an toàn") : String(localized: "Hàng đợi upload vượt hạn mức (\(Fmt.bytes(settings.pendingQuotaBytes))), đã dừng an toàn"))
            return
        case .warn:
            warnOnce(String(localized: "Upload chậm hơn tốc độ quay: \(Fmt.bytes(uploads.pendingBytes)) đang chờ."))
            if settings.allowQualityDowngradeHint, let d = settings.quality.downgrade { suggestedPreset = d }
        case .ok:
            break
        }
        if Backpressure.fallingBehind(generationBps: h.generationMbps * 1_000_000, uploadBps: uploads.uploadMbps * 1_000_000, pendingSegments: uploads.pendingCount) {
            warnOnce(String(localized: "Mạng upload (\(Fmt.mbps(uploads.uploadMbps * 1_000_000))) chậm hơn tốc độ quay (\(Fmt.mbps(h.generationMbps * 1_000_000)))."))
        }
        if UIDevice.current.batteryState == .unplugged, UIDevice.current.batteryLevel >= 0, UIDevice.current.batteryLevel < 0.1 {
            warnOnce(String(localized: "Pin yếu, hãy cắm sạc."))
        }
        heartbeatTick += 1
        if heartbeatTick % 5 == 0 { sendHeartbeat(h, free: free) }
    }

    private func warnOnce(_ message: String) {
        if let t = lastWarningAt, Date().timeIntervalSince(t) < 15, warning != nil { return }
        warning = message
        lastWarningAt = Date()
        Log.app.ui("rec", "CẢNH BÁO: \(message)")
    }

    private func sendHeartbeat(_ h: HUD, free: Int64) {
        guard let id = current?.serverId else { return }
        let thermal: String
        switch ProcessInfo.processInfo.thermalState { case .nominal: thermal = "nominal"; case .fair: thermal = "fair"; case .serious: thermal = "serious"; case .critical: thermal = "critical"; @unknown default: thermal = "unknown" }
        let stats = LiveStatsDTO(elapsedMs: h.elapsedMs, measuredFps: h.writerFps, droppedFrames: h.droppedFrames, pendingBytes: uploads.pendingBytes,
                                 pendingSegments: uploads.pendingCount, uploadedBytes: uploads.uploadedBytesSession, uploadMbps: uploads.uploadMbps,
                                 batteryLevel: UIDevice.current.batteryLevel >= 0 ? Double(UIDevice.current.batteryLevel) : nil,
                                 lowPowerMode: ProcessInfo.processInfo.isLowPowerModeEnabled, thermalState: thermal, freeDiskBytes: free,
                                 network: uploads.network, lastSegmentSeq: uploads.lastVerifiedSeq)
        Task { _ = try? await api.heartbeat(recordingId: id, stats) }
    }

    private func handle(_ e: CameraEvent) {
        switch e {
        case let .interrupted(reason):
            if phase == .recording { stop(reason: String(localized: "Camera bị gián đoạn (\(reason)), đã dừng an toàn")) }
        case .interruptionEnded:
            camera.start()
        case let .runtimeError(msg):
            if phase == .recording { stop(reason: String(localized: "Lỗi camera: \(msg)")) } else { errorMessage = msg }
        case .audioInterrupted:
            if phase == .recording { stop(reason: String(localized: "Âm thanh bị gián đoạn (cuộc gọi?), đã dừng an toàn")) }
        case .audioRouteChanged:
            break
        case let .thermal(state):
            if state == .critical, phase == .recording { stop(reason: String(localized: "Máy quá nóng, đã dừng an toàn")) }
            else if state == .serious { warnOnce(String(localized: "Máy đang nóng; cân nhắc hạ chất lượng.")) }
        }
    }

    /// Rotation written as track metadata (no per-frame cost). The capture connection delivers landscapeRight
    /// buffers (upright with the home side on the right = UIDeviceOrientation.landscapeLeft) for both cameras.
    /// The front camera is not mirrored and looks the other way, so its image's left/right sides point to the
    /// opposite edges of the phone: landscape is the same as the back camera, but portrait turns the other way.
    nonisolated static func transform(for orientation: UIDeviceOrientation, position: CameraService.Position) -> CGAffineTransform {
        let quarter: CGFloat = position == .front ? -.pi / 2 : .pi / 2
        switch orientation {
        case .landscapeLeft: return .identity
        case .landscapeRight: return CGAffineTransform(rotationAngle: .pi)
        case .portraitUpsideDown: return CGAffineTransform(rotationAngle: -quarter)
        default: return CGAffineTransform(rotationAngle: quarter)   // portrait
        }
    }
}

extension RecordingService: SegmentWriterDelegate {
    nonisolated func segmentWriter(_ writer: SegmentWriting, didClose segment: ClosedSegment) {
        Task { @MainActor in
            guard let rec = self.current else { return }
            self.hud.segments = writer.mediaSegmentCount
            self.hud.generatedBytes += segment.size
            self.uploads.enqueue(segment, recordingLocalId: rec.localId)
        }
    }

    nonisolated func segmentWriter(_ writer: SegmentWriting, didFail error: Error) {
        Task { @MainActor in
            if self.phase == .recording { self.stop(reason: String(localized: "Bộ ghi lỗi: \(error.localizedDescription)")) }
        }
    }
}
