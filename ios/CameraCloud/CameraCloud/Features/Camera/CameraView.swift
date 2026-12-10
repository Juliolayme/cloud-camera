import SwiftUI
import AVFoundation

@MainActor
struct CameraView: View {
    @EnvironmentObject private var app: AppState
    @Environment(\.scenePhase) private var scenePhase
    @ObservedObject private var recorder: RecordingService
    @ObservedObject private var camera: CameraService
    @ObservedObject private var uploads: UploadService
    @ObservedObject private var settings: AppSettings
    @State private var position: CameraService.Position = .back
    @State private var permissionDenied = false
    @State private var configuring = false
    @State private var showLog = false
    @AppStorage("camera.hudDetailed") private var hudDetailed = false

    init() {
        let a = AppState.shared
        _recorder = ObservedObject(wrappedValue: a.recorder); _camera = ObservedObject(wrappedValue: a.camera); _uploads = ObservedObject(wrappedValue: a.uploadService); _settings = ObservedObject(wrappedValue: a.settings)
    }

    var body: some View {
        ZStack {
            CameraPreview(session: camera.session).ignoresSafeArea()
            VStack(alignment: .leading, spacing: 0) {
                hud.padding(12)
                Spacer()
                if let w = recorder.warning ?? recorder.errorMessage ?? uploads.quotaMessage ?? camera.lastError {
                    banner(w, color: recorder.errorMessage != nil ? .red : .orange)
                }
                if let s = recorder.suggestedPreset, !recorder.isRecording {
                    Button("Gợi ý: hạ xuống \(s.label) cho lần quay sau") { settings.quality = s }
                        .font(.footnote).buttonStyle(.borderedProminent).tint(.orange).padding(.horizontal)
                }
                controls.padding(.bottom, 24)
            }
            if permissionDenied { permissionOverlay }
        }
        .background(Color.black)
        .task { await setupCamera() }
        .onChange(of: settings.quality) { _ in Task { await configure() } }
        .onChange(of: settings.audioEnabled) { _ in Task { await configure() } }
        .onChange(of: uploads.quotaMessage) { msg in
            // Server storage quota reached: stop safely; what was recorded stays queued on the phone.
            if let msg, recorder.phase == .recording { recorder.stop(reason: msg) }
        }
        .onChange(of: scenePhase) { phase in
            if phase != .active, recorder.phase == .recording { recorder.stop(reason: String(localized: "App ra nền, đã dừng an toàn")) }
            if phase == .active, !camera.isRunning, !permissionDenied { camera.start() }
        }
        .sheet(isPresented: $showLog) { LogView() }
    }

    // MARK: HUD
    // Compact by default (time, quality, what is waiting to upload); tap for the technical numbers
    // (spec §5: requested / locked / measured / written).

    private var hud: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                if recorder.phase == .recording { Circle().fill(.red).frame(width: 10, height: 10) }
                Text(recorder.phase == .recording ? "REC \(Fmt.duration(ms: recorder.hud.elapsedMs))" : (recorder.phase == .stopping ? "Đang dừng…" : "Sẵn sàng"))
                    .font(.headline.monospacedDigit())
                if let sel = camera.selected {
                    Text("\(sel.format.height)p · \(sel.achievedFps) fps").font(.caption.weight(.semibold))
                        .padding(.horizontal, 6).padding(.vertical, 2).background(.white.opacity(0.18)).cornerRadius(4)
                    if !sel.meetsRequest {
                        Text("thiếu \(sel.requested.height)p\(sel.requested.fps)").font(.caption2).padding(3).background(.orange.opacity(0.8)).cornerRadius(4)
                    }
                } else {
                    Text(configuring ? "Đang cấu hình camera…" : "Chưa có camera").font(.caption)
                }
                Image(systemName: hudDetailed ? "chevron.up" : "info.circle").font(.caption).foregroundStyle(.white.opacity(0.7))
            }
            if uploads.pendingBytes > 0 || recorder.phase == .recording {
                HStack(spacing: 6) {
                    Image(systemName: "icloud.and.arrow.up")
                    Text(uploads.pendingBytes > 0 ? "Chờ tải lên \(Fmt.bytes(uploads.pendingBytes))" : "Đã tải lên hết")
                    Text("· \(networkLabel)")
                    if uploads.pendingBytes > 0, uploads.uploadMbps > 0 { Text("· \(Fmt.mbps(uploads.uploadMbps * 1_000_000))") }
                }
            }
            if hudDetailed { hudDetails }
        }
        .font(.caption.monospacedDigit())
        .foregroundStyle(.white)
        .padding(8)
        .background(.black.opacity(0.45))
        .cornerRadius(8)
        .contentShape(Rectangle())
        .onTapGesture { withAnimation(.easeOut(duration: 0.15)) { hudDetailed.toggle() } }
        .accessibilityAddTraits(.isButton)
        .accessibilityHint(hudDetailed ? "Ẩn thông số kỹ thuật" : "Hiện thông số kỹ thuật")
    }

    @ViewBuilder private var hudDetails: some View {
        if let sel = camera.selected {
            Text("Yêu cầu \(settings.quality.rawValue) · Camera \(sel.format.width)×\(sel.format.height) khoá \(sel.achievedFps) fps")
            Text("Capture \(camera.measuredFps, specifier: "%.1f") fps · Writer \(recorder.hud.writerFps, specifier: "%.1f") fps · rớt \(recorder.hud.droppedFrames)")
        }
        Text("Segment \(recorder.hud.segments) · chờ \(Fmt.bytes(uploads.pendingBytes)) (\(uploads.pendingCount)) · up \(Fmt.mbps(uploads.uploadMbps * 1_000_000)) · \(uploads.network)")
        if recorder.phase == .recording {
            Text("Tạo \(Fmt.mbps(recorder.hud.generationMbps * 1_000_000)) · áp lực: \(recorder.hud.pressure.rawValue)")
                .foregroundStyle(recorder.hud.pressure == .ok ? .white : .orange)
        }
    }

    private var networkLabel: String {
        switch uploads.network {
        case "wifi": return "Wi‑Fi"
        case "cellular": return String(localized: "Di động")
        case "none": return String(localized: "Mất mạng")
        default: return String(localized: "Đang kiểm tra mạng")
        }
    }

    private func banner(_ text: String, color: Color) -> some View {
        Text(text).font(.footnote).foregroundStyle(.white).padding(8)
            .frame(maxWidth: .infinity).background(color.opacity(0.85)).cornerRadius(8).padding(.horizontal)
    }

    private var controls: some View {
        HStack {
            Button { showLog = true } label: { Image(systemName: "doc.text.magnifyingglass").font(.title2).padding(12).background(.black.opacity(0.4)).clipShape(Circle()) }
            Spacer()
            Button(action: toggleRecording) {
                ZStack {
                    Circle().stroke(.white, lineWidth: 4).frame(width: 78, height: 78)
                    if recorder.phase == .recording {
                        RoundedRectangle(cornerRadius: 6).fill(.red).frame(width: 34, height: 34)
                    } else {
                        Circle().fill(.red).frame(width: 64, height: 64)
                    }
                }
            }
            .disabled(recorder.phase == .preparing || recorder.phase == .stopping || camera.selected == nil || permissionDenied)
            .accessibilityLabel(recorder.phase == .recording ? "Dừng quay" : "Bắt đầu quay")
            Spacer()
            Button {
                position = position == .back ? .front : .back
                Task { await configure() }
            } label: { Image(systemName: "arrow.triangle.2.circlepath.camera").font(.title2).padding(12).background(.black.opacity(0.4)).clipShape(Circle()) }
            .disabled(recorder.isRecording)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 28)
    }

    private var permissionOverlay: some View {
        VStack(spacing: 12) {
            Text(settings.audioEnabled ? "Cần quyền Camera và Micro" : "Cần quyền Camera").font(.headline)
            Text("Mở Cài đặt › Camera Cloud để cấp quyền.").font(.footnote)
            Button("Mở Cài đặt") { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } }
                .buttonStyle(.borderedProminent)
        }
        .padding().background(.black.opacity(0.8)).foregroundStyle(.white).cornerRadius(12)
    }

    // MARK: actions

    private func setupCamera() async {
        let p = await CameraService.requestPermissions(audio: settings.audioEnabled)
        guard p.camera, p.mic else { permissionDenied = true; return }
        permissionDenied = false
        await configure()
        camera.start()
    }

    private func configure() async {
        guard !recorder.isRecording else { return }
        configuring = true
        defer { configuring = false }
        do { try await camera.configure(preset: settings.quality, position: position, audio: settings.audioEnabled) }
        catch { Log.camera.ui("camera", "cấu hình lỗi: \(error.localizedDescription)") }
    }

    private func toggleRecording() {
        if recorder.phase == .recording { recorder.stop() }
        else { Task { await recorder.start(deviceInfo: app.deviceInfo) } }
    }
}
