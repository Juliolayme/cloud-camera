import Foundation
import Combine

/// Root object: owns the long-lived services and the authentication state.
/// Everything is created lazily so the AppDelegate can touch `uploadService` early on a
/// background relaunch without spinning up the camera.
@MainActor
final class AppState: ObservableObject {
    static let shared = AppState()

    @Published private(set) var session: AuthSession?
    @Published private(set) var bootstrapped = false
    @Published var serverURL: URL

    let keychain = KeychainStore(service: "com.ronganminh.cameracloud")
    let settings = AppSettings()
    let store: RecordingStore
    lazy var api = APIClient(baseURL: serverURL, tokenProvider: self)
    lazy var auth = AuthService(api: api, keychain: keychain)
    lazy var uploadService: UploadService = {
        let u = UploadService(api: api, store: store, settings: settings)
        let kc = keychain
        u.accessTokenProvider = { AuthService.cachedAccessToken(keychain: kc) }
        return u
    }()
    lazy var recovery = RecoveryService(api: api, store: store, uploads: uploadService)
    lazy var files: FileUploadService = {
        let f = FileUploadService(api: api, store: store, uploads: uploadService, recovery: recovery)
        f.isRecordingVideo = { [unowned self] in self.recorder.isRecording }
        return f
    }()
    lazy var autoBackup: AutoBackupService = {
        AutoBackupService(api: api, store: store, files: files, uploads: uploadService, settings: settings,
                          session: { [weak self] in self?.session?.user.id })
    }()
    lazy var restore: RestoreService = {
        RestoreService(api: api, session: { [weak self] in self?.session?.user.id })
    }()
    lazy var camera = CameraService()
    lazy var recorder = RecordingService(camera: camera, api: api, store: store, settings: settings, uploads: uploadService)

    var deviceInfo: DeviceInfoDTO { DeviceIdentity.info(keychain: keychain) }

    private init() {
        serverURL = AppSettings.loadServerURL()
        store = RecordingStore(url: FileLayout.databaseURL)
    }

    func bootstrap() async {
        guard !bootstrapped else { return }
        session = auth.restoreSession()
        api.baseURL = serverURL
        bootstrapped = true
        store.setOwner(session?.user.id)
        if session != nil {
            await recovery.reconcileOnLaunch()
            uploadService.resume()
            files.start()
            autoBackup.kickOrRequest()
        }
    }

    func signedIn(_ s: AuthSession) {
        session = s
        store.setOwner(s.user.id)   // only this account's local recordings are shown and uploaded
        uploadService.resume()
        Task { await recovery.reconcileOnLaunch(); files.start(); autoBackup.kickOrRequest() }
    }

    func signOut() async {
        await auth.logout()
        store.setOwner(nil)
        files.refresh()
        session = nil
    }

    /// Delete the account on the server (all videos/photos there), then wipe this account's local
    /// recordings and pending uploads (they could never be uploaded again) and return to sign-in.
    func deleteAccount() async throws {
        if recorder.isRecording { recorder.stop(reason: String(localized: "Đang xoá tài khoản")) }
        try await auth.deleteAccount()
        uploadService.cancelAll()
        for r in store.ownedRecordings() {   // this account's only — other accounts on this phone keep theirs
            store.delete(recording: r.localId)
            try? FileManager.default.removeItem(at: FileLayout.recordingDir(r.localId))
        }
        store.setOwner(nil)
        files.refresh()
        session = nil
    }

    func setServerURL(_ url: URL) {
        serverURL = url
        AppSettings.saveServerURL(url)
        api.baseURL = url
    }
}

/// APIClient asks the AppState for tokens and for a refresh when a request returns 401.
extension AppState: TokenProviding {
    nonisolated func currentAccessToken() -> String? { AuthService.cachedAccessToken(keychain: keychain) }

    func refreshAccessToken() async -> String? {
        let refreshed = await auth.refresh()
        if refreshed == nil { session = nil } // refresh rejected (revoked/expired): back to login
        return refreshed
    }
}
