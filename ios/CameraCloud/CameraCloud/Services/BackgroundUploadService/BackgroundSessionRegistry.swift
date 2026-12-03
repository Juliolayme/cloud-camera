import Foundation

/// Holds the completion handler iOS gives us in
/// `application(_:handleEventsForBackgroundURLSession:completionHandler:)` until the session
/// delegate reports `urlSessionDidFinishEvents`.
final class BackgroundSessionRegistry {
    static let shared = BackgroundSessionRegistry()
    private var handlers: [String: () -> Void] = [:]
    private let lock = NSLock()

    func store(completionHandler: @escaping () -> Void, for identifier: String) {
        lock.lock(); handlers[identifier] = completionHandler; lock.unlock()
    }

    func finish(identifier: String) {
        lock.lock(); let h = handlers.removeValue(forKey: identifier); lock.unlock()
        if let h { DispatchQueue.main.async(execute: h) }
    }
}
