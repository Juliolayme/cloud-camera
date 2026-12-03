import XCTest
@testable import CameraCloud

final class FormatSelectorTests: XCTestCase {
    private func f(_ i: Int, _ w: Int, _ h: Int, _ fps: Double, _ pf: String = "420v", hdr: Bool = false, binned: Bool = false, fov: Float = 60) -> CameraFormatInfo {
        CameraFormatInfo(index: i, width: w, height: h, maxFps: fps, pixelFormat: pf, isHDR: hdr, isBinned: binned, fieldOfView: fov)
    }

    // Roughly an iPhone 11/12 wide camera format list.
    private let iphone = [
        CameraFormatInfo(index: 0, width: 1280, height: 720, maxFps: 60, pixelFormat: "420v", isHDR: false, isBinned: true, fieldOfView: 60),
        CameraFormatInfo(index: 1, width: 1280, height: 720, maxFps: 240, pixelFormat: "420v", isHDR: false, isBinned: true, fieldOfView: 60),
        CameraFormatInfo(index: 2, width: 1920, height: 1080, maxFps: 30, pixelFormat: "420v", isHDR: false, isBinned: false, fieldOfView: 65),
        CameraFormatInfo(index: 3, width: 1920, height: 1080, maxFps: 30, pixelFormat: "420f", isHDR: false, isBinned: false, fieldOfView: 65),
        CameraFormatInfo(index: 4, width: 1920, height: 1080, maxFps: 60, pixelFormat: "420v", isHDR: false, isBinned: false, fieldOfView: 65),
        CameraFormatInfo(index: 5, width: 1920, height: 1080, maxFps: 60, pixelFormat: "x420", isHDR: true, isBinned: false, fieldOfView: 65),
        CameraFormatInfo(index: 6, width: 1920, height: 1080, maxFps: 240, pixelFormat: "420v", isHDR: false, isBinned: false, fieldOfView: 65),
        CameraFormatInfo(index: 7, width: 3840, height: 2160, maxFps: 60, pixelFormat: "420v", isHDR: false, isBinned: false, fieldOfView: 65),
    ]

    func testPicks1080p60SdrVideoRange() {
        let (fmt, rung) = FormatSelector.select(from: iphone, preset: .p1080f60)!
        XCTAssertEqual(fmt.index, 4)            // not 6 (240 fps exotic), not 5 (HDR)
        XCTAssertEqual(rung, .init(width: 1920, height: 1080, fps: 60))
    }

    func testFallsDownTheLadderWhen60Missing() {
        let only30 = iphone.filter { $0.maxFps <= 30 || $0.height == 720 }
        let (fmt, rung) = FormatSelector.select(from: only30, preset: .p1080f60)!
        XCTAssertEqual(fmt.index, 2)
        XCTAssertEqual(rung.fps, 30)
        XCTAssertEqual(rung.height, 1080)
    }

    func testNeverSelectsHdrOr10Bit() {
        let hdrOnly = [f(0, 1920, 1080, 60, "x420", hdr: true)]
        XCTAssertNil(FormatSelector.select(from: hdrOnly, preset: .p1080f60))
    }

    func test720PresetDoesNotUpgrade() {
        let (fmt, rung) = FormatSelector.select(from: iphone, preset: .p720f30)!
        XCTAssertEqual(fmt.height, 720)
        XCTAssertEqual(rung.fps, 30)
    }

    func testLadders() {
        XCTAssertEqual(FormatSelector.ladder(for: .p1080f60).count, 4)
        XCTAssertEqual(FormatSelector.ladder(for: .p720f30).count, 1)
    }
}
