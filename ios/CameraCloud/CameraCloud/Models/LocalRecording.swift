import Foundation

/// Recording state on the phone. `serverId` is the backend's recording id once created.
enum LocalRecordingState: String, Codable {
    case creating        // POST /recordings in flight
    case recording       // capture running
    case stopping        // writer finishing (last segment pending)
    case uploading       // capture done; segments still being uploaded/verified
    case finishing       // all local segments verified; finish sent / waiting for server assembly
    case completed       // server assembled (+ validated or validating)
    case failed
    case aborted
    case interrupted     // app died while recording; needs user decision (finish partial / abort)

    var isActiveCapture: Bool { self == .creating || self == .recording || self == .stopping }
    var label: String {
        switch self {
        case .creating: return String(localized: "Đang tạo phiên")
        case .recording: return String(localized: "Đang quay")
        case .stopping: return String(localized: "Đang dừng")
        case .uploading: return String(localized: "Đang upload")
        case .finishing: return String(localized: "Chờ máy chủ ghép")
        case .completed: return String(localized: "Hoàn tất")
        case .failed: return String(localized: "Thất bại")
        case .aborted: return String(localized: "Đã huỷ")
        case .interrupted: return String(localized: "Bị gián đoạn")
        }
    }
}

struct LocalRecording: Identifiable, Equatable {
    var localId: String
    var serverId: String?
    var state: LocalRecordingState
    var createdAt: Date
    var width: Int
    var height: Int
    var requestedFps: Int
    var bitrate: Int
    var segmentIntervalSec: Int
    var segmentCount: Int?       // media segments produced (known once the writer finished)
    var durationMs: Int64
    var finishedAt: Date?
    var error: String?
    var serverStatus: String?
    var validationStatus: String?
    var fileSize: Int64?
    // File uploads from the photo library (kind == .file). Videos recorded in-app leave these at defaults.
    var kind: LocalRecordingKind = .video
    var fileName: String? = nil
    var contentType: String? = nil
    var assetId: String? = nil          // PHAsset.localIdentifier
    var totalBytes: Int64? = nil        // size of the original file
    var producedBytes: Int64 = 0        // bytes already cut into chunk files (resume point)
    var chunkSize: Int = 0              // bytes per chunk, chosen by the server
    var assetDeleted: Bool = false      // removed from the photo library after a verified upload
    /// Account (server user id) that made this recording. nil only for rows from builds ≤ 6 not yet adopted.
    var ownerId: String? = nil
    var source: String = "manual"       // files: "manual" (picked) or "auto" (automatic library backup)

    var id: String { localId }
}

enum LocalRecordingKind: String, Codable {
    case video   // recorded by this app (fMP4 segments)
    case file    // existing photo/video from the library, uploaded in byte chunks
}
