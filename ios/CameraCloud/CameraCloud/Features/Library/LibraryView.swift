import SwiftUI

/// Local recordings (with upload progress) and what the server knows about them.
@MainActor
struct LibraryView: View {
    @EnvironmentObject private var app: AppState
    @ObservedObject private var uploads: UploadService
    @ObservedObject private var recovery: RecoveryService
    @State private var local: [LocalRecording] = []
    @State private var server: [RecordingDTO] = []
    @State private var loading = false
    @State private var error: String?
    private let refresh = Timer.publish(every: 2, on: .main, in: .common).autoconnect()

    init() { let a = AppState.shared; _uploads = ObservedObject(wrappedValue: a.uploadService); _recovery = ObservedObject(wrappedValue: a.recovery) }

    var body: some View {
        NavigationStack {
            List {
                if !recovery.interrupted.isEmpty {
                    Section("Cần quyết định (bị gián đoạn)") {
                        ForEach(recovery.interrupted) { r in
                            VStack(alignment: .leading, spacing: 6) {
                                Text("\(Fmt.dateTime.string(from: r.createdAt)) · \(r.width)×\(r.height)@\(r.requestedFps)")
                                Text(r.error ?? "").font(.caption).foregroundStyle(.secondary)
                                HStack {
                                    Button("Giữ phần đã quay") { recovery.finishPartial(r) }.buttonStyle(.borderedProminent)
                                    Button("Huỷ", role: .destructive) { Task { await recovery.abort(r) } }.buttonStyle(.bordered)
                                }.font(.footnote)
                            }
                        }
                    }
                }
                Section("Trên máy (\(local.count))") {
                    if local.isEmpty { Text("Chưa có bản ghi").foregroundStyle(.secondary) }
                    ForEach(local) { r in
                        NavigationLink(value: r.localId) { LocalRow(rec: r, segments: app.store.segments(of: r.localId)) }
                    }
                }
                Section("Máy chủ") {
                    if let error { Text(error).foregroundStyle(.red).font(.footnote) }
                    ForEach(server, id: \.id) { r in
                        NavigationLink(value: "server:" + r.id) { ServerRow(rec: r) }
                    }
                }
            }
            .navigationTitle("Thư viện")
            .navigationDestination(for: String.self) { key in
                if key.hasPrefix("server:") { RecordingDetailView(serverId: String(key.dropFirst(7)), local: nil) }
                else { RecordingDetailView(serverId: app.store.recording(key)?.serverId, local: app.store.recording(key)) }
            }
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button { Task { await loadServer() } } label: { if loading { ProgressView() } else { Image(systemName: "arrow.clockwise") } }
                }
            }
            .refreshable { await loadServer() }
            .onAppear { local = app.store.ownedRecordings().filter { $0.kind == .video }; Task { await loadServer() } }
            .onReceive(refresh) { _ in local = app.store.ownedRecordings().filter { $0.kind == .video } }
        }
    }

    private func loadServer() async {
        loading = true; defer { loading = false }
        do { server = try await app.api.recordings().recordings.filter { $0.mode != "file" }; error = nil }
        catch { self.error = error.localizedDescription }
    }
}

struct LocalRow: View {
    let rec: LocalRecording
    let segments: [LocalSegment]
    var body: some View {
        let done = segments.filter { $0.state.isDone }.count
        let failed = segments.filter { $0.state == .failed }.count
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text(Fmt.dateTime.string(from: rec.createdAt)).font(.subheadline)
                Spacer()
                Text(rec.state.label).font(.caption).foregroundStyle(color(rec.state))
            }
            Text("\(rec.width)×\(rec.height)@\(rec.requestedFps) · \(Fmt.duration(ms: rec.durationMs)) · segment \(done)/\(segments.count)\(failed > 0 ? String(localized: " · lỗi \(failed)") : "")")
                .font(.caption).foregroundStyle(.secondary)
            if rec.state == .uploading, !segments.isEmpty {
                ProgressView(value: Double(done), total: Double(max(1, segments.count)))
            }
        }
    }
    private func color(_ s: LocalRecordingState) -> Color {
        switch s {
        case .completed: return .green
        case .failed, .aborted: return .red
        case .interrupted: return .orange
        default: return .blue
        }
    }
}

struct ServerRow: View {
    let rec: RecordingDTO
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text(Fmt.parseISO(rec.createdAt).map { Fmt.dateTime.string(from: $0) } ?? rec.createdAt).font(.subheadline)
                Spacer()
                Text(rec.validationStatus ?? rec.status).font(.caption).foregroundStyle(.secondary)
            }
            Text("\(rec.width ?? 0)×\(rec.height ?? 0)@\(Int(rec.targetFps ?? 0))\(rec.verifiedAvgFps.map { String(localized: " · đo \($0, specifier: "%.1f") fps") } ?? "") · \(rec.fileSize.map(Fmt.bytes) ?? "-")")
                .font(.caption).foregroundStyle(.secondary)
        }
    }
}
