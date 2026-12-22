import SwiftUI
import UIKit

/// Entry point. The AppDelegate only exists to receive background-URLSession wake-ups
/// (`application(_:handleEventsForBackgroundURLSession:completionHandler:)`), which SwiftUI's
/// `App` cannot receive on its own.
@main
struct CameraCloudApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var appState = AppState.shared

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(appState)
                .preferredColorScheme(.dark)
                .task { await appState.bootstrap() }
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UIDevice.current.isBatteryMonitoringEnabled = true
        OrientationTracker.shared.start()
        AutoBackupScheduler.register()
        AutoBackupScheduler.schedule()
        return true
    }

    /// Portrait everywhere; landscape only while a video is full screen (see OrientationLock).
    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        OrientationLock.mask
    }

    /// iOS relaunched (or woke) us because background uploads finished. We must recreate the
    /// session with the same identifier and call the handler once all delegate events are delivered.
    func application(_ application: UIApplication,
                     handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        Log.upload.info("handleEventsForBackgroundURLSession \(identifier, privacy: .public)")
        BackgroundSessionRegistry.shared.store(completionHandler: completionHandler, for: identifier)
        // Touching the service recreates the URLSession (same identifier) so delegate callbacks flow.
        _ = AppState.shared.uploadService
    }
}
