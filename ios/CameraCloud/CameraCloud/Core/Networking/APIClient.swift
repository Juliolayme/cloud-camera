import Foundation

enum APIError: Error, LocalizedError {
    case http(status: Int, code: String, message: String)
    case network(Error)
    case decoding(Error)
    case unauthenticated
    case invalidResponse

    var errorDescription: String? {
        switch self {
        case let .http(status, code, message):
            if let friendly = Self.friendly(code) { return "\(friendly) (\(code))" }
            return "\(message) (\(code), HTTP \(status))"
        case let .network(e): return String(localized: "Lỗi mạng: \(e.localizedDescription)")
        case let .decoding(e): return String(localized: "Phản hồi không hợp lệ: \(e.localizedDescription)")
        case .unauthenticated: return String(localized: "Phiên đăng nhập hết hạn")
        case .invalidResponse: return String(localized: "Phản hồi không hợp lệ")
        }
    }

    /// Server messages are English; show the common ones in the app's language. The code stays in the text
    /// (callers match on it, e.g. TOO_MANY_ACTIVE).
    static func friendly(_ code: String) -> String? {
        switch code {
        case "BAD_CREDENTIALS": return String(localized: "Sai tên đăng nhập hoặc mật khẩu")
        case "USERNAME_TAKEN": return String(localized: "Tên đăng nhập này đã có người dùng")
        case "BAD_USERNAME": return String(localized: "Tên đăng nhập không hợp lệ")
        case "WEAK_PASSWORD": return String(localized: "Mật khẩu quá ngắn hoặc quá yếu")
        case "RATE_LIMITED": return String(localized: "Thử quá nhiều lần, vui lòng đợi một lát")
        case "REGISTRATION_CLOSED": return String(localized: "Đăng ký tài khoản mới đang tạm đóng")
        case "DEVICE_REVOKED": return String(localized: "Thiết bị này đã bị quản trị viên thu hồi")
        case "DEVICE_OWNED": return String(localized: "Thiết bị này đang gắn với tài khoản khác")
        case "STORAGE_FULL": return String(localized: "Máy chủ đã hết dung lượng")
        case "TOO_MANY_ACTIVE": return String(localized: "Đang có quá nhiều phiên quay chưa kết thúc")
        default: return nil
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
    func adminUsers() async throws -> AdminUsersResponse { try await send("GET", "/api/admin/users", body: nil as Empty?) }
    func adminPatchUser(id: String, _ req: AdminPatchUserRequest) async throws -> AdminUserResponse {
        try await send("PATCH", "/api/admin/users/\(id)", body: req)
    }
    func playback(recordingId: String) async throws -> PlaybackResponse {
        try await send("GET", "/api/v1/recordings/\(recordingId)/playback", body: nil as Empty?)
    }
    func revokeDevice(id: String) async throws -> OKResponse {
        try await send("POST", "/api/v1/devices/revoke", body: ["deviceId": id])
    }

    /// Downloads a finished recording or library file (`/api/recordings/:id/download`) to a temporary file named
    /// like the original. Follows the S3 redirect; refreshes the token once on 401. Caller deletes the file.
    func download(recordingId: String, progress: @escaping @Sendable (Double) -> Void, retryOn401: Bool = true) async throws -> URL {
        var req = URLRequest(url: baseURL.appendingPathComponent("/api/recordings/\(recordingId)/download"))
        guard let token = tokenProvider?.currentAccessToken() else { throw APIError.unauthenticated }
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (tmp, response): (URL, URLResponse)
        do { (tmp, response) = try await DownloadRunner.run(req, progress: progress) } catch { throw APIError.network(error) }
        guard let http = response as? HTTPURLResponse else { throw APIError.invalidResponse }
        if http.statusCode == 401, retryOn401 {
            try? FileManager.default.removeItem(at: tmp)
            guard await refreshOnce() != nil else { throw APIError.unauthenticated }
            return try await download(recordingId: recordingId, progress: progress, retryOn401: false)
        }
        guard (200..<300).contains(http.statusCode) else {
            let data = (try? Data(contentsOf: tmp)) ?? Data()
            try? FileManager.default.removeItem(at: tmp)
            let err = try? decoder.decode(APIErrorBody.self, from: data)
            throw APIError.http(status: http.statusCode, code: err?.code ?? "HTTP_\(http.statusCode)", message: err?.error ?? "HTTP \(http.statusCode)")
        }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("downloads/\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let name = http.suggestedFilename.flatMap { $0.isEmpty ? nil : $0 } ?? "recording-\(recordingId).mp4"
        let dest = dir.appendingPathComponent(name)
        try FileManager.default.moveItem(at: tmp, to: dest)
        return dest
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

/// One download task with progress. The file is moved out of URLSession's temporary location inside
/// `didFinishDownloadingTo` (it is deleted right after that callback returns).
private final class DownloadRunner: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    private let onProgress: @Sendable (Double) -> Void
    private var continuation: CheckedContinuation<(URL, URLResponse), Error>?
    private var saved: URL?
    private var moveError: Error?

    private init(_ onProgress: @escaping @Sendable (Double) -> Void) { self.onProgress = onProgress }

    static func run(_ req: URLRequest, progress: @escaping @Sendable (Double) -> Void) async throws -> (URL, URLResponse) {
        let runner = DownloadRunner(progress)
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 60
        cfg.timeoutIntervalForResource = 6 * 3600   // multi-GB files over a slow link
        let session = URLSession(configuration: cfg, delegate: runner, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let task = session.downloadTask(with: req)
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { cont in
                runner.continuation = cont
                task.resume()
            }
        } onCancel: { task.cancel() }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard totalBytesExpectedToWrite > 0 else { return }
        onProgress(Double(totalBytesWritten) / Double(totalBytesExpectedToWrite))
    }

    /// S3 storage answers /download with a redirect to a presigned URL. URLSession copies the request's headers
    /// onto the redirect, so drop the bearer token when leaving our host: it must not reach the storage host
    /// (and S3 rejects a request that carries both a presigned signature and an Authorization header).
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        var next = request
        if request.url?.host?.lowercased() != task.originalRequest?.url?.host?.lowercased() {
            next.setValue(nil, forHTTPHeaderField: "Authorization")
        }
        completionHandler(next)
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        let dest = FileManager.default.temporaryDirectory.appendingPathComponent("dl-\(UUID().uuidString)")
        do { try FileManager.default.moveItem(at: location, to: dest); saved = dest } catch { moveError = error }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let cont = continuation else { return }
        continuation = nil
        if let error = error ?? moveError { cont.resume(throwing: error); return }
        guard let saved, let response = task.response else { cont.resume(throwing: URLError(.badServerResponse)); return }
        cont.resume(returning: (saved, response))
    }
}
