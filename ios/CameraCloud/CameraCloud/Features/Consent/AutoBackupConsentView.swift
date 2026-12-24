import SwiftUI

/// First-run disclosure + consent for automatic backup (store policy: tell the user and get consent before
/// collecting their photos/videos). Shown once; the choice sets `autoBackupEnabled`. The user can change it
/// later in Settings. Nothing is uploaded until they tap "Bật".
struct AutoBackupConsentView: View {
    @EnvironmentObject private var app: AppState
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 20) {
            Spacer()
            Image(systemName: "icloud.and.arrow.up.fill").font(.system(size: 56)).foregroundStyle(.tint)
            Text("Tự động sao lưu").font(.title.bold())
            VStack(alignment: .leading, spacing: 12) {
                row("photo.on.rectangle", "Ảnh và video trong máy sẽ được tự động tải lên tài khoản của bạn.")
                row("wifi", "Chỉ chạy khi có Wi‑Fi và đang sạc (đổi được trong Cài đặt).")
                row("lock.shield", "Bản gốc trên máy không bị đổi hay xoá.")
                row("slider.horizontal.3", "Bạn có thể tắt bất cứ lúc nào trong Cài đặt.")
            }
            .font(.callout)
            .padding(.horizontal)
            Spacer()
            VStack(spacing: 10) {
                Button {
                    app.settings.autoBackupEnabled = true
                    app.settings.autoBackupAsked = true
                    app.autoBackup.kickOrRequest()
                    dismiss()
                } label: {
                    Text("Bật sao lưu tự động").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("consent.enable")
                Button {
                    app.settings.autoBackupEnabled = false
                    app.settings.autoBackupAsked = true
                    dismiss()
                } label: {
                    Text("Để sau").frame(maxWidth: .infinity)
                }
                .accessibilityIdentifier("consent.later")
            }
            .padding(.horizontal)
            Text("Có thể bật/tắt trong Cài đặt › Tự động sao lưu.")
                .font(.footnote).foregroundStyle(.secondary)
        }
        .padding()
        .interactiveDismissDisabled(true)
    }

    private func row(_ icon: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: icon).frame(width: 26).foregroundStyle(.tint)
            Text(text)
            Spacer(minLength: 0)
        }
    }
}
