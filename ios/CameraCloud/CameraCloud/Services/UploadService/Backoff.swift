import Foundation

/// Exponential backoff with full jitter: delay ∈ [0.5, 1] × min(cap, base × 2^attempt).
enum Backoff {
    static let maxAttempts = 10

    static func delay(attempt: Int, base: TimeInterval = 2, cap: TimeInterval = 120, random: Double = Double.random(in: 0.5...1.0)) -> TimeInterval {
        let raw = min(cap, base * pow(2, Double(max(0, attempt - 1))))
        return raw * random
    }

    static func nextRetryDate(attempt: Int, from date: Date) -> Date {
        date.addingTimeInterval(delay(attempt: attempt))
    }
}
