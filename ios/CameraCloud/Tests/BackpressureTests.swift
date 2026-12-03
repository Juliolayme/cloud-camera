import XCTest
@testable import CameraCloud

final class BackpressureTests: XCTestCase {
    let mib: Int64 = 1024 * 1024
    lazy var bp = Backpressure(pendingQuotaBytes: 600 * mib, minFreeDiskBytes: 500 * mib)

    func testOkBelowThresholds() {
        XCTAssertEqual(bp.level(pendingBytes: 100 * mib, freeDiskBytes: 10_000 * mib), .ok)
    }

    func testWarnAtSixtyPercentOfQuota() {
        XCTAssertEqual(bp.level(pendingBytes: 360 * mib, freeDiskBytes: 10_000 * mib), .warn)
        XCTAssertEqual(bp.level(pendingBytes: 359 * mib, freeDiskBytes: 10_000 * mib), .ok)
    }

    func testStopAtQuota() {
        XCTAssertEqual(bp.level(pendingBytes: 600 * mib, freeDiskBytes: 10_000 * mib), .stop)
    }

    func testDiskRailsIndependentOfQuota() {
        XCTAssertEqual(bp.level(pendingBytes: 0, freeDiskBytes: 499 * mib), .stop)
        XCTAssertEqual(bp.level(pendingBytes: 0, freeDiskBytes: 999 * mib), .warn)
        XCTAssertEqual(bp.level(pendingBytes: 0, freeDiskBytes: 1000 * mib), .ok)
    }

    func testFallingBehindNeedsBacklog() {
        XCTAssertFalse(Backpressure.fallingBehind(generationBps: 12_000_000, uploadBps: 1_000_000, pendingSegments: 1))
        XCTAssertTrue(Backpressure.fallingBehind(generationBps: 12_000_000, uploadBps: 1_000_000, pendingSegments: 2))
        XCTAssertFalse(Backpressure.fallingBehind(generationBps: 12_000_000, uploadBps: 12_000_000, pendingSegments: 5))
        XCTAssertFalse(Backpressure.fallingBehind(generationBps: 0, uploadBps: 0, pendingSegments: 5))
    }
}
