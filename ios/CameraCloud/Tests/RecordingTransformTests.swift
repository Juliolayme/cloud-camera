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
    func testFrontCameraLandscapeMatchesBack() {
        for o in [UIDeviceOrientation.landscapeLeft, .landscapeRight] {
            XCTAssertEqual(RecordingService.transform(for: o, position: .front), RecordingService.transform(for: o, position: .back))
        }
        XCTAssertEqual(RecordingService.transform(for: .landscapeLeft, position: .front), .identity)
    }
    /// Unmirrored front camera: upright portrait needs the opposite quarter turn of the back camera
    /// (using the back camera's +90° gave upside-down portrait selfies).
    func testFrontCameraPortraitTurnsTheOtherWay() {
        let t = RecordingService.transform(for: .portrait, position: .front)
        XCTAssertEqual(t.a, 0, accuracy: 1e-6); XCTAssertEqual(t.b, -1, accuracy: 1e-6)
        let u = RecordingService.transform(for: .portraitUpsideDown, position: .front)
        XCTAssertEqual(u.b, 1, accuracy: 1e-6)
    }
}
