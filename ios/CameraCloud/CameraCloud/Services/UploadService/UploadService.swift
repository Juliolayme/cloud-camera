import Foundation
import Network
import Combine

/// Background uploader (spec §7). One `URLSessionConfiguration.background` session; every segment
/// is one `uploadTask(with:fromFile:)` so iOS keeps transferring after the app is suspended and
/// relaunches us (AppDelegate → BackgroundSessionRegistry) when the tasks finish.
///
/// Per segment:  closed → register (POST /segments → presigned or same-origin PUT target)
///               → queued → uploading (task) → uploaded → confirm (POST …/confirm) → verified
///               → local file deleted (deletedLocal).  Retries use Backoff; after
///               `Backoff.maxAttempts` the segment is `failed` and the user can retry from the library.
/// When every segment of a recording is verified and the recording is `uploading`, `finish` is sent.
final class UploadService: NSObject, ObservableObject {
    static let sessionIdentifier = "com.ronganminh.cameracloud.upload"
    static let maxConcurrent = 3

    @Published private(set) var pendingBytes: Int64 = 0
    @Published private(set) var pendingCount = 0
    @Published private(set) var uploadingCount = 0
    @Published private(set) var uploadedBytesSession: Int64 = 0
    @Published private(set) var uploadMbps: Double = 0        // sustained, last ~10 s window
    @Published private(set) var network: String = "unknown"   // wifi | cellular | none | unknown
    @Published private(set) var lastError: String?
    /// Set when the server refused a segment because the account's storage quota is full.
    @Published private(set) var quotaMessage: String?
    @Published private(set) var lastVerifiedSeq: Int?
    /// Bytes already sent for segments still in flight, keyed "recordingLocalId#seq" (live progress; ≤ 2 updates/s).
    @Published private(set) var inFlightSent: [String: Int64] = [:]

    /// Called (main thread) when a recording's finish request was accepted or failed definitively.
    var onRecordingFinished: ((String, Result<FinishResponse, Error>) -> Void)?
    /// Supplies the Bearer token for same-origin PUT targets (local storage backend). Set by AppState.
    var accessTokenProvider: (() -> String?)?

    private let api: APIClient
    private let store: RecordingStore
    private let settings: AppSettings
    private let queue = DispatchQueue(label: "upload.service", qos: .utility)
    private var session: URLSession!
    private var pumping = false
    private var retryTimer: DispatchSourceTimer?
    private let monitor = NWPathMonitor()
    private var rateWindow: [(Date, Int64)] = []
    private var sentByTask: [String: Int64] = [:]     // queue-confined source of inFlightSent
    private var lastSentPublish = Date.distantPast
    private var inFlight: Set<Int> = []
    private var finishing: Set<String> = []
    /// Segments with a register (→ task) or confirm request in flight. Their persisted state is still
    /// `queued`/`uploaded`, so without this every pump() started them again (found on device: duplicate
    /// PUTs, the loser overwrote `deletedLocal` with `queued`, then "file không còn" → failed forever).
    private var starting: Set<String> = []
    private var confirming: Set<String> = []
    private func key(_ s: LocalSegment) -> String { "\(s.recordingLocalId)#\(s.seq)" }
    /// True when the stored copy is already verified/deleted: results from a stale copy must not overwrite it.
    private func alreadyDone(_ s: LocalSegment) -> Bool { store.segment(s.recordingLocalId, seq: s.seq)?.state.isDone ?? false }
    private var cancellables: Set<AnyCancellable> = []

    init(api: APIClient, store: RecordingStore, settings: AppSettings) {
        self.api = api
        self.store = store
        self.settings = settings
        super.init()
        let cfg = URLSessionConfiguration.background(withIdentifier: Self.sessionIdentifier)
        cfg.isDiscretionary = false
        cfg.sessionSendsLaunchEvents = true
        cfg.waitsForConnectivity = true
        cfg.allowsCellularAccess = true          // per-task flag enforces wifiOnly
        cfg.timeoutIntervalForResource = 24 * 3600
        cfg.httpMaximumConnectionsPerHost = Self.maxConcurrent
        cfg.networkServiceType = .responsiveData
        session = URLSession(configuration: cfg, delegate: self, delegateQueue: nil)

        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            let kind: String
            if path.status != .satisfied { kind = "none" }
            else if path.usesInterfaceType(.wifi) || path.usesInterfaceType(.wiredEthernet) { kind = "wifi" }
            else if path.usesInterfaceType(.cellular) { kind = "cellular" }
            else { kind = "unknown" }
            DispatchQueue.main.async { self.network = kind }
            if path.status == .satisfied { self.pump() }
        }
        monitor.start(queue: queue)
        settings.$wifiOnly.dropFirst().sink { [weak self] _ in self?.pump() }.store(in: &cancellables)
        refreshCounters()
    }

    // MARK: - public API

    /// A segment file was closed by the writer: persist it and start uploading.
    func enqueue(_ closed: ClosedSegment, recordingLocalId: String) {
        let seg = LocalSegment(recordingLocalId: recordingLocalId, seq: closed.seq, kind: closed.kind, fileURL: closed.fileURL, size: closed.size,
                               durationMs: closed.durationMs, ptsStartMs: closed.ptsStartMs, ptsEndMs: closed.ptsEndMs, state: .closed, attempts: 0,
                               taskId: nil, uploadURL: nil, uploadMethod: nil, uploadHeaders: [:], uploadExpiresAt: nil, etag: nil, lastError: nil, updatedAt: Date())
        store.upsert(seg)
        refreshCounters()
        pump()
    }

    /// Reconcile persisted state with the background session's real tasks, then continue.
    func resume() {
        session.getAllTasks { [weak self] tasks in
            guard let self else { return }
            let live = Set(tasks.filter { $0.state == .running || $0.state == .suspended }.map(\.taskIdentifier))
            self.queue.async {
                self.inFlight = live
                for s in self.store.pendingSegments() where s.state == .uploading {
                    if let t = s.taskId, live.contains(t) { continue }
                    var u = s; u.state = .queued; u.taskId = nil
                    self.store.upsert(u)
                    Log.upload.ui("upload", "seg \(s.seq) không còn task nền → xếp hàng lại")
                }
                Log.upload.ui("upload", "resume: \(live.count) task nền đang chạy, \(self.store.pendingCount()) segment chờ")
                self.refreshCounters()
                self.pumpLocked()
            }
        }
    }

    func pump() { queue.async { self.pumpLocked() } }

    /// User action: re-queue segments that gave up.
    func retryFailed(recordingLocalId: String) {
        queue.async {
            for s in self.store.segments(of: recordingLocalId) where s.state == .failed {
                var u = s; u.state = .queued; u.attempts = 0; u.lastError = nil; u.uploadURL = nil
                self.store.upsert(u)
            }
            self.refreshCounters()
            self.pumpLocked()
        }
    }

    /// Cancel every background upload task (account deleted).
    func cancelAll() {
        session.getAllTasks { tasks in tasks.forEach { $0.cancel() } }
        DispatchQueue.main.async { self.quotaMessage = nil; self.lastError = nil }
        queue.async { self.refreshCounters() }
    }

    /// Cancel in-flight tasks of a recording (abort).
    func cancel(recordingLocalId: String) {
        let ids = Set(store.segments(of: recordingLocalId).compactMap(\.taskId))
        session.getAllTasks { tasks in tasks.filter { ids.contains($0.taskIdentifier) }.forEach { $0.cancel() } }
    }

    // MARK: - pump

    private func pumpLocked() {
        guard !pumping else { return }
        pumping = true
        defer { pumping = false }
        let now = Date()
        var nextDue: Date?
        var uploading = store.pendingSegments().filter { $0.state == .uploading }.count + starting.count
        let allowCellular = !settings.wifiOnly
        if settings.wifiOnly, network == "cellular" {
            scheduleRetry(at: now.addingTimeInterval(30)); refreshCounters(); return
        }
        for s in store.pendingSegments() {
            guard let rec = store.recording(s.recordingLocalId), let serverId = rec.serverId else { continue }
            switch s.state {
            case .failed:
                continue
            case .closed, .queued:
                if starting.contains(key(s)) { continue }
                if s.attempts > 0 {
                    let due = Backoff.nextRetryDate(attempt: s.attempts, from: s.updatedAt)
                    if due > now { nextDue = min(nextDue ?? due, due); continue }
                }
                guard uploading < Self.maxConcurrent else { continue }
                uploading += 1
                startUpload(s, serverId: serverId, allowCellular: allowCellular)
            case .uploaded:
                confirm(s, serverId: serverId)
            case .uploading, .verified, .deletedLocal:
                break
            }
        }
        if let d = nextDue { scheduleRetry(at: d) }
        refreshCounters()
    }

    private func scheduleRetry(at date: Date) {
        retryTimer?.cancel()
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now() + max(1, date.timeIntervalSinceNow))
        t.setEventHandler { [weak self] in self?.pumpLocked() }
        t.resume()
        retryTimer = t
    }

    /// Register with the server (gets a fresh PUT target when needed) and create the background task.
    private func startUpload(_ seg: LocalSegment, serverId: String, allowCellular: Bool) {
        guard starting.insert(key(seg)).inserted else { return }
        var queued = seg
        queued.state = .queued
        store.upsert(queued)
        let s = queued   // immutable copy for the detached task
        // A missing file may still be on the server (e.g. verified by an earlier duplicate upload): ask before giving up.
        let fileMissing = !FileManager.default.fileExists(atPath: s.fileURL.path)
        Task.detached { [weak self] in
            guard let self else { return }
            do {
                let needsTarget = fileMissing || s.uploadURL == nil || (s.uploadExpiresAt ?? .distantPast) < Date().addingTimeInterval(60)
                var target: UploadTargetDTO?
                if needsTarget {
                    let res = try await self.api.registerSegment(recordingId: serverId, RegisterSegmentRequest(
                        seq: s.seq, kind: s.kind, size: s.size, durationMs: s.durationMs, ptsStartMs: s.ptsStartMs, ptsEndMs: s.ptsEndMs, sha256: nil))
                    if res.alreadyVerified == true || res.segment.status == "verified" || res.segment.status == "purged" {
                        self.queue.async { self.markVerified(s, etag: res.segment.etag) }
                        return
                    }
                    if fileMissing {
                        self.queue.async { self.markFailed(s, String(localized: "file segment không còn trên máy"), permanent: true) }
                        return
                    }
                    target = res.upload
                } else {
                    target = UploadTargetDTO(url: s.uploadURL!, method: s.uploadMethod ?? "PUT", headers: s.uploadHeaders, expiresAt: Fmt.iso.string(from: s.uploadExpiresAt ?? Date()))
                }
                guard let t = target, let url = URL(string: t.url, relativeTo: self.api.baseURL)?.absoluteURL else {
                    self.queue.async { self.markFailed(s, String(localized: "server không trả về địa chỉ upload"), permanent: false) }
                    return
                }
                var req = URLRequest(url: url)
                req.httpMethod = t.method
                req.allowsCellularAccess = allowCellular
                req.timeoutInterval = 300
                for (k, v) in t.headers { req.setValue(v, forHTTPHeaderField: k) }
                // URLSession sets Content-Length from the file. Same-origin targets (local backend) need our
                // Bearer token; presigned S3 URLs must NOT get it (the signature does not cover it).
                if url.host == self.api.baseURL.host, let token = self.accessTokenProvider?() {
                    req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
                }
                let task = self.session.uploadTask(with: req, fromFile: s.fileURL)
                task.taskDescription = "\(s.recordingLocalId)#\(s.seq)"
                self.queue.async {
                    self.starting.remove(self.key(s))
                    var u = s
                    u.state = .uploading; u.taskId = task.taskIdentifier
                    u.uploadURL = t.url; u.uploadMethod = t.method; u.uploadHeaders = t.headers
                    u.uploadExpiresAt = Fmt.parseISO(t.expiresAt)
                    self.store.upsert(u)
                    self.inFlight.insert(task.taskIdentifier)
                    task.resume()
                    Log.upload.ui("upload", "seg \(s.seq) (\(Fmt.bytes(s.size))) → task \(task.taskIdentifier) \(redactedURL(url))")
                    self.refreshCounters()
                }
            } catch {
                self.queue.async { self.handleFailure(s, error: error) }
            }
        }
    }

    private func confirm(_ seg: LocalSegment, serverId: String) {
        guard confirming.insert(key(seg)).inserted else { return }
        let s = seg
        Task.detached { [weak self] in
            guard let self else { return }
            do {
                let res = try await self.api.confirmSegment(recordingId: serverId, seq: s.seq, etag: s.etag)
                self.queue.async {
                    if res.segment.status == "verified" || res.segment.status == "purged" {
                        self.markVerified(s, etag: res.segment.etag)
                    } else {
                        self.markFailed(s, String(localized: "server chưa xác nhận: \(res.segment.status)"), permanent: false)
                    }
                }
            } catch let e as APIError where e.code == "SIZE_MISMATCH" || e.code == "NOT_UPLOADED" {
                // Object on storage is wrong/missing: re-register and upload again.
                self.queue.async {
                    self.confirming.remove(self.key(s))
                    var u = s
                    u.uploadURL = nil; u.state = .queued; u.attempts += 1; u.lastError = e.localizedDescription; u.updatedAt = Date()
                    self.store.upsert(u)
                    Log.upload.ui("upload", "seg \(s.seq) confirm: \(e.code ?? "") → upload lại")
                    self.pumpLocked()
                }
            } catch {
                self.queue.async { self.handleFailure(s, error: error) }
            }
        }
    }

    private func markVerified(_ seg: LocalSegment, etag: String?) {
        DispatchQueue.main.async { if self.quotaMessage != nil { self.quotaMessage = nil } }
        starting.remove(key(seg)); confirming.remove(key(seg))
        if store.segment(seg.recordingLocalId, seq: seg.seq)?.state == .deletedLocal { return }
        var s = seg
        s.state = .verified; s.etag = etag ?? s.etag; s.taskId = nil; s.lastError = nil; s.updatedAt = Date()
        store.upsert(s)
        // Only now is the local copy redundant (ADR-0002).
        if (try? FileManager.default.removeItem(at: s.fileURL)) != nil || !FileManager.default.fileExists(atPath: s.fileURL.path) {
            s.state = .deletedLocal
            store.upsert(s)
        }
        DispatchQueue.main.async { self.lastVerifiedSeq = s.seq }
        Log.upload.ui("upload", "seg \(s.seq) đã xác nhận ✓ (xoá bản local)")
        refreshCounters()
        maybeFinish(recordingLocalId: s.recordingLocalId)
        pumpLocked()
    }

    private func handleFailure(_ seg: LocalSegment, error: Error) {
        let api = error as? APIError
        let retryable = api?.isRetryable ?? true
        let msg = error.localizedDescription
        if let api, api.code == "QUOTA_EXCEEDED" {
            // Storage quota full: keep the segment queued (it uploads once the user frees space) and tell the UI.
            if case let .http(_, _, message) = api { DispatchQueue.main.async { self.quotaMessage = message } }
            markFailed(seg, msg, permanent: false)
            return
        }
        if let api, api.status == 401 || api.status == 403 || (api.status == 409 && api.code == "BAD_STATE") {
            // Auth gone (retry with fresh token later) or recording no longer accepting segments (permanent).
            markFailed(seg, msg, permanent: api.code == "BAD_STATE")
            return
        }
        markFailed(seg, msg, permanent: !retryable && (api?.status ?? 0) < 500)
    }

    private func markFailed(_ seg: LocalSegment, _ message: String, permanent: Bool) {
        starting.remove(key(seg)); confirming.remove(key(seg))
        if alreadyDone(seg) { refreshCounters(); return }
        var s = seg
        s.attempts += 1
        s.lastError = message
        s.taskId = nil
        s.updatedAt = Date()
        s.uploadURL = nil   // always fetch a fresh target on retry (presigned URLs expire; tokens rotate)
        s.state = (permanent || s.attempts >= Backoff.maxAttempts) ? .failed : .queued
        store.upsert(s)
        DispatchQueue.main.async { self.lastError = "seg \(s.seq): \(message)" }
        Log.upload.ui("upload", "seg \(s.seq) lỗi (lần \(s.attempts)): \(message)\(s.state == .failed ? " → BỎ CUỘC" : "")")
        refreshCounters()
        if s.state == .queued { scheduleRetry(at: Backoff.nextRetryDate(attempt: s.attempts, from: s.updatedAt)) }
    }

    /// If every segment of an `uploading` recording is verified, tell the server to assemble.
    func maybeFinish(recordingLocalId: String) {
        queue.async { self.maybeFinishLocked(recordingLocalId: recordingLocalId) }
    }

    private func maybeFinishLocked(recordingLocalId: String) {
        guard let rec = store.recording(recordingLocalId), rec.state == .uploading, let serverId = rec.serverId,
              let count = rec.segmentCount, !finishing.contains(recordingLocalId) else { return }
        let segs = store.segments(of: recordingLocalId)
        let done = segs.filter { $0.state.isDone }
        let haveInit = rec.kind == .file || done.contains { $0.seq == 0 }   // byte-chunk uploads have no init segment
        let mediaDone = Set(done.filter { $0.seq > 0 }.map(\.seq))
        let expected = count > 0 ? Set(1...count) : Set<Int>()
        guard haveInit, expected.isSubset(of: mediaDone) else { return }
        finishing.insert(recordingLocalId)
        let partial = rec.error != nil
        Task.detached { [weak self] in
            guard let self else { return }
            do {
                let res = try await self.api.finish(recordingId: serverId, FinishRequest(segmentCount: count, durationMs: rec.durationMs, partial: partial))
                self.queue.async {
                    var done = rec
                    done.state = res.recording.status == "validated" || res.recording.status == "completed" ? .completed : .finishing
                    done.serverStatus = res.recording.status
                    done.finishedAt = Date()
                    self.store.update(done)
                    self.finishing.remove(recordingLocalId)
                    Log.upload.ui("upload", "finish \(serverId.prefix(8)): \(res.recording.status), assembling=\(res.assembling)")
                    DispatchQueue.main.async { self.onRecordingFinished?(recordingLocalId, .success(res)) }
                }
            } catch {
                self.queue.async {
                    self.finishing.remove(recordingLocalId)
                    let api = error as? APIError
                    if let api, !api.isRetryable, api.status != 401 {
                        var failed = rec
                        failed.state = .failed; failed.error = api.localizedDescription
                        self.store.update(failed)
                    }
                    Log.upload.ui("upload", "finish lỗi: \(error.localizedDescription)")
                    DispatchQueue.main.async { self.onRecordingFinished?(recordingLocalId, .failure(error)) }
                    if (error as? APIError)?.isRetryable ?? true { self.scheduleRetry(at: Date().addingTimeInterval(15)) }
                }
            }
        }
    }

    private func refreshCounters() {
        let bytes = store.pendingBytes()
        let count = store.pendingCount()
        let uploading = inFlight.count
        DispatchQueue.main.async {
            self.pendingBytes = bytes; self.pendingCount = count; self.uploadingCount = uploading
        }
    }

    private func recordSent(_ bytes: Int64) {
        let now = Date()
        rateWindow.append((now, bytes))
        rateWindow.removeAll { now.timeIntervalSince($0.0) > 10 }
        let total = rateWindow.reduce(0) { $0 + $1.1 }
        let span = max(1, now.timeIntervalSince(rateWindow.first?.0 ?? now))
        let mbps = Double(total) * 8 / span / 1_000_000
        DispatchQueue.main.async { self.uploadMbps = mbps; self.uploadedBytesSession += bytes }
    }
}

// MARK: - URLSession delegate

extension UploadService: URLSessionDelegate, URLSessionTaskDelegate, URLSessionDataDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        queue.async {
            self.recordSent(bytesSent)
            if let key = task.taskDescription { self.sentByTask[key] = totalBytesSent }
            self.publishInFlight(force: false)
        }
    }

    /// Push the per-segment byte counters to the UI, throttled.
    private func publishInFlight(force: Bool) {
        let now = Date()
        guard force || now.timeIntervalSince(lastSentPublish) >= 0.5 else { return }
        lastSentPublish = now
        let snapshot = sentByTask
        DispatchQueue.main.async { self.inFlightSent = snapshot }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        queue.async {
            self.inFlight.remove(task.taskIdentifier)
            if let key = task.taskDescription, self.sentByTask.removeValue(forKey: key) != nil { self.publishInFlight(force: true) }
            guard let seg = self.store.segment(taskId: task.taskIdentifier) ?? self.segmentFromDescription(task.taskDescription) else {
                Log.upload.ui("upload", "task \(task.taskIdentifier) hoàn tất nhưng không khớp segment nào")
                self.refreshCounters()
                return
            }
            if let error {
                self.markFailed(seg, String(localized: "mạng: \(error.localizedDescription)"), permanent: false)
                return
            }
            let http = task.response as? HTTPURLResponse
            let status = http?.statusCode ?? 0
            if self.alreadyDone(seg) { self.refreshCounters(); return }
            if (200..<300).contains(status) {
                var s = seg
                s.state = .uploaded; s.taskId = nil
                s.etag = http?.value(forHTTPHeaderField: "ETag"); s.updatedAt = Date()
                self.store.upsert(s)
                Log.upload.ui("upload", "seg \(s.seq) PUT xong (HTTP \(status)) → xác nhận")
                if let serverId = self.store.recording(s.recordingLocalId)?.serverId { self.confirm(s, serverId: serverId) }
            } else {
                // 403 = presigned URL expired / signature mismatch; 401 = our token expired. Both → fresh target.
                self.markFailed(seg, "HTTP \(status) khi PUT", permanent: status == 413)
            }
        }
    }

    private func segmentFromDescription(_ d: String?) -> LocalSegment? {
        guard let d, let hash = d.lastIndex(of: "#"), let seq = Int(d[d.index(after: hash)...]) else { return nil }
        return store.segment(String(d[..<hash]), seq: seq)
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        BackgroundSessionRegistry.shared.finish(identifier: Self.sessionIdentifier)
    }

    func urlSession(_ session: URLSession, didBecomeInvalidWithError error: Error?) {
        Log.upload.ui("upload", "session nền bị huỷ: \(error?.localizedDescription ?? "-")")
    }
}
