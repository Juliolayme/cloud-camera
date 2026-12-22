import Foundation

/// Persistent state for recordings and segments (spec §6: SQLite, survives crashes).
/// Thread-safe: every call runs on the database's serial queue.
final class RecordingStore {
    private let db: SQLiteDatabase

    init(url: URL) {
        do {
            db = try SQLiteDatabase(url: url)
            try db.exec(Self.schema)
            try Self.migrateColumns(db)
        } catch {
            fatalError("Cannot open state database: \(error)")
        }
    }

    private static let schema = """
    CREATE TABLE IF NOT EXISTS recordings (
      local_id TEXT PRIMARY KEY, server_id TEXT, state TEXT NOT NULL, created_at REAL NOT NULL,
      width INTEGER NOT NULL, height INTEGER NOT NULL, fps INTEGER NOT NULL, bitrate INTEGER NOT NULL,
      segment_interval INTEGER NOT NULL, segment_count INTEGER, duration_ms INTEGER NOT NULL DEFAULT 0,
      finished_at REAL, error TEXT, server_status TEXT, validation_status TEXT, file_size INTEGER
    );
    CREATE TABLE IF NOT EXISTS segments (
      recording_local_id TEXT NOT NULL REFERENCES recordings(local_id) ON DELETE CASCADE,
      seq INTEGER NOT NULL, kind TEXT NOT NULL, file_path TEXT NOT NULL, size INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0, pts_start_ms INTEGER, pts_end_ms INTEGER,
      state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, task_id INTEGER,
      upload_url TEXT, upload_method TEXT, upload_headers TEXT, upload_expires_at REAL,
      etag TEXT, last_error TEXT, updated_at REAL NOT NULL,
      PRIMARY KEY (recording_local_id, seq)
    );
    CREATE INDEX IF NOT EXISTS idx_segments_state ON segments(state);
    """

    /// Additive migrations for databases created by earlier builds (SQLite has no ADD COLUMN IF NOT EXISTS).
    private static let recordingColumns: [(String, String)] = [
        ("kind", "TEXT NOT NULL DEFAULT 'video'"), ("file_name", "TEXT"), ("content_type", "TEXT"), ("asset_id", "TEXT"),
        ("total_bytes", "INTEGER"), ("produced_bytes", "INTEGER NOT NULL DEFAULT 0"), ("chunk_size", "INTEGER NOT NULL DEFAULT 0"),
        ("asset_deleted", "INTEGER NOT NULL DEFAULT 0"), ("owner_id", "TEXT"),
        ("source", "TEXT NOT NULL DEFAULT 'manual'"),
    ]

    private static func migrateColumns(_ db: SQLiteDatabase) throws {
        // Called from init, before the store is shared (same as the schema exec above).
        let existing = Set(try db.query("PRAGMA table_info(recordings)").compactMap { $0.text("name") })
        for (name, ddl) in recordingColumns where !existing.contains(name) {
            try db.exec("ALTER TABLE recordings ADD COLUMN \(name) \(ddl)")
        }
    }

    // MARK: account scoping
    //
    // Several accounts can sign in on one phone. Every row records its owner, and everything the UI shows or
    // the uploader sends is limited to the signed-in account: one account never sees, uploads (with its own
    // token) or deletes another account's local recordings. The current owner is persisted so a background
    // relaunch for upload events knows it before the UI bootstraps.

    private static let ownerKey = "currentOwnerId"
    private var owner: String? = UserDefaults.standard.string(forKey: RecordingStore.ownerKey)

    var currentOwner: String? { sync { owner } }

    func setOwner(_ id: String?) {
        sync { owner = id }
        if let id { UserDefaults.standard.set(id, forKey: Self.ownerKey) } else { UserDefaults.standard.removeObject(forKey: Self.ownerKey) }
    }

    /// Recordings of the signed-in account (none when signed out).
    func ownedRecordings() -> [LocalRecording] {
        sync {
            guard let owner else { return [] }
            return ((try? db.query("SELECT * FROM recordings WHERE owner_id = ? ORDER BY created_at DESC", [.text(owner)])) ?? []).map(Self.recording(from:))
        }
    }

    /// Rows written before recordings had an owner (builds ≤ 6).
    func unownedRecordings() -> [LocalRecording] {
        sync { ((try? db.query("SELECT * FROM recordings WHERE owner_id IS NULL ORDER BY created_at DESC")) ?? []).map(Self.recording(from:)) }
    }

    private func sync<T>(_ body: () throws -> T) rethrows -> T { try db.queue.sync(execute: body) }

    // MARK: recordings

    /// Upsert. Must NOT be `INSERT OR REPLACE`: with `foreign_keys = ON`, REPLACE deletes the old row and the
    /// `ON DELETE CASCADE` wipes every segment of the recording on each update (found on device: segments 0/0,
    /// uploads never finish, server sessions stuck in `recording` → TOO_MANY_ACTIVE).
    func insert(_ r: LocalRecording) {
        sync {
            try? db.run("""
            INSERT INTO recordings (local_id, server_id, state, created_at, width, height, fps, bitrate, segment_interval, segment_count, duration_ms, finished_at, error, server_status, validation_status, file_size,
                                    kind, file_name, content_type, asset_id, total_bytes, produced_bytes, chunk_size, asset_deleted, owner_id, source)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(local_id) DO UPDATE SET
              server_id = excluded.server_id, state = excluded.state, created_at = excluded.created_at, width = excluded.width,
              height = excluded.height, fps = excluded.fps, bitrate = excluded.bitrate, segment_interval = excluded.segment_interval,
              segment_count = excluded.segment_count, duration_ms = excluded.duration_ms, finished_at = excluded.finished_at, error = excluded.error,
              server_status = excluded.server_status, validation_status = excluded.validation_status, file_size = excluded.file_size,
              kind = excluded.kind, file_name = excluded.file_name, content_type = excluded.content_type, asset_id = excluded.asset_id,
              total_bytes = excluded.total_bytes, produced_bytes = excluded.produced_bytes, chunk_size = excluded.chunk_size,
              asset_deleted = excluded.asset_deleted, owner_id = COALESCE(recordings.owner_id, excluded.owner_id), source = excluded.source
            """, [.text(r.localId), r.serverId.map { .text($0) } ?? .null, .text(r.state.rawValue), .double(r.createdAt.timeIntervalSince1970),
                  .int(Int64(r.width)), .int(Int64(r.height)), .int(Int64(r.requestedFps)), .int(Int64(r.bitrate)), .int(Int64(r.segmentIntervalSec)),
                  r.segmentCount.map { .int(Int64($0)) } ?? .null, .int(r.durationMs), r.finishedAt.map { .double($0.timeIntervalSince1970) } ?? .null,
                  r.error.map { .text($0) } ?? .null, r.serverStatus.map { .text($0) } ?? .null, r.validationStatus.map { .text($0) } ?? .null, r.fileSize.map { .int($0) } ?? .null,
                  .text(r.kind.rawValue), r.fileName.map { .text($0) } ?? .null, r.contentType.map { .text($0) } ?? .null, r.assetId.map { .text($0) } ?? .null,
                  r.totalBytes.map { .int($0) } ?? .null, .int(r.producedBytes), .int(Int64(r.chunkSize)), .int(r.assetDeleted ? 1 : 0),
                  (r.ownerId ?? owner).map { .text($0) } ?? .null, .text(r.source)])
        }
    }

    func update(_ r: LocalRecording) { insert(r) }

    func recording(_ localId: String) -> LocalRecording? {
        sync { (try? db.query("SELECT * FROM recordings WHERE local_id = ?", [.text(localId)]))?.first.map(Self.recording(from:)) }
    }

    func recordings() -> [LocalRecording] {
        sync { ((try? db.query("SELECT * FROM recordings ORDER BY created_at DESC")) ?? []).map(Self.recording(from:)) }
    }

    func delete(recording localId: String) {
        sync { try? db.run("DELETE FROM recordings WHERE local_id = ?", [.text(localId)]) }
    }

    private static func recording(from row: [String: SQLiteDatabase.Value]) -> LocalRecording {
        LocalRecording(
            localId: row.text("local_id") ?? "", serverId: row.text("server_id"),
            state: LocalRecordingState(rawValue: row.text("state") ?? "") ?? .failed,
            createdAt: Date(timeIntervalSince1970: row.double("created_at") ?? 0),
            width: Int(row.int("width") ?? 0), height: Int(row.int("height") ?? 0), requestedFps: Int(row.int("fps") ?? 0),
            bitrate: Int(row.int("bitrate") ?? 0), segmentIntervalSec: Int(row.int("segment_interval") ?? 20),
            segmentCount: row.int("segment_count").map { Int($0) }, durationMs: row.int("duration_ms") ?? 0,
            finishedAt: row.double("finished_at").map { Date(timeIntervalSince1970: $0) }, error: row.text("error"),
            serverStatus: row.text("server_status"), validationStatus: row.text("validation_status"), fileSize: row.int("file_size"),
            kind: LocalRecordingKind(rawValue: row.text("kind") ?? "video") ?? .video, fileName: row.text("file_name"),
            contentType: row.text("content_type"), assetId: row.text("asset_id"), totalBytes: row.int("total_bytes"),
            producedBytes: row.int("produced_bytes") ?? 0, chunkSize: Int(row.int("chunk_size") ?? 0), assetDeleted: (row.int("asset_deleted") ?? 0) != 0,
            ownerId: row.text("owner_id"), source: row.text("source") ?? "manual")
    }

    // MARK: segments

    func upsert(_ s: LocalSegment) {
        let headers = (try? JSONEncoder().encode(s.uploadHeaders)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        sync {
            try? db.run("""
            INSERT OR REPLACE INTO segments (recording_local_id, seq, kind, file_path, size, duration_ms, pts_start_ms, pts_end_ms, state, attempts, task_id, upload_url, upload_method, upload_headers, upload_expires_at, etag, last_error, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """, [.text(s.recordingLocalId), .int(Int64(s.seq)), .text(s.kind), .text(s.fileURL.path), .int(s.size), .int(Int64(s.durationMs)),
                  s.ptsStartMs.map { .int($0) } ?? .null, s.ptsEndMs.map { .int($0) } ?? .null, .text(s.state.rawValue), .int(Int64(s.attempts)),
                  s.taskId.map { .int(Int64($0)) } ?? .null, s.uploadURL.map { .text($0) } ?? .null, s.uploadMethod.map { .text($0) } ?? .null, .text(headers),
                  s.uploadExpiresAt.map { .double($0.timeIntervalSince1970) } ?? .null, s.etag.map { .text($0) } ?? .null, s.lastError.map { .text($0) } ?? .null,
                  .double(Date().timeIntervalSince1970)])
        }
    }

    func segments(of localId: String) -> [LocalSegment] {
        sync { ((try? db.query("SELECT * FROM segments WHERE recording_local_id = ? ORDER BY seq", [.text(localId)])) ?? []).map(Self.segment(from:)) }
    }

    /// Drop every segment row of a recording (after abort: its files are gone, so nothing is pending).
    func deleteSegments(of localId: String) {
        sync { try? db.run("DELETE FROM segments WHERE recording_local_id = ?", [.text(localId)]) }
    }

    func segment(_ localId: String, seq: Int) -> LocalSegment? {
        sync { (try? db.query("SELECT * FROM segments WHERE recording_local_id = ? AND seq = ?", [.text(localId), .int(Int64(seq))]))?.first.map(Self.segment(from:)) }
    }

    func segment(taskId: Int) -> LocalSegment? {
        sync { (try? db.query("SELECT * FROM segments WHERE task_id = ? AND state = 'uploading'", [.int(Int64(taskId))]))?.first.map(Self.segment(from:)) }
    }

    /// All segments still needing work, oldest recording first then by seq (init segment first).
    /// The signed-in account's segments still needing work (another account's are never sent with this token).
    func pendingSegments() -> [LocalSegment] {
        sync {
            guard let owner else { return [] }
            return ((try? db.query("""
            SELECT s.* FROM segments s JOIN recordings r ON r.local_id = s.recording_local_id
            WHERE s.state IN ('closed','queued','uploading','uploaded','failed') AND r.state NOT IN ('aborted','failed')
              AND r.owner_id = ?
            ORDER BY r.created_at ASC, s.seq ASC
            """, [.text(owner)])) ?? []).map(Self.segment(from:))
        }
    }

    /// Give a pre-owner (build ≤ 6) row to the account the server confirmed owns it.
    func adopt(recording localId: String, owner id: String) {
        sync { _ = try? db.run("UPDATE recordings SET owner_id = ? WHERE local_id = ? AND owner_id IS NULL", [.text(id), .text(localId)]) }
    }

    private static let pendingOfOwner = """
    FROM segments s JOIN recordings r ON r.local_id = s.recording_local_id
    WHERE s.state IN ('closed','queued','uploading','uploaded','failed') AND r.owner_id = ?
    """

    func pendingBytes() -> Int64 {
        sync {
            guard let owner else { return 0 }
            return (try? db.query("SELECT COALESCE(SUM(s.size),0) AS b " + Self.pendingOfOwner, [.text(owner)]))?.first?.int("b") ?? 0
        }
    }

    func pendingCount() -> Int {
        sync {
            guard let owner else { return 0 }
            return Int((try? db.query("SELECT COUNT(*) AS n " + Self.pendingOfOwner, [.text(owner)]))?.first?.int("n") ?? 0)
        }
    }

    private static func segment(from row: [String: SQLiteDatabase.Value]) -> LocalSegment {
        let headers = row.text("upload_headers").flatMap { try? JSONDecoder().decode([String: String].self, from: Data($0.utf8)) } ?? [:]
        return LocalSegment(
            recordingLocalId: row.text("recording_local_id") ?? "", seq: Int(row.int("seq") ?? 0), kind: row.text("kind") ?? "media",
            fileURL: URL(fileURLWithPath: row.text("file_path") ?? ""), size: row.int("size") ?? 0, durationMs: Int(row.int("duration_ms") ?? 0),
            ptsStartMs: row.int("pts_start_ms"), ptsEndMs: row.int("pts_end_ms"),
            state: SegmentState(rawValue: row.text("state") ?? "") ?? .failed, attempts: Int(row.int("attempts") ?? 0),
            taskId: row.int("task_id").map { Int($0) }, uploadURL: row.text("upload_url"), uploadMethod: row.text("upload_method"), uploadHeaders: headers,
            uploadExpiresAt: row.double("upload_expires_at").map { Date(timeIntervalSince1970: $0) }, etag: row.text("etag"), lastError: row.text("last_error"),
            updatedAt: Date(timeIntervalSince1970: row.double("updated_at") ?? 0))
    }
}
