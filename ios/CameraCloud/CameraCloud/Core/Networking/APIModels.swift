import Foundation

// Codable DTOs matching the server's /api/v1 contract (lib/server/v1.ts, app/api/v1/**).

struct DeviceInfoDTO: Codable {
    var deviceId: String
    var model: String?
    var osVersion: String?
    var appVersion: String?
    var name: String?
}

struct LoginRequest: Codable {
    var username: String
    var password: String
    var device: DeviceInfoDTO
}

struct TokensDTO: Codable {
    var accessToken: String
    var accessTokenExpiresAt: String
    var refreshToken: String
    var refreshTokenExpiresAt: String
    var tokenType: String
}

struct UserDTO: Codable {
    var id: String
    var username: String
    var role: String
}

struct DeviceDTO: Codable {
    var id: String
    var userId: String?
    var username: String?
    var model: String?
    var osVersion: String?
    var appVersion: String?
    var name: String?
    var registeredAt: String?
    var lastSeenAt: String?
    var revoked: Bool
}

struct LoginResponse: Codable {
    var user: UserDTO
    var device: DeviceDTO
    var tokens: TokensDTO
}

struct RefreshResponse: Codable { var tokens: TokensDTO }

struct QualityModeDTO: Codable {
    var width: Int
    var height: Int
    var frameRate: Int
    var videoBitsPerSecond: Int
}

struct MeResponse: Codable {
    struct Settings: Codable {
        var segmentIntervalSec: Int
        var qualityModes: [String: QualityModeDTO]
        var storageBackend: String
    }
    /// Server storage used by this account and its quota (nil quota = unlimited). Optional for older servers.
    struct Storage: Codable {
        var usedBytes: Int64
        var quotaBytes: Int64?
    }
    var user: UserDTO
    var device: DeviceDTO?
    var storage: Storage?
    var settings: Settings
}

struct CreateRecordingRequest: Codable {
    struct ClientInfo: Codable {
        var model: String?
        var osVersion: String?
        var appVersion: String?
        var qualityMode: String?
        var formatDescription: String?
        var codec: String?
    }
    var width: Int
    var height: Int
    var targetFps: Double
    var videoBitrate: Int
    var audio: Bool
    var segmentIntervalSec: Int?
    var clientInfo: ClientInfo?
}

struct LiveStatsDTO: Codable {
    var elapsedMs: Int64
    var measuredFps: Double?
    var droppedFrames: Int?
    var pendingBytes: Int64
    var pendingSegments: Int
    var uploadedBytes: Int64
    var uploadMbps: Double?
    var batteryLevel: Double?
    var lowPowerMode: Bool?
    var thermalState: String?
    var freeDiskBytes: Int64?
    var network: String?
    var lastSegmentSeq: Int?
}

struct ValidationVideoDTO: Codable {
    var codec: String?
    var width: Int?
    var height: Int?
    var measuredFps: Double?
    var avgFrameRate: Double?
}

struct ValidationReportDTO: Codable {
    var verdict: String?
    var reasons: [String]?
    var video: ValidationVideoDTO?
    var rawError: String?
}

struct RecordingDTO: Codable {
    var id: String
    var status: String
    var mode: String?
    var width: Int?
    var height: Int?
    var targetFps: Double?
    var actualTrackFps: Double?
    var verifiedAvgFps: Double?
    var bitrate: Int?
    var duration: Double?
    var fileSize: Int64?
    var createdAt: String
    var completedAt: String?
    var validationStatus: String?
    var validationReport: ValidationReportDTO?
    var uploadedParts: Int?
    var uploadedBytes: Int64?
    var errorMessage: String?
    var segmentIntervalSec: Int?
    var originalName: String?
    var mimeType: String?
    var segmentCount: Int?
    var segmentsVerified: Int?
    var partial: Bool?
}

/// POST /api/v1/files — an existing photo/video from the library, uploaded as byte chunks through the
/// same segment endpoints (seq 1…n, kind "media") and joined byte-for-byte by the server at finish.
struct CreateFileRequest: Codable {
    var name: String
    var contentType: String
    var size: Int64
    var mediaType: String          // video | photo
    var takenAt: String?           // asset creation date (ISO 8601)
    var clientInfo: CreateRecordingRequest.ClientInfo?
}

struct CreateFileResponse: Codable {
    var recording: RecordingDTO
    var chunkSize: Int
}

struct CreateRecordingResponse: Codable {
    var recording: RecordingDTO
    var segmentIntervalSec: Int
    var heartbeatIntervalSec: Int?
}

struct RegisterSegmentRequest: Codable {
    var seq: Int
    var kind: String
    var size: Int64
    var durationMs: Int?
    var ptsStartMs: Int64?
    var ptsEndMs: Int64?
    var sha256: String?
}

struct UploadTargetDTO: Codable {
    var url: String
    var method: String
    var headers: [String: String]
    var expiresAt: String
}

struct SegmentDTO: Codable {
    var seq: Int
    var kind: String
    var status: String
    var declaredSize: Int64?
    var size: Int64?
    var durationMs: Int?
    var etag: String?
    var error: String?
}

struct RegisterSegmentResponse: Codable {
    var segment: SegmentDTO
    var upload: UploadTargetDTO?
    var alreadyVerified: Bool?
}

struct ConfirmSegmentRequest: Codable { var etag: String? }
struct ConfirmSegmentResponse: Codable { var segment: SegmentDTO }

struct FinishRequest: Codable {
    var segmentCount: Int
    var durationMs: Int64?
    var partial: Bool?
}

struct SegmentProgressDTO: Codable {
    var verified: Int
    var initVerified: Bool
    var bytes: Int64
    var durationMs: Int64
    var contiguous: Int
    var maxSeq: Int
    var missing: [Int]
}

struct FinishResponse: Codable {
    var recording: RecordingDTO
    var progress: SegmentProgressDTO
    var assembling: Bool
}

struct RecordingDetailResponse: Codable {
    var recording: RecordingDTO
    var segments: [SegmentDTO]
    var progress: SegmentProgressDTO?
}

struct RecordingsListResponse: Codable { var recordings: [RecordingDTO] }

struct PlaybackResponse: Codable {
    var type: String   // mp4 | hls | none
    var url: String?
    var live: Bool
}

struct OKResponse: Codable { var ok: Bool? }

struct APIErrorBody: Codable {
    var error: String
    var code: String
}
