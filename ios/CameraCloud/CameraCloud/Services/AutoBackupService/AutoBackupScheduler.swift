import Foundation
import BackgroundTasks
import UIKit

/// Runs `AutoBackupService` from the system in the background. iOS launches the processing task at a time it
/// chooses (roughly when the phone is idle, and — when we ask — on power + network), gives it a short window,
/// and we reschedule at the end so backups keep making progress without the app being open. The admin switch
/// and the user's Wi‑Fi/charging conditions are still honoured inside the pass.
enum AutoBackupScheduler {
    static let taskId = "com.ronganminh.cameracloud.autobackup"

    /// Register the launch handler. Must be called before the app finishes launching.
    static func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: taskId, using: nil) { task in
            guard let task = task as? BGProcessingTask else { task.setTaskCompleted(success: true); return }
            handle(task)
        }
    }

    /// Ask iOS to run us again later. Safe to call repeatedly; it replaces the pending request.
    @MainActor static func schedule() {
        let req = BGProcessingTaskRequest(identifier: taskId)
        req.requiresNetworkConnectivity = true
        req.requiresExternalPower = AppState.shared.settings.autoBackupChargingOnly
        req.earliestBeginDate = Date().addingTimeInterval(15 * 60)
        do { try BGTaskScheduler.shared.submit(req) } catch {
            Log.upload.info("auto-backup schedule failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    private static func handle(_ task: BGProcessingTask) {
        let work = Task { @MainActor in
            schedule()   // always leave a follow-up queued
            let result = await AppState.shared.autoBackup.runOnce(maxSeconds: 25)
            task.setTaskCompleted(success: result != .stopped)
        }
        task.expirationHandler = { work.cancel() }
    }
}
