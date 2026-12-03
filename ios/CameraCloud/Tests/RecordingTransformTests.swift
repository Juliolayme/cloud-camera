import XCTest
import UIKit
@testable import CameraCloud

final class RecordingTransformTests: XCTestCase {
    func testPortraitRotates90() {
        let t = RecordingService.transform(for: .portrait, position: .back)
        XCTAssertEqual(t.a, 0, accuracy: 1e-6); XCTAssertEqual(t.b, 1, accuracy: 1e-6)
    }
    func testLandscapeRightBackIsUpsideDownOfSensor() {
        let t = RecordingService.transform(for: .landscapeRight, position: .back)
        XCTAssertEqual(t.a, -1, accuracy: 1e-6)
    }
    func testUnknownOrientationDefaultsToPortrait() {
        let t = RecordingService.transform(for: .faceUp, position: .back)
        XCTAssertEqual(t.b, 1, accuracy: 1e-6)
    }
}
