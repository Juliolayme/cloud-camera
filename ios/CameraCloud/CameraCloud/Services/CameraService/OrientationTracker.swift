import CoreMotion
import UIKit

/// How the phone is physically held, read from gravity (CoreMotion). Unlike `UIDevice.current.orientation`
/// this works while Portrait Orientation Lock is on and in a portrait-only app, so a video started with the
/// phone held sideways is tagged landscape. Flat on a table keeps the last upright reading.
final class OrientationTracker {
    static let shared = OrientationTracker()

    private let motion = CMMotionManager()
    private let lock = NSLock()
    private var last: UIDeviceOrientation = .portrait

    /// Last upright orientation (portrait, portraitUpsideDown, landscapeLeft or landscapeRight).
    var current: UIDeviceOrientation {
        lock.lock(); defer { lock.unlock() }
        return last
    }

    func start() {
        guard motion.isAccelerometerAvailable, !motion.isAccelerometerActive else { return }
        motion.accelerometerUpdateInterval = 0.2
        motion.startAccelerometerUpdates(to: OperationQueue()) { [weak self] data, _ in
            guard let self, let a = data?.acceleration else { return }
            guard let o = Self.orientation(x: a.x, y: a.y, z: a.z) else { return }
            self.lock.lock(); self.last = o; self.lock.unlock()
        }
    }

    func stop() { motion.stopAccelerometerUpdates() }

    /// Gravity in device axes (x → right edge, y → top edge, in portrait) → upright orientation,
    /// or nil when the phone is nearly flat (no reliable answer; keep the previous one).
    static func orientation(x: Double, y: Double, z: Double) -> UIDeviceOrientation? {
        if abs(z) > 0.85 { return nil }
        if abs(y) >= abs(x) { return y < 0 ? .portrait : .portraitUpsideDown }
        return x < 0 ? .landscapeLeft : .landscapeRight
    }
}
