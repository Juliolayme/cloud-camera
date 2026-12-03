import Foundation

/// Per-segment state machine (spec §6):
/// CREATED → RECORDING → CLOSED → QUEUED → UPLOADING → UPLOADED → VERIFIED → DELETED_LOCAL, or FAILED.
/// CREATED/RECORDING exist only inside the writer (a segment is handed to us already closed), so the
/// persisted states start at CLOSED.
enum SegmentState: String, Codable, CaseIterable {
    case closed       // file written and fsync'd, not yet registered with the server
    case queued       // registered (or waiting to register) and waiting for an upload slot
    case uploading    // background URLSession task in flight
    case uploaded     // HTTP PUT succeeded; confirm pending
    case verified     // server HEAD-checked the object; safe to delete locally
    case deletedLocal // local file removed
    case failed       // gave up after max attempts (user may retry)

    var isPending: Bool { [.closed, .queued, .uploading, .uploaded, .failed].contains(self) }
    var isDone: Bool { self == .verified || self == .deletedLocal }
}

struct LocalSegment: Identifiable, Equatable {
    var recordingLocalId: String
    var seq: Int
    var kind: String            // init | media
    var fileURL: URL
    var size: Int64
    var durationMs: Int
    var ptsStartMs: Int64?
    var ptsEndMs: Int64?
    var state: SegmentState
    var attempts: Int
    var taskId: Int?            // background URLSession task identifier while uploading
    var uploadURL: String?
    var uploadMethod: String?
    var uploadHeaders: [String: String]
    var uploadExpiresAt: Date?
    var etag: String?
    var lastError: String?
    var updatedAt: Date

    var id: String { "\(recordingLocalId)#\(seq)" }
}
