import XCTest

/// Kịch bản kiểm thử trên iPhone thật (docs/MAC-AGENT-HANDOFF.md §6). Chạy thủ công:
///   xcodebuild test -scheme CameraCloudDeviceQA -destination 'id=<UDID>'
/// Yêu cầu: đã đăng nhập sẵn trong app, đã cấp quyền camera/micro, iPhone mở khoá.
/// Mỗi bước chụp màn hình + ghi lại chữ trên HUD (xem trong .xcresult).
final class DeviceQATests: XCTestCase {
    let app = XCUIApplication()
    var step = 0

    override func setUp() { continueAfterFailure = true }

    func pause(_ s: TimeInterval) { _ = XCTWaiter.wait(for: [expectation(description: "pause")], timeout: s) }

    func snap(_ name: String) {
        step += 1
        let label = String(format: "%02d-%@", step, name)
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = label; shot.lifetime = .keepAlways; add(shot)
        let texts = app.staticTexts.allElementsBoundByIndex.prefix(60).map(\.label).filter { !$0.isEmpty }
        let t = XCTAttachment(string: texts.joined(separator: "\n"))
        t.name = label + "-text"; t.lifetime = .keepAlways; add(t)
    }

    var recordButton: XCUIElement { app.buttons["Bắt đầu quay"] }
    var stopButton: XCUIElement { app.buttons["Dừng quay"] }

    func waitEnabled(_ e: XCUIElement, _ timeout: TimeInterval) -> Bool {
        let p = NSPredicate(format: "exists == true AND enabled == true")
        return XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: p, object: e)], timeout: timeout) == .completed
    }

    func openTab(_ name: String) { let b = app.tabBars.buttons[name]; if b.waitForExistence(timeout: 5) { b.tap() } }

    /// Chỉ chụp Thư viện (danh sách trên máy + máy chủ) và chi tiết từng phiên máy chủ; không thay đổi gì.
    func testLibrarySnapshot() {
        app.launch()
        openTab("Thư viện"); pause(6); snap("thu-vien")
        app.swipeUp(); pause(1); snap("thu-vien-duoi")
        let t = XCTAttachment(string: app.debugDescription); t.name = "thu-vien-cay"; t.lifetime = .keepAlways; add(t)
    }

    /// Huỷ các phiên đang treo ("Đang upload" mà không còn segment) bằng nút "Huỷ phiên trên máy chủ".
    func testAbortStuckSessions() {
        app.launch()
        openTab("Thư viện"); pause(5); snap("truoc-khi-huy")
        for i in 1...5 {
            let row = app.staticTexts["Đang upload"].firstMatch
            guard row.waitForExistence(timeout: 5) else { break }
            row.tap(); pause(4)
            let abort = app.buttons["Huỷ phiên trên máy chủ"]
            if !abort.exists { app.swipeUp(); pause(1) }
            guard abort.waitForExistence(timeout: 5) else { snap("khong-co-nut-huy-\(i)"); break }
            abort.tap()
            let confirm = app.buttons["Huỷ phiên"]
            guard confirm.waitForExistence(timeout: 5) else { snap("khong-co-xac-nhan-\(i)"); break }
            confirm.tap(); pause(4); snap("da-huy-\(i)")
            app.navigationBars.buttons.firstMatch.tap(); pause(3)
        }
        app.swipeDown(); pause(4); snap("sau-khi-huy")
    }

    /// Tab "Tải lên": vuốt trái › Huỷ mọi tệp đang tải (huỷ phiên trên máy chủ + xoá phần tạm trên máy).
    func testCancelFileUploads() {
        app.launch()
        openTab("Tải lên"); pause(4); snap("tai-len-truoc")
        let active = NSPredicate(format: "label IN %@", ["Đang chuẩn bị", "Đang chia & gửi", "Đang gửi phần cuối"])
        for i in 1...10 {
            let status = app.staticTexts.matching(active).firstMatch
            guard status.waitForExistence(timeout: 3) else { break }
            let cell = app.cells.containing(.staticText, identifier: status.label).firstMatch
            (cell.exists ? cell : status).swipeLeft()
            let cancel = app.buttons["Huỷ"].firstMatch
            guard cancel.waitForExistence(timeout: 3) else { snap("khong-thay-huy-\(i)"); break }
            cancel.tap(); pause(3)
        }
        pause(2); snap("tai-len-sau")
    }

    func testFullDeviceScenario() {
        app.launch()
        // 0. Bản ghi có segment lỗi từ lần trước → "Thử upload lại"
        openTab("Thư viện"); pause(4)
        let errRow = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'lỗi'")).firstMatch
        if errRow.waitForExistence(timeout: 3) {
            errRow.tap(); pause(3)
            let retry = app.buttons["Thử upload lại"]
            if !retry.exists { app.swipeUp(); pause(1) }
            if retry.waitForExistence(timeout: 3) { retry.tap(); pause(20); snap("thu-upload-lai") }
            app.navigationBars.buttons.firstMatch.tap(); pause(2)
        }
        openTab("Quay")
        XCTAssertTrue(waitEnabled(recordButton, 30), "Nút quay không sẵn sàng (chưa đăng nhập/chưa có quyền?)")
        pause(5); snap("san-sang")

        // A. Quay 2 phút
        recordButton.tap()
        guard stopButton.waitForExistence(timeout: 15) else { snap("khong-vao-quay"); XCTFail("Không vào trạng thái quay"); return }
        for s in stride(from: 20, through: 120, by: 20) { pause(20); snap("dang-quay-\(s)s") }
        stopButton.tap()
        XCTAssertTrue(waitEnabled(recordButton, 60), "Không dừng được")
        pause(3); snap("da-dung")

        // Nhật ký
        let logBtn = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'doc' OR identifier CONTAINS[c] 'doc' OR label CONTAINS[c] 'magnifying'")).firstMatch
        if logBtn.exists { logBtn.tap(); pause(2); snap("nhat-ky"); app.swipeDown(velocity: .fast); pause(2) }
        else { let t = XCTAttachment(string: app.debugDescription); t.name = "khong-thay-nut-nhat-ky"; t.lifetime = .keepAlways; add(t) }

        // B. Upload nền: đưa app ra nền 90 s
        XCUIDevice.shared.press(.home)
        pause(90)
        app.activate(); pause(3); snap("sau-nen-90s")

        // Thư viện
        openTab("Thư viện"); pause(6); snap("thu-vien")
        let firstLocal = app.cells.firstMatch
        if firstLocal.waitForExistence(timeout: 5) { firstLocal.tap(); pause(4); snap("chi-tiet"); app.swipeUp(); pause(1); snap("chi-tiet-duoi"); app.navigationBars.buttons.firstMatch.tap() }
        pause(45)
        app.swipeDown(); pause(5); snap("thu-vien-sau-45s")

        // C. Phục hồi: đang quay thì tắt app
        openTab("Quay")
        XCTAssertTrue(waitEnabled(recordButton, 30))
        recordButton.tap(); pause(20); snap("quay-truoc-khi-kill")
        app.terminate(); pause(3)
        app.launch(); pause(5)
        openTab("Thư viện"); pause(4); snap("phuc-hoi")
        let keep = app.buttons["Giữ phần đã quay"].firstMatch
        if keep.waitForExistence(timeout: 5) { keep.tap(); pause(30); snap("phuc-hoi-da-giu") }
        else { let t = XCTAttachment(string: app.debugDescription); t.name = "khong-thay-giu-phan-da-quay"; t.lifetime = .keepAlways; add(t) }
        pause(30); app.swipeDown(); pause(5); snap("ket-thuc")
        pause(60); app.swipeDown(); pause(5); snap("ket-thuc-sau-60s")
    }
}
