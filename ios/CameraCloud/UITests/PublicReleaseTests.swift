import XCTest

/// Kiểm thử máy thật cho bản phát hành công khai (docs/APP-STORE-PUBLIC.md mục 2) + ảnh chụp màn hình mục 3.6.
/// Chạy từng phần theo thứ tự: test1…, test2…, test3… (scheme CameraCloudDeviceQA, iPhone thật).
/// Tài khoản thử: QA_USER (mặc định test-mac-<yyyymmdd>), mật khẩu 4 ký tự; tài khoản bị xoá ở test3.
final class PublicReleaseTests: XCTestCase {
    let app = XCUIApplication()
    static let user: String = {
        if let u = ProcessInfo.processInfo.environment["QA_USER"], !u.isEmpty { return u }
        let f = DateFormatter(); f.dateFormat = "yyyyMMdd"; f.locale = Locale(identifier: "en_US_POSIX")
        return "test-mac-\(f.string(from: Date()))"
    }()
    static let password: String = {
        if let p = ProcessInfo.processInfo.environment["QA_PASSWORD"], !p.isEmpty { return p }
        return "qa42"
    }()

    override func setUp() { continueAfterFailure = false }

    func pause(_ s: TimeInterval) { _ = XCTWaiter.wait(for: [expectation(description: "pause")], timeout: s) }

    func snap(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name; shot.lifetime = .keepAlways; add(shot)
        let texts = app.staticTexts.allElementsBoundByIndex.prefix(80).map(\.label).filter { !$0.isEmpty }
        let t = XCTAttachment(string: texts.joined(separator: "\n")); t.name = name + "-text"; t.lifetime = .keepAlways; add(t)
    }

    func dump(_ name: String) {
        let t = XCTAttachment(string: app.debugDescription); t.name = name + "-tree"; t.lifetime = .keepAlways; add(t)
    }

    func tab(_ name: String) { let b = app.tabBars.buttons[name]; XCTAssertTrue(b.waitForExistence(timeout: 10), "tab \(name)"); b.tap() }

    func texts() -> String { app.staticTexts.allElementsBoundByIndex.prefix(120).map(\.label).joined(separator: "\n") }

    /// Fresh launch from the home screen (no "◀ <other app>" breadcrumb in screenshots).
    func launchClean() {
        XCUIDevice.shared.press(.home)
        pause(1)
        app.launch()
    }

    /// Type name, Return (the screen moves focus to the password field), then the password.
    func enterCredentials() {
        let name = app.textFields.firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: 10))
        name.tap()
        name.typeText(Self.user)
        // Sign-up uses .newPassword: iOS offers a "Strong Password" that blocks synthesized typing in a
        // SecureField. Reveal the password (plain TextField), decline any suggestion, type, then hide again.
        app.buttons["Hiện mật khẩu"].tap()
        pause(1)
        let pw = app.textFields.element(boundBy: 1)
        pw.tap()
        pause(1)
        for label in ["Choose My Own Password", "Chọn mật khẩu của riêng tôi", "Dùng mật khẩu của riêng tôi"] {
            let b = app.buttons[label].firstMatch
            if b.exists { b.tap(); pause(1); pw.tap() }
        }
        pw.typeText(Self.password)
        pause(1)
        XCTAssertEqual((pw.value as? String)?.count, Self.password.count, "mật khẩu đã nhập — \(app.debugDescription.prefix(1500))")
        app.buttons["Ẩn mật khẩu"].tap()
        pause(1)
    }

    func signOutIfNeeded() {
        guard app.tabBars.firstMatch.waitForExistence(timeout: 8) else { return }
        tab("Cài đặt")
        let out = app.buttons["Đăng xuất"].firstMatch
        for _ in 0..<6 where !out.isHittable { app.swipeUp() }
        out.tap()
        let confirm = app.sheets.buttons["Đăng xuất"].firstMatch.exists ? app.sheets.buttons["Đăng xuất"].firstMatch : app.buttons.matching(identifier: "Đăng xuất").element(boundBy: 1)
        if confirm.waitForExistence(timeout: 3) { confirm.tap() }
        XCTAssertTrue(app.textFields.firstMatch.waitForExistence(timeout: 10), "về màn đăng nhập")
    }

    // a + b
    func test1_SignUpRecordLibrary() {
        launchClean()
        signOutIfNeeded()
        // a. Tạo tài khoản
        let modeSwitch = app.buttons["auth.modeSwitch"]
        XCTAssertTrue(modeSwitch.waitForExistence(timeout: 10))
        modeSwitch.tap(); pause(1)
        enterCredentials()
        app.staticTexts["Camera Cloud"].tap(); pause(1)   // dismiss the keyboard (tap outside fields)
        snap("01-tao-tai-khoan")
        let create = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Tạo tài khoản'")).firstMatch
        XCTAssertTrue(create.isEnabled, "nút Tạo tài khoản bật")
        create.tap()
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 20), "a. đăng ký xong vào app — \(texts())")

        // b. Quay ~1 phút
        tab("Quay")
        let rec = app.buttons["Bắt đầu quay"]
        XCTAssertTrue(rec.waitForExistence(timeout: 20))
        let enabled = NSPredicate(format: "enabled == true")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: enabled, object: rec)], timeout: 30), .completed)
        pause(2); snap("b-san-sang")
        rec.tap()
        XCTAssertTrue(app.buttons["Dừng quay"].waitForExistence(timeout: 15), "b. vào trạng thái quay — \(texts())")
        pause(20); snap("02-dang-quay")
        pause(42)
        app.buttons["Dừng quay"].tap()
        pause(4); snap("b-da-dung")

        // chờ tải lên + máy chủ ghép/kiểm định (tối đa ~6 phút)
        tab("Thư viện")
        var verdict = false
        for _ in 0..<36 {
            pause(10)
            app.swipeDown()   // pull to refresh
            if texts().contains("PASS_1080P") || texts().contains("BELOW_TARGET") { verdict = true; break }
        }
        pause(2); snap("03-thu-vien")
        XCTAssertTrue(verdict, "b. máy chủ đã kiểm định bản quay — \(texts())")
        let row = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'PASS_1080P' OR label BEGINSWITH 'BELOW_TARGET'")).firstMatch
        row.tap(); pause(6)
        snap("04-chi-tiet")
        app.swipeUp(); pause(1); snap("b-chi-tiet-duoi")
    }

    // c — PhotosPicker
    func test2_UploadPhotoAndVideo() {
        launchClean()
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 15), "đang đăng nhập tài khoản thử")
        // Ảnh App Store: Thư viện (mục Máy chủ) + chi tiết bản đã kiểm định
        tab("Thư viện"); pause(6)
        let pass = app.staticTexts["PASS_1080P_60"].firstMatch
        for _ in 0..<8 where !pass.isHittable { app.swipeUp(); pause(1) }
        snap("03-thu-vien")
        if pass.isHittable {
            pass.tap(); pause(8)
            snap("04-chi-tiet")
            app.swipeUp(); pause(1); snap("b-chi-tiet-duoi")
            app.navigationBars.buttons.firstMatch.tap(); pause(2)
        }
        tab("Tải lên"); pause(3)
        let pick = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Chọn ảnh / video'")).firstMatch
        XCTAssertTrue(pick.waitForExistence(timeout: 10), "c. có nút chọn — \(texts())")
        pick.tap(); pause(4)
        dump("c-picker")
        snap("c-picker")
        // Lưới của PhotosPicker: chọn 1 video + 1 ảnh (nhãn ô bắt đầu bằng "Video"/"Photo"/"Ảnh")
        let cells = app.images.allElementsBoundByIndex + app.otherElements.allElementsBoundByIndex + app.buttons.allElementsBoundByIndex
        let video = cells.first { $0.label.lowercased().hasPrefix("video") && $0.isHittable }
        let photo = cells.first { ($0.label.lowercased().hasPrefix("photo") || $0.label.lowercased().hasPrefix("ảnh")) && $0.isHittable }
        XCTAssertNotNil(video, "c. tìm thấy video trong picker"); XCTAssertNotNil(photo, "c. tìm thấy ảnh trong picker")
        video?.tap(); pause(1); photo?.tap(); pause(1)
        let add = app.buttons.matching(NSPredicate(format: "label IN %@", ["Thêm", "Add", "Xong", "Done"])).firstMatch
        XCTAssertTrue(add.waitForExistence(timeout: 5), "c. nút Thêm")
        add.tap()
        pause(15); snap("05-tai-len")
        var done = false
        for _ in 0..<60 {
            pause(10)
            let t = texts()
            if t.components(separatedBy: "Đã tải lên ✓").count - 1 >= 2 { done = true; break }
            if t.contains("Lỗi") { break }
        }
        snap("c-tai-len-ket-qua")
        XCTAssertTrue(done, "c. 2 tệp đã tải lên — \(texts())")
    }

    /// Chỉ chụp thẻ Tải lên (không thao tác).
    func test2b_UploadTabSnapshot() {
        launchClean()
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 15))
        tab("Tải lên"); pause(4)
        snap("05-tai-len")
    }

    // MARK: App Store screenshots with a kept demo account (QA_USER / QA_PASSWORD)

    /// Sign up (or sign in) the demo account and record two short clips. 01 + 02 screenshots.
    func test4_DemoAccountRecordings() {
        launchClean()
        signOutIfNeeded()
        let modeSwitch = app.buttons["auth.modeSwitch"]
        XCTAssertTrue(modeSwitch.waitForExistence(timeout: 10))
        modeSwitch.tap(); pause(1)
        enterCredentials()
        app.staticTexts["Camera Cloud"].tap(); pause(1)
        snap("01-tao-tai-khoan")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Tạo tài khoản'")).firstMatch.tap()
        if !app.tabBars.firstMatch.waitForExistence(timeout: 15) {
            // Already exists (re-run): sign in instead.
            app.buttons["auth.modeSwitch"].tap(); pause(1)
            app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Đăng nhập'")).firstMatch.tap()
            XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 15), "đăng nhập tài khoản demo — \(texts())")
        }
        tab("Quay")
        let rec = app.buttons["Bắt đầu quay"]
        let enabled = NSPredicate(format: "exists == true AND enabled == true")
        for (i, secs) in [(1, 40.0), (2, 25.0)] {
            XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: enabled, object: rec)], timeout: 60), .completed)
            pause(2)
            rec.tap()
            XCTAssertTrue(app.buttons["Dừng quay"].waitForExistence(timeout: 15), "đang quay \(i)")
            pause(14)
            snap(i == 1 ? "02-dang-quay" : "02b-dang-quay")
            pause(secs - 14)
            app.buttons["Dừng quay"].tap()
            pause(20)
        }
    }

    /// After the server validated the clips and files were added: 03–06.
    func test5_Screenshots() {
        launchClean()
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 15))
        tab("Thư viện"); pause(6)
        app.swipeDown(); pause(5)
        snap("03-thu-vien")
        let pass = app.staticTexts["PASS_1080P_60"].firstMatch
        for _ in 0..<6 where !pass.isHittable { app.swipeUp(); pause(1) }
        if pass.isHittable {
            pass.tap(); pause(10)
            snap("04-chi-tiet")
            app.navigationBars.buttons.firstMatch.tap(); pause(2)
        }
        tab("Tải lên"); pause(5); snap("05-tai-len")
        tab("Cài đặt"); pause(5)
        var tree = app.debugDescription
        for _ in 0..<6 where !(tree.contains("Dung lượng máy chủ") && tree.contains("Xoá tài khoản")) {
            app.swipeUp(); pause(1); tree = app.debugDescription
        }
        snap("06-cai-dat")
    }

    // d + e
    func test3_SettingsAndDeleteAccount() {
        launchClean()
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 15), "đang đăng nhập tài khoản thử")
        tab("Cài đặt"); pause(5)
        // The account section sits below the fold (Form rows outside the screen are not in the tree): scroll to it.
        var tree = app.debugDescription
        for _ in 0..<6 where !(tree.contains(Self.user) && tree.contains("Dung lượng máy chủ")) {
            app.swipeUp(); pause(1); tree = app.debugDescription
        }
        snap("06-cai-dat")
        XCTAssertTrue(tree.contains(Self.user), "đúng tài khoản thử (an toàn trước khi xoá)")
        XCTAssertTrue(tree.contains("/ 5 GB"), "d. hiển thị x / 5 GB")
        let del = app.buttons["settings.deleteAccount"]
        for _ in 0..<6 where !del.isHittable { app.swipeUp() }
        del.tap()
        let next = app.buttons["Tiếp tục xoá"].firstMatch
        XCTAssertTrue(next.waitForExistence(timeout: 5), "e. bước 1")
        snap("e-xac-nhan-1")
        next.tap()
        let field = app.alerts.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5), "e. bước 2")
        field.tap(); field.typeText(Self.user)
        snap("e-xac-nhan-2")
        app.alerts.buttons["Xoá vĩnh viễn"].tap()
        XCTAssertTrue(app.textFields.firstMatch.waitForExistence(timeout: 20), "e. xoá xong về màn đăng nhập")
        pause(1); snap("e-da-xoa")

        // đăng nhập lại phải thất bại
        enterCredentials()
        app.staticTexts["Camera Cloud"].tap(); pause(1)
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Đăng nhập'")).firstMatch.tap()
        pause(6); snap("e-dang-nhap-lai")
        XCTAssertFalse(app.tabBars.firstMatch.exists, "e. đăng nhập lại bằng tài khoản đã xoá phải thất bại")
    }
}
