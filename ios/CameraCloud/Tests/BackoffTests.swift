import XCTest
@testable import CameraCloud

final class BackoffTests: XCTestCase {
    func testGrowsAndCaps() {
        XCTAssertEqual(Backoff.delay(attempt: 1, random: 1), 2)
        XCTAssertEqual(Backoff.delay(attempt: 2, random: 1), 4)
        XCTAssertEqual(Backoff.delay(attempt: 3, random: 1), 8)
        XCTAssertEqual(Backoff.delay(attempt: 7, random: 1), 120)   // 2^6*2=128 → cap 120
        XCTAssertEqual(Backoff.delay(attempt: 20, random: 1), 120)
    }

    func testJitterStaysWithinHalfToFull() {
        for _ in 0..<200 {
            let d = Backoff.delay(attempt: 4)
            XCTAssertGreaterThanOrEqual(d, 8)
            XCTAssertLessThanOrEqual(d, 16)
        }
    }

    func testMaxAttemptsIsBounded() {
        XCTAssertEqual(Backoff.maxAttempts, 10)
        // Worst case total wait before giving up stays under ~15 minutes.
        let total = (1...Backoff.maxAttempts).reduce(0.0) { $0 + Backoff.delay(attempt: $1, random: 1) }
        XCTAssertLessThan(total, 15 * 60)
    }
}
