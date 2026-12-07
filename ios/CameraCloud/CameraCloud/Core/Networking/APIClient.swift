import Foundation

enum APIError: Error, LocalizedError {
    case http(status: Int, code: String, message: String)
    case network(Error)
    case decoding(Error)
    case unauthenticated
    case invalidResponse

    var errorDescription: String? {
        switch self {
        case let .http(status, code, message): return "\(message) (\(code), HTTP \(status))"
        case let .network(e): return "Lỗi mạng: \(e.localizedDescription)"
        case let .decoding(e): return "Phản hồi không hợp lệ: \(e.localizedDescription)"
        case .unauthenticated: return "Phiên đăng nhập hết hạn"
        case .invalidResponse: return "Phản hồi không hợp lệ"
        }
    }

    var code: String? { if case let .http(_, c, _) = self { return c } else { return nil } }
    var status: Int? { if case let .http(s, _, _) = self { return s } else { return nil } }
    /// Worth retrying later (server/network trouble) as opposed to a definite rejection.
    var isRetryable: Bool {
        switch self {
        case .network: return true
        case let .http(status, _, _): return status == 429 || status == 408 || status >= 500
        default: return false
        }
    }
}

protocol TokenProviding: AnyObject {
    func currentAccessToken() -> String?
    /// Called once on a 401; return a new access token or nil if the session is gone.
    func refreshAccessToken() async -> String?
}

/// Thin JSON client for /api/v1 with Bearer auth and one automatic refresh on 401.
/// Uses a foreground URLSession; segment bodies go through UploadService's background session.
final class APIClient {
    var baseURL: URL
    private weak var tokenProvider: TokenProviding?
    private let session: URLSession
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()
    private var refreshTask: Task<String?, Never>?

    init(baseURL: URL, tokenProvider: TokenProviding) {
        self.baseURL = baseURL
        self.tokenProvider = tokenProvider
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 30
        cfg.timeoutIntervalForResource = 120
        cfg.waitsForConnectivity = false
        session = URLSession(configuration: cfg)
    }

    // MARK: - public endpoints

    func login(_ req: LoginRequest) async throws -> LoginResponse {
        try await send("POST", "/api/v1/auth/login", body: req, auth: false)
    }
    /// Public sign-up: same body and response as login (the new account is signed in at once).
    func register(_ req: LoginRequest) async throws -> LoginResponse {
        try await send("POST", "/api/v1/auth/register", body: req, auth: false)
    }
    func refresh(refreshToken: String) async throws -> RefreshResponse {
        try await send("POST", "/api/v1/auth/refresh", body: ["refreshToken": refreshToken], auth: false)
    }
    func logout() async throws -> OKResponse { try await send("POST", "/api/v1/auth/logout", body: Empty()) }
    func me() async throws -> MeResponse { try await send("GET", "/api/v1/me", body: nil as Empty?) }
    /// Deletes the account and all its server data (Guideline 5.1.1(v)). Irreversible.
    func deleteAccount() async throws -> OKResponse { try await send("DELETE", "/api/v1/me", body: Empty()) }
    func createRecording(_ req: CreateRecordingRequest) async throws -> CreateRecordingResponse {
        try await send("POST", "/api/v1/recordings", body: req)
    }
    func createFile(_ req: CreateFileRequest) async throws -> CreateFileResponse {
        try await send("POST", "/api/v1/files", body: req)
    }
    func registerSegment(recordingId: String, _ req: RegisterSegmentRequest) async throws -> RegisterSegmentResponse {
        try await send("POST", "/api/v1/recordings/\(recordingId)/segments", body: req)
    }
    func confirmSegment(recordingId: String, seq: Int, etag: String?) async throws -> ConfirmSegmentResponse {
        try await send("POST", "/api/v1/recordings/\(recordingId)/segments/\(seq)/confirm", body: ConfirmSegmentRequest(etag: etag))
    }
    func heartbeat(recordingId: String, _ stats: LiveStatsDTO) async throws -> OKResponse {
        try await send("POST", "/api/v1/recordings/\(recordingId)/heartbeat", body: stats)
    }
    func finish(recordingId: String, _ req: FinishRequest) async throws -> FinishResponse {
        try await send("POST", "/api/v1/recordings/\(recordingId)/finish", body: req)
    }
    func abort(recordingId: String) async throws -> OKResponse {
        try await send("POST", "/api/v1/recordings/\(recordingId)/abort", body: Empty())
    }
    func recording(id: String) async throws -> RecordingDetailResponse {
        try await send("GET", "/api/v1/recordings/\(id)", body: nil as Empty?)
    }
    func recordings() async throws -> RecordingsListResponse { try await send("GET", "/api/v1/recordings", body: nil as Empty?) }
    func playback(recordingId: String) async throws -> PlaybackResponse {
        try await send("GET", "/api/v1/recordings/\(recordingId)/playback", body: nil as Empty?)
    }
    func revokeDevice(id: String) async throws -> OKResponse {
        try await send("POST", "/api/v1/devices/revoke", body: ["deviceId": id])
    }

    struct Empty: Codable {}

    // MARK: - core

    private func send<B: Encodable, R: Decodable>(_ method: String, _ path: String, body: B?, auth: Bool = true, retryOn401: Bool = true) async throws -> R {
        var req = URLRequest(url: baseURL.appendingPathComponent(path))
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body, method != "GET" {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try encoder.encode(body)
        }
        if auth {
            guard let token = tokenProvider?.currentAccessToken() else { throw APIError.unauthenticated }
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        let (data, response): (Data, URLResponse)
        do { (data, response) = try await session.data(for: req) } catch { throw APIError.network(error) }
        guard let http = response as? HTTPURLResponse else { throw APIError.invalidResponse }
        if http.statusCode == 401, auth, retryOn401 {
            if await refreshOnce() != nil {
                return try await send(method, path, body: body, auth: auth, retryOn401: false)
            }
            throw APIError.unauthenticated
        }
        guard (200..<300).contains(http.statusCode) else {
            let err = try? decoder.decode(APIErrorBody.self, from: data)
            Log.api.error("\(method, privacy: .public) \(path, privacy: .public) → \(http.statusCode) \(err?.code ?? "", privacy: .public)")
            throw APIError.http(status: http.statusCode, code: err?.code ?? "HTTP_\(http.statusCode)", message: err?.error ?? "HTTP \(http.statusCode)")
        }
        if data.isEmpty, let empty = OKResponse(ok: true) as? R { return empty }
        do { return try decoder.decode(R.self, from: data) } catch { throw APIError.decoding(error) }
    }

    /// Coalesce concurrent 401s into one refresh.
    private func refreshOnce() async -> String? {
        if let t = refreshTask { return await t.value }
        let t = Task<String?, Never> { [weak self] in
            guard let self, let p = self.tokenProvider else { return nil }
            return await p.refreshAccessToken()
        }
        refreshTask = t
        let v = await t.value
        refreshTask = nil
        return v
    }
}
