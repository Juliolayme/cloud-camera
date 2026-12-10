import Foundation

/// Spec §6 "phục hồi sau crash": on every launch, reconcile local state with the files on disk and
/// with the server, re-queue uploads, and surface recordings that need a user decision.
@MainActor
final class RecoveryService: ObservableObject {
    @Published private(set) var interrupted: [LocalRecording] = []

    private let api: APIClient
    private let store: RecordingStore
    private let uploads: UploadService

    init(api: APIClient, store: RecordingStore, uploads: UploadService) {
        self.api = api; self.store = store; self.uploads = uploads
    }

    func reconcileOnLaunch() async {
        await adoptLegacyRows()
        var needDecision: [LocalRecording] = []
        for var rec in store.ownedRecordings() {
            // File uploads resume cutting chunks on their own (FileUploadService); "recording" there means "chunking".
            if rec.kind == .file, rec.state == .recording { continue }
            switch rec.state {
            case .creating:
                // Never got a server id: nothing to keep.
                store.delete(recording: rec.localId)
                try? FileManager.default.removeItem(at: FileLayout.recordingDir(rec.localId))
            case .recording, .stopping:
                rec.state = .interrupted
                rec.error = rec.error ?? String(localized: "App bị đóng khi đang quay")
                adoptOrphanFiles(rec)
                store.update(rec)
                needDecision.append(rec)
                Log.app.ui("recovery", "\(rec.localId.prefix(8)) bị gián đoạn → chờ quyết định (ghép phần đã quay / huỷ)")
            case .interrupted:
                needDecision.append(rec)
            case .uploading, .finishing:
                await refreshFromServer(rec)
            case .completed:
                try? FileManager.default.removeItem(at: FileLayout.recordingDir(rec.localId))
            case .aborted:
                // Builds ≤ 5 kept the segment rows of aborted uploads: they showed as "chờ … MB" forever and
                // counted toward the pending quota that stops recording. Their files are already gone.
                if !store.segments(of: rec.localId).isEmpty {
                    store.deleteSegments(of: rec.localId)
                    try? FileManager.default.removeItem(at: FileLayout.recordingDir(rec.localId))
                    Log.app.ui("recovery", "\(rec.localId.prefix(8)): dọn phần chờ của bản đã huỷ")
                }
            case .failed:
                break
            }
        }
        interrupted = needDecision
        uploads.resume()
    }

    /// Rows from builds ≤ 6 have no owner. Give each to the signed-in account only if the server says that
    /// account owns its recording; another account's rows (404/403) stay hidden until their owner signs in.
    private func adoptLegacyRows() async {
        guard let owner = store.currentOwner else { return }
        for r in store.unownedRecordings() {
            guard let sid = r.serverId else { continue }
            do {
                _ = try await api.recording(id: sid)
                store.adopt(recording: r.localId, owner: owner)
            } catch {
                continue   // not ours (404/403) or offline: try again next launch
            }
        }
    }

    /// Segment files the writer wrote but whose delegate callback never reached the store (crash in between).
    private func adoptOrphanFiles(_ rec: LocalRecording) {
        let dir = FileLayout.recordingDir(rec.localId)
        let known = Set(store.segments(of: rec.localId).map(\.seq))
        guard let files = try? FileManager.default.contentsOfDirectory(atPath: dir.path) else { return }
        for f in files {
            let seq: Int?
            if f == "init.mp4" { seq = 0 }
            else if f.hasPrefix("seg-"), f.hasSuffix(".m4s") { seq = Int(f.dropFirst(4).dropLast(4)) }
            else { seq = nil }
            guard let seq, !known.contains(seq) else { continue }
            let url = dir.appendingPathComponent(f)
            let size = FileLayout.fileSize(url)
            guard size > 0 else { continue }
            store.upsert(LocalSegment(recordingLocalId: rec.localId, seq: seq, kind: seq == 0 ? "init" : "media", fileURL: url, size: size,
                                      durationMs: seq == 0 ? 0 : rec.segmentIntervalSec * 1000, ptsStartMs: nil, ptsEndMs: nil, state: .closed, attempts: 0,
                                      taskId: nil, uploadURL: nil, uploadMethod: nil, uploadHeaders: [:], uploadExpiresAt: nil, etag: nil, lastError: nil, updatedAt: Date()))
            Log.app.ui("recovery", "nhận lại file mồ côi seg \(seq) (\(Fmt.bytes(size)))")
        }
    }

    /// Pull the server's view of a recording (status/validation) into the local row.
    @discardableResult
    func refreshFromServer(_ rec: LocalRecording) async -> LocalRecording {
        guard let id = rec.serverId else { return rec }
        var r = rec
        do {
            let res = try await api.recording(id: id)
            r.serverStatus = res.recording.status
            r.validationStatus = res.recording.validationStatus
            r.fileSize = res.recording.fileSize
            switch res.recording.status {
            case "validated", "completed", "validating":
                r.state = .completed
                try? FileManager.default.removeItem(at: FileLayout.recordingDir(r.localId))
            case "failed":
                r.state = .failed; r.error = res.recording.errorMessage ?? "server: failed"
            case "aborted":
                r.state = .aborted
            case "finishing", "assembling":
                r.state = .finishing
            default:
                break
            }
            store.update(r)
        } catch {
            Log.app.ui("recovery", "không lấy được trạng thái \(id.prefix(8)): \(error.localizedDescription)")
        }
        return r
    }

    // MARK: user decisions for interrupted recordings

    /// Keep what was recorded: finish with partial=true once all local segments are verified.
    func finishPartial(_ rec: LocalRecording) {
        var r = rec
        let segs = store.segments(of: r.localId)
        r.segmentCount = segs.filter { $0.seq > 0 }.map(\.seq).max() ?? 0
        r.durationMs = Int64(segs.filter { $0.seq > 0 }.reduce(0) { $0 + $1.durationMs })
        r.state = .uploading
        r.error = r.error ?? String(localized: "Gián đoạn")
        store.update(r)
        interrupted.removeAll { $0.localId == r.localId }
        uploads.maybeFinish(recordingLocalId: r.localId)
        uploads.pump()
    }

    func abort(_ rec: LocalRecording) async {
        var r = rec
        uploads.cancel(recordingLocalId: r.localId)
        if let id = r.serverId { _ = try? await api.abort(recordingId: id) }
        try? FileManager.default.removeItem(at: FileLayout.recordingDir(r.localId))
        store.deleteSegments(of: r.localId)   // files are gone: nothing left to upload
        r.state = .aborted
        store.update(r)
        interrupted.removeAll { $0.localId == r.localId }
    }

    func deleteLocal(_ rec: LocalRecording) {
        try? FileManager.default.removeItem(at: FileLayout.recordingDir(rec.localId))
        store.delete(recording: rec.localId)
    }
}
