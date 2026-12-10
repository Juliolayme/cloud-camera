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

final class OrientationTrackerTests: XCTestCase {
    func testGravityToOrientation() {
        XCTAssertEqual(OrientationTracker.orientation(x: 0, y: -1, z: 0), .portrait)
        XCTAssertEqual(OrientationTracker.orientation(x: 0, y: 1, z: 0), .portraitUpsideDown)
        XCTAssertEqual(OrientationTracker.orientation(x: -1, y: 0, z: 0), .landscapeLeft)   // home side on the right
        XCTAssertEqual(OrientationTracker.orientation(x: 1, y: 0, z: 0), .landscapeRight)
        XCTAssertNil(OrientationTracker.orientation(x: 0.1, y: -0.1, z: -0.99))           // flat on a table
    }
    func testFrontCameraUsesSameRotationAsBack() {
        for o in [UIDeviceOrientation.portrait, .landscapeLeft, .landscapeRight, .portraitUpsideDown] {
            XCTAssertEqual(RecordingService.transform(for: o, position: .front), RecordingService.transform(for: o, position: .back))
        }
        XCTAssertEqual(RecordingService.transform(for: .landscapeLeft, position: .front), .identity)
    }
}
