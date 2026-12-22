import Foundation
import UIKit
import Photos
import AVFoundation
import UniformTypeIdentifiers

/// Uploads existing photos/videos from the photo library to the server, for phones that are out of space.
///
/// The original is never copied whole: videos are read in place (the library file behind
/// `requestAVAsset`), photos are small enough to copy once. The file is cut into `chunkSize` slices
/// (chosen by the server), at most `maxBufferedChunks` chunk files exist at a time, and each one goes
/// through `UploadService` — the same background URLSession pipeline as recorded segments
/// (register → PUT → confirm → delete local chunk). When every chunk is verified the server joins them
/// byte-for-byte; only when the size it measured equals the original's size may the user delete the
/// asset from the library (iOS asks for confirmation; it stays in "Recently Deleted" for 30 days).
///
/// Chunk cutting runs while the app is in the foreground; chunks already cut keep uploading in the background.
@MainActor
final class FileUploadService: ObservableObject {
    static let maxBufferedChunks = 4
    /// Keep this much free space beyond the chunk being written (iOS gets unstable near 0).
    static let diskReserveBytes: Int64 = 200 * 1024 * 1024

    @Published private(set) var items: [LocalRecording] = []
    @Published private(set) var authorization: PHAuthorizationStatus = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    @Published var lastError: String?

    private let api: APIClient
    private let store: RecordingStore
    private let uploads: UploadService
    private let recovery: RecoveryService
    private let io = DispatchQueue(label: "file.chunker", qos: .utility)
    private var sources: [String: URL] = [:]      // localId → readable original
    private var keepAlive: [String: AVAsset] = [:] // keeps the library file behind a video URL accessible
    private var producing: Set<String> = []
    private var timer: Timer?
    private var ticks = 0
    private var holdsScreen = false
    /// Set by AppState: the camera also keeps the screen on while recording; never switch it off under it.
    var isRecordingVideo: () -> Bool = { false }

    init(api: APIClient, store: RecordingStore, uploads: UploadService, recovery: RecoveryService) {
        self.api = api; self.store = store; self.uploads = uploads; self.recovery = recovery
    }

    // MARK: - lifecycle

    func start() {
        refresh()
        guard timer == nil else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
    }

    func refresh() {
        items = store.ownedRecordings().filter { $0.kind == .file }
        authorization = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    }

    func requestAccess() async {
        authorization = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
    }

    private func tick() {
        refresh()
        updateScreenLock()
        for r in items where r.state == .recording && r.serverId != nil { produce(r.localId) }
        ticks += 1
        if ticks % 3 == 0 {
            // The server joins asynchronously; poll until it reports the final size.
            for r in items where r.state == .finishing { Task { _ = await recovery.refreshFromServer(r); refresh() } }
        }
    }

    // MARK: - keep the screen on while there is work

    /// Chunks are cut only while the app is in the foreground (the photo-library file can't be read once
    /// suspended), so the screen must not auto-lock until every file has been cut and sent.
    private func updateScreenLock() {
        if isWorking {
            UIApplication.shared.isIdleTimerDisabled = true
            holdsScreen = true
        } else if holdsScreen {
            holdsScreen = false
            if !isRecordingVideo() { UIApplication.shared.isIdleTimerDisabled = false }
        }
    }

    // MARK: - derived state for the UI

    /// Uploads in progress (not yet confirmed by the server).
    var active: [LocalRecording] { items.filter { [.creating, .recording, .uploading].contains($0.state) } }
    var isWorking: Bool { !active.isEmpty }

    func remainingBytes(_ r: LocalRecording) -> Int64 {
        guard let total = r.totalBytes else { return 0 }
        return Int64(Double(total) * (1 - progress(r)))
    }
    var totalRemainingBytes: Int64 { active.reduce(0) { $0 + remainingBytes($1) } }

    /// Seconds left at the current sustained upload rate (nil while the rate is unknown).
    nonisolated static func eta(remainingBytes: Int64, mbps: Double) -> TimeInterval? {
        guard remainingBytes > 0, mbps > 0.05 else { return remainingBytes > 0 ? nil : 0 }
        return Double(remainingBytes) * 8 / (mbps * 1_000_000)
    }

    /// Files the user picked by hand. Automatic-backup files are kept in `items` as dedup markers but hidden here.
    var visibleItems: [LocalRecording] { items.filter { $0.source != "auto" } }
    var deletable: [LocalRecording] { items.filter { $0.source != "auto" && FileChunkPlan.canDeleteOriginal($0) } }
    var deletableBytes: Int64 { deletable.reduce(0) { $0 + ($1.totalBytes ?? 0) } }

    /// Fraction of the original sent (0…1): chunks the server confirmed plus bytes already sent for chunks in
    /// flight, so the bar moves continuously instead of jumping every 16 MB.
    func progress(_ r: LocalRecording) -> Double {
        guard let total = r.totalBytes, total > 0 else { return 0 }
        if r.state == .completed || r.state == .finishing { return 1 }
        let segs = store.segments(of: r.localId)
        let done = segs.filter { $0.state.isDone }.reduce(Int64(0)) { $0 + $1.size }
        let doneSeqs = Set(segs.filter { $0.state.isDone }.map(\.seq))
        let prefix = r.localId + "#"
        let sending = uploads.inFlightSent.reduce(Int64(0)) { sum, kv in
            guard kv.key.hasPrefix(prefix), let seq = Int(kv.key.dropFirst(prefix.count)), !doneSeqs.contains(seq) else { return sum }
            return sum + kv.value
        }
        return min(1, Double(done + sending) / Double(total))
    }

    func hasFailedChunks(_ r: LocalRecording) -> Bool { store.segments(of: r.localId).contains { $0.state == .failed } }

    // MARK: - adding

    func add(assetIds: [String], source: String = "manual") async {
        lastError = nil
        let fetched = PHAsset.fetchAssets(withLocalIdentifiers: assetIds, options: nil)
        var assets: [PHAsset] = []
        fetched.enumerateObjects { a, _, _ in assets.append(a) }
        if assets.count < assetIds.count {
            lastError = String(localized: "\(assetIds.count - assets.count) mục không đọc được — app cần quyền \"Toàn bộ ảnh\" (Cài đặt › Camera Cloud › Ảnh).")
        }
        for a in assets {
            let busy = items.contains { $0.assetId == a.localIdentifier && ![.failed, .aborted].contains($0.state) && !$0.assetDeleted }
            if busy { continue }
            await addOne(a, backupSource: source)
            refresh()
        }
    }

    private func addOne(_ asset: PHAsset, backupSource: String = "manual") async {
        let resources = PHAssetResource.assetResources(for: asset)
        let primary: PHAssetResourceType = asset.mediaType == .video ? .video : .photo
        guard let resource = resources.first(where: { $0.type == primary }) ?? resources.first else {
            lastError = String(localized: "Không tìm thấy dữ liệu gốc của mục đã chọn"); return
        }
        let name = resource.originalFilename
        let mime = UTType(resource.uniformTypeIdentifier)?.preferredMIMEType ?? "application/octet-stream"
        let localId = UUID().uuidString.lowercased()

        let source: URL
        do { source = try await acquireSource(asset: asset, resource: resource, localId: localId) }
        catch {
            try? FileManager.default.removeItem(at: FileLayout.recordingDir(localId))
            lastError = "\(name): \(error.localizedDescription)"
            return
        }
        let size = FileLayout.fileSize(source)
        guard size > 0 else { lastError = String(localized: "\(name): file rỗng hoặc không đọc được"); return }

        var rec = LocalRecording(localId: localId, serverId: nil, state: .creating, createdAt: Date(), width: asset.pixelWidth, height: asset.pixelHeight,
                                 requestedFps: 0, bitrate: 0, segmentIntervalSec: 0, segmentCount: nil, durationMs: Int64(asset.duration * 1000),
                                 finishedAt: nil, error: nil, serverStatus: nil, validationStatus: nil, fileSize: nil,
                                 kind: .file, fileName: name, contentType: mime, assetId: asset.localIdentifier, totalBytes: size, source: backupSource)
        store.insert(rec)
        do {
            let res = try await api.createFile(CreateFileRequest(name: name, contentType: mime, size: size,
                                                                 mediaType: asset.mediaType == .video ? "video" : "photo",
                                                                 takenAt: asset.creationDate.map { Fmt.iso.string(from: $0) }, clientInfo: nil, source: backupSource))
            rec.serverId = res.recording.id
            rec.chunkSize = res.chunkSize
            rec.state = .recording
            store.update(rec)
            sources[localId] = source
            Log.upload.ui("file", "\(name) \(Fmt.bytes(size)) → \(res.recording.id.prefix(8)), \(FileChunkPlan.chunkCount(total: size, chunkSize: res.chunkSize)) phần")
            produce(localId)
            updateScreenLock()
        } catch {
            store.delete(recording: localId)
            try? FileManager.default.removeItem(at: FileLayout.recordingDir(localId))
            sources[localId] = nil; keepAlive[localId] = nil
            lastError = String(localized: "\(name): không tạo được phiên tải lên — \(error.localizedDescription)")
        }
    }

    // MARK: - source files

    enum SourceError: LocalizedError {
        case inCloud, unreadable, noSpace(Int64)
        var errorDescription: String? {
            switch self {
            case .inCloud: return String(localized: "bản gốc đang nằm trên iCloud (máy chỉ giữ bản thu nhỏ) — xoá nó cũng không giải phóng nhiều dung lượng; mở trong app Ảnh để tải về máy nếu vẫn muốn tải lên")
            case .unreadable: return String(localized: "không đọc được file gốc trong Thư viện")
            case let .noSpace(n): return String(localized: "cần trống thêm \(Fmt.bytes(n)) để chép ảnh tạm")
            }
        }
    }

    /// A readable URL for the original: videos in place (no copy), photos copied once into the recording folder.
    private func acquireSource(asset: PHAsset, resource: PHAssetResource, localId: String) async throws -> URL {
        if asset.mediaType == .video, let url = try await libraryVideoURL(asset, localId: localId) { return url }
        return try await copyResource(resource, localId: localId)
    }

    private func libraryVideoURL(_ asset: PHAsset, localId: String) async throws -> URL? {
        let opts = PHVideoRequestOptions()
        opts.version = .original
        opts.deliveryMode = .highQualityFormat
        opts.isNetworkAccessAllowed = false
        let (avAsset, inCloud): (AVAsset?, Bool) = await withCheckedContinuation { cont in
            PHImageManager.default().requestAVAsset(forVideo: asset, options: opts) { av, _, info in
                cont.resume(returning: (av, (info?[PHImageResultIsInCloudKey] as? Bool) ?? false))
            }
        }
        if avAsset == nil, inCloud { throw SourceError.inCloud }
        guard let urlAsset = avAsset as? AVURLAsset, FileManager.default.isReadableFile(atPath: urlAsset.url.path) else {
            return nil   // slow-motion compositions etc.: fall back to copying the resource
        }
        keepAlive[localId] = urlAsset
        return urlAsset.url
    }

    private func copyResource(_ resource: PHAssetResource, localId: String) async throws -> URL {
        let ext = (resource.originalFilename as NSString).pathExtension
        let dest = FileLayout.recordingDir(localId).appendingPathComponent("source" + (ext.isEmpty ? "" : "." + ext))
        try? FileManager.default.removeItem(at: dest)
        if let declared = resource.value(forKey: "fileSize") as? Int64 {   // undocumented but long-standing; only a pre-check
            let free = DiskSpace.available()
            if free < declared + Self.diskReserveBytes { throw SourceError.noSpace(declared + Self.diskReserveBytes - free) }
        }
        let opts = PHAssetResourceRequestOptions()
        opts.isNetworkAccessAllowed = resource.type == .photo   // photos are small; large videos stay local-only
        do { try await PHAssetResourceManager.default().writeData(for: resource, toFile: dest, options: opts) }
        catch {
            let ns = error as NSError
            if ns.domain == PHPhotosErrorDomain, ns.code == PHPhotosError.networkAccessRequired.rawValue { throw SourceError.inCloud }
            throw error
        }
        return dest
    }

    private func copiedSource(_ localId: String) -> URL? {
        let dir = FileLayout.recordingDir(localId)
        let names = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
        return names.first { $0.hasPrefix("source") }.map { dir.appendingPathComponent($0) }
    }

    /// After a relaunch the in-memory URL is gone: reuse the copied file or ask Photos again.
    private func resolveSource(_ r: LocalRecording) async -> URL? {
        if let u = sources[r.localId] { return u }
        if let u = copiedSource(r.localId) { sources[r.localId] = u; return u }
        guard let id = r.assetId, let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject else { return nil }
        let resources = PHAssetResource.assetResources(for: asset)
        guard let res = resources.first(where: { $0.type == (asset.mediaType == .video ? .video : .photo) }) ?? resources.first,
              let u = try? await acquireSource(asset: asset, resource: res, localId: r.localId) else { return nil }
        guard FileLayout.fileSize(u) == r.totalBytes else { return nil }   // the asset changed (edited) since we started
        sources[r.localId] = u
        return u
    }

    // MARK: - chunking

    private func produce(_ localId: String) {
        guard !producing.contains(localId) else { return }
        producing.insert(localId)
        Task {
            defer { producing.remove(localId) }
            guard let first = store.recording(localId), first.state == .recording else { return }
            guard let src = await resolveSource(first) else {
                failRecording(localId, String(localized: "không đọc lại được file gốc (đã bị xoá hoặc chỉnh sửa?)")); return
            }
            while true {
                guard var r = store.recording(localId), r.state == .recording, let total = r.totalBytes else { return }
                guard let chunk = FileChunkPlan.next(produced: r.producedBytes, total: total, chunkSize: r.chunkSize) else {
                    finishCutting(r); return
                }
                let pending = store.segments(of: localId).filter { $0.state.isPending }.count
                if pending >= Self.maxBufferedChunks { return }   // wait for uploads; tick() calls us again
                if DiskSpace.available() < Int64(chunk.length) + Self.diskReserveBytes {
                    lastError = String(localized: "Máy gần hết dung lượng — tạm dừng chia file, chờ upload giải phóng chỗ")
                    return
                }
                let dest = FileLayout.recordingDir(localId).appendingPathComponent(String(format: "chunk-%05d.bin", chunk.seq))
                do { try await writeChunk(from: src, chunk, to: dest) }
                catch { failRecording(localId, String(localized: "đọc phần \(chunk.seq) lỗi: \(error.localizedDescription)")); return }
                uploads.enqueue(ClosedSegment(seq: chunk.seq, kind: "media", fileURL: dest, size: Int64(chunk.length), durationMs: 0, ptsStartMs: nil, ptsEndMs: nil),
                                recordingLocalId: localId)
                r.producedBytes = chunk.offset + Int64(chunk.length)
                store.update(r)
            }
        }
    }

    private func writeChunk(from src: URL, _ chunk: FileChunkPlan.Chunk, to dest: URL) async throws {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            io.async {
                do {
                    let fh = try FileHandle(forReadingFrom: src)
                    defer { try? fh.close() }
                    try fh.seek(toOffset: UInt64(chunk.offset))
                    guard let data = try fh.read(upToCount: chunk.length), data.count == chunk.length else { throw SourceError.unreadable }
                    try data.write(to: dest, options: .atomic)
                    cont.resume()
                } catch { cont.resume(throwing: error) }
            }
        }
    }

    private func finishCutting(_ rec: LocalRecording) {
        var r = rec
        r.segmentCount = FileChunkPlan.chunkCount(total: r.totalBytes ?? 0, chunkSize: r.chunkSize)
        r.state = .uploading
        store.update(r)
        if let copy = copiedSource(r.localId) { try? FileManager.default.removeItem(at: copy) }
        sources[r.localId] = nil; keepAlive[r.localId] = nil
        Log.upload.ui("file", "\(r.fileName ?? "?"): đã chia xong \(r.segmentCount ?? 0) phần")
        uploads.maybeFinish(recordingLocalId: r.localId)
        uploads.pump()
        refresh()
    }

    private func failRecording(_ localId: String, _ message: String) {
        guard var r = store.recording(localId) else { return }
        r.state = .failed; r.error = message
        store.update(r)
        lastError = "\(r.fileName ?? "File"): \(message)"
        refresh()
    }

    // MARK: - user actions

    func cancel(_ r: LocalRecording) async {
        await recovery.abort(r)
        sources[r.localId] = nil; keepAlive[r.localId] = nil
        refresh()
    }

    func retry(_ r: LocalRecording) {
        uploads.retryFailed(recordingLocalId: r.localId)
    }

    /// Remove uploaded originals from the photo library. iOS shows its own confirmation; deleted items stay in
    /// "Recently Deleted" for 30 days. Only items whose joined size the server confirmed are eligible.
    func deleteFromLibrary(_ recs: [LocalRecording]) async {
        let eligible = recs.filter(FileChunkPlan.canDeleteOriginal)
        let ids = eligible.compactMap(\.assetId)
        guard !ids.isEmpty else { return }
        let assets = PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil)
        do {
            if assets.count > 0 {
                try await PHPhotoLibrary.shared().performChanges { PHAssetChangeRequest.deleteAssets(assets) }
            }
        } catch {
            let ns = error as NSError
            if !(ns.domain == PHPhotosErrorDomain && ns.code == PHPhotosError.userCancelled.rawValue) {
                lastError = String(localized: "Không xoá được khỏi Thư viện: \(error.localizedDescription)")
            }
        }
        // Mark whatever is really gone now (deleted here, or earlier by the user).
        var remaining = Set<String>()
        PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil).enumerateObjects { a, _, _ in remaining.insert(a.localIdentifier) }
        for var r in eligible where !remaining.contains(r.assetId ?? "") {
            r.assetDeleted = true
            store.update(r)
        }
        refresh()
    }
}
