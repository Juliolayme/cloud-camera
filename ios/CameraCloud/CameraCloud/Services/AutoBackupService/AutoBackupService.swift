import Foundation
import Photos
import UIKit
import Combine

/// Automatic backup of the whole photo library to the signed-in account. There is no on/off switch: it runs
/// whenever the photo permission is granted and the admin has not disabled it for the account; the user only
/// chooses the conditions (Wi‑Fi / charging, see `AppSettings`). Each pass lists `PHAsset`s, skips the ones this
/// account already has (the local file rows kept as markers), and feeds the rest to `FileUploadService` with
/// source "auto", a few at a time so the server never holds hundreds of open uploads. Originals are never
/// changed or deleted. Driven from the foreground tick and from a `BGProcessingTask` (see `AutoBackupScheduler`).
@MainActor
final class AutoBackupService: ObservableObject {
    static let maxInFlight = 4

    enum Stop { case done, more, stopped }

    @Published private(set) var running = false
    @Published var lastError: String?

    private let api: APIClient
    private let store: RecordingStore
    private let files: FileUploadService
    private let uploads: UploadService
    private let settings: AppSettings
    private let session: () -> String?    // current owner id, nil when signed out
    private var pass: Task<Void, Never>?

    init(api: APIClient, store: RecordingStore, files: FileUploadService, uploads: UploadService, settings: AppSettings, session: @escaping () -> String?) {
        self.api = api; self.store = store; self.files = files; self.uploads = uploads; self.settings = settings; self.session = session
    }

    var authorization: PHAuthorizationStatus { PHPhotoLibrary.authorizationStatus(for: .readWrite) }
    var hasAccess: Bool { [.authorized, .limited].contains(authorization) }
    /// The user granted only a hand-picked set ("Selected Photos"): auto backup then sees just those, so we
    /// nudge them to switch to full access for a complete backup.
    var isLimited: Bool { authorization == .limited }

    func requestAccess() async { _ = await PHPhotoLibrary.requestAuthorization(for: .readWrite) }

    /// True when the conditions the user set are met right now.
    func conditionsMet() -> Bool {
        if !settings.autoBackupEnabled { return false }
        if settings.autoBackupWifiOnly && uploads.network != "wifi" { return false }
        if settings.autoBackupChargingOnly {
            let s = UIDevice.current.batteryState
            if s != .charging && s != .full { return false }
        }
        return true
    }

    /// Ask for photo access the first time (status not yet determined), then start a pass. Used right after
    /// sign-in so automatic backup begins without the user having to open Settings.
    /// Called after the user agrees on the consent screen (or toggles it on in Settings): request photo access
    /// if needed, then start. Does nothing until the user has consented.
    func kickOrRequest() {
        guard session() != nil, settings.autoBackupEnabled else { return }
        if authorization == .notDetermined {
            Task { await requestAccess(); kick() }
        } else { kick() }
    }

    /// Kick a pass if one is not already running and the conditions are met (foreground tick calls this).
    func kick() {
        guard pass == nil, session() != nil, hasAccess, conditionsMet() else { return }
        pass = Task { [weak self] in
            _ = await self?.runOnce()
            self?.pass = nil
        }
    }

    /// One pass. `.more` when items remain (time/conditions), `.stopped` when it must not continue.
    func runOnce(maxSeconds: TimeInterval = 8 * 60) async -> Stop {
        guard let owner = session() else { return .stopped }
        guard settings.autoBackupEnabled else { return .stopped }
        guard hasAccess else { lastError = String(localized: "Tự động sao lưu cần quyền truy cập Ảnh."); return .stopped }
        guard conditionsMet() else { return .more }
        // The admin can switch auto backup off for this account.
        do { if try await api.me().backup?.auto == false { return .stopped } } catch { return .more }

        running = true
        defer { running = false }
        let deadline = Date().addingTimeInterval(maxSeconds)

        let already = Set(store.ownedRecordings().filter { $0.kind == .file }.compactMap { $0.assetId })
        let pending = candidates().filter { !already.contains($0) }
        guard !pending.isEmpty else { return .done }
        lastError = nil

        for id in pending {
            if session() != owner { return .stopped }
            if Date() > deadline { return .more }
            if !conditionsMet() { return .more }
            // Keep at most `maxInFlight` auto uploads open at once.
            while inFlightAuto() >= Self.maxInFlight {
                if Date() > deadline || !conditionsMet() { return .more }
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
            await files.add(assetIds: [id], source: "auto")
        }
        return .done
    }

    private func inFlightAuto() -> Int {
        store.ownedRecordings().filter { $0.kind == .file && $0.source == "auto" && [.creating, .recording, .uploading].contains($0.state) }.count
    }

    /// All photos and videos in the library, newest first.
    private func candidates() -> [String] {
        let opts = PHFetchOptions()
        opts.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        opts.predicate = NSPredicate(format: "mediaType == %d OR mediaType == %d", PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue)
        let result = PHAsset.fetchAssets(with: opts)
        var ids: [String] = []
        ids.reserveCapacity(result.count)
        result.enumerateObjects { a, _, _ in ids.append(a.localIdentifier) }
        return ids
    }
}
