import SwiftUI
import AVKit

@MainActor
struct RecordingDetailView: View {
    @EnvironmentObject private var app: AppState
    let serverId: String?
    @State var local: LocalRecording?
    @State private var detail: RecordingDetailResponse?
    @State private var playback: PlaybackResponse?
    @State private var player: AVPlayer?
    @State private var error: String?
    @State private var busy = false
    @State private var segments: [LocalSegment] = []
    @State private var confirmDelete = false
    @State private var confirmAbort = false

    /// Statuses `POST /api/v1/recordings/:id/abort` accepts.
    static let abortableStatuses: Set<String> = ["created", "recording", "finishing"]

    var body: some View {
        List {
            if let player {
                Section { PlayerView(player: player).frame(height: 260).listRowInsets(EdgeInsets()) }
            } else if let p = playback, p.type == "none" {
                Section { Text(p.live ? "Đang quay, chưa có segment để xem" : "Chưa có bản để xem").foregroundStyle(.secondary) }
            }
            if let local {
                Section("Trên máy") {
                    row("Trạng thái", local.state.label)
                    row("Cấu hình", "\(local.width)×\(local.height)@\(local.requestedFps) · \(local.bitrate / 1_000_000) Mb/s · segment \(local.segmentIntervalSec) s")
                    row("Thời lượng", Fmt.duration(ms: local.durationMs))
                    if let e = local.error { row("Ghi chú", e) }
                    let done = segments.filter { $0.state.isDone }.count
                    let failed = segments.filter { $0.state == .failed }
                    row("Segment", String(localized: "\(done)/\(segments.count) đã xác nhận · chờ \(Fmt.bytes(segments.filter { $0.state.isPending }.reduce(0) { $0 + $1.size }))"))
                    if !failed.isEmpty {
                        Text("Lỗi: " + failed.map { "#\($0.seq) \($0.lastError ?? "")" }.joined(separator: "; ")).font(.caption).foregroundStyle(.red)
                        Button("Thử upload lại") { app.uploadService.retryFailed(recordingLocalId: local.localId) }
                    }
                }
            }
            if let d = detail {
                Section("Máy chủ") {
                    row("Trạng thái", d.recording.status)
                    row("Kiểm định", d.recording.validationStatus ?? "-")
                    if let v = d.recording.validationReport?.video {
                        row("Kết quả", String(localized: "\(v.width ?? 0)×\(v.height ?? 0) \(v.codec ?? "") · đo \(String(format: "%.2f", v.measuredFps ?? 0)) fps"))
                    }
                    if let r = d.recording.validationReport?.reasons, !r.isEmpty { row("Lý do", r.joined(separator: "; ")) }
                    row("Kích thước", d.recording.fileSize.map(Fmt.bytes) ?? "-")
                    if let p = d.progress { row("Segment xác nhận", String(localized: "\(p.verified) (liên tục \(p.contiguous))") + (p.missing.isEmpty ? "" : String(localized: " · thiếu \(p.missing.prefix(10).map(String.init).joined(separator: ","))"))) }
                    if let e = d.recording.errorMessage { row("Lỗi", e) }
                    // A server session the phone no longer drives (lost local row, crash between create and save,
                    // another install) still counts toward TOO_MANY_ACTIVE; without this the user is stuck.
                    if Self.abortableStatuses.contains(d.recording.status), local?.state.isActiveCapture != true {
                        Button("Huỷ phiên trên máy chủ", role: .destructive) { confirmAbort = true }
                            .confirmationDialog("Huỷ phiên này trên máy chủ? Phần đã upload sẽ bị xoá.", isPresented: $confirmAbort, titleVisibility: .visible) {
                                Button("Huỷ phiên", role: .destructive) { Task { await abortOnServer() } }
                            }
                    }
                }
            }
            if let d = detail, let serverId, ["completed", "validating", "validated"].contains(d.recording.status) {
                SaveShareSection(recordingId: serverId, mimeType: d.recording.mimeType, sizeBytes: d.recording.fileSize)
            }
            if let error { Section { Text(error).foregroundStyle(.red).font(.footnote) } }
            Section {
                Button { Task { await load() } } label: { HStack { if busy { ProgressView() }; Text("Làm mới") } }
                if let local, !local.state.isActiveCapture {
                    Button("Xoá bản ghi trên máy", role: .destructive) { confirmDelete = true }
                        .confirmationDialog("Xoá dữ liệu local? Phần chưa upload sẽ mất.", isPresented: $confirmDelete, titleVisibility: .visible) {
                            Button("Xoá", role: .destructive) { app.recovery.deleteLocal(local); self.local = nil }
                        }
                }
            }
        }
        .navigationTitle(serverId.map { "Bản ghi \($0.prefix(8))" } ?? "Bản ghi")
        .task { await load() }
        .onDisappear { player?.pause() }
    }

    private func row(_ k: LocalizedStringKey, _ v: String) -> some View {
        HStack(alignment: .top) { Text(k).foregroundStyle(.secondary); Spacer(); Text(v).multilineTextAlignment(.trailing) }.font(.footnote)
    }

    private func load() async {
        busy = true; defer { busy = false }
        if let l = local { segments = app.store.segments(of: l.localId); local = app.store.recording(l.localId) ?? l }
        guard let serverId else { return }
        do {
            detail = try await app.api.recording(id: serverId)
            if let l = local { local = await app.recovery.refreshFromServer(l) }
            let p = try await app.api.playback(recordingId: serverId)
            playback = p
            if let u = p.url, let url = URL(string: u, relativeTo: app.api.baseURL)?.absoluteURL, p.type != "none" {
                if player == nil || (player?.currentItem?.asset as? AVURLAsset)?.url != url { player = makePlayer(url) }
            }
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    private func abortOnServer() async {
        guard let serverId else { return }
        busy = true
        if let l = local { await app.recovery.abort(l); local = app.store.recording(l.localId) }
        else {
            do { _ = try await app.api.abort(recordingId: serverId) }
            catch { self.error = String(localized: "Không huỷ được: \(error.localizedDescription)") }
        }
        busy = false
        await load()
    }

    /// Same-origin media (local backend / HLS playlist) needs our Bearer token; AVFoundation accepts it via
    /// the (de-facto standard) `AVURLAssetHTTPHeaderFieldsKey` option. Presigned S3 URLs get no header.
    private func makePlayer(_ url: URL) -> AVPlayer {
        var options: [String: Any] = [:]
        if url.host == app.api.baseURL.host, let t = AuthService.cachedAccessToken(keychain: app.keychain) {
            options["AVURLAssetHTTPHeaderFieldsKey"] = ["Authorization": "Bearer \(t)"]
        }
        let asset = AVURLAsset(url: url, options: options)
        return AVPlayer(playerItem: AVPlayerItem(asset: asset))
    }
}
