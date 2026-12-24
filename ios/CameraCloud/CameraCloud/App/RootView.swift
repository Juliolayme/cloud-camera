import SwiftUI

struct RootView: View {
    @EnvironmentObject private var app: AppState

    var body: some View {
        Group {
            if !app.bootstrapped {
                ProgressView("Đang khởi động…")
            } else if app.session == nil {
                LoginView()
            } else {
                MainTabs()
            }
        }
    }
}

struct MainTabs: View {
    @EnvironmentObject private var app: AppState
    var body: some View {
        TabView {
            CameraView()
                .tabItem { Label("Quay", systemImage: "video.fill") }
            LibraryView()
                .tabItem { Label("Thư viện", systemImage: "film.stack") }
            UploadView()
                .tabItem { Label("Tải lên", systemImage: "icloud.and.arrow.up") }
            SettingsView()
                .tabItem { Label("Cài đặt", systemImage: "gearshape") }
        }
        .sheet(isPresented: Binding(get: { !app.settings.autoBackupAsked }, set: { _ in })) {
            AutoBackupConsentView()
        }
    }
}
