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
    var body: some View {
        TabView {
            CameraView()
                .tabItem { Label("Quay", systemImage: "video.fill") }
            LibraryView()
                .tabItem { Label("Thư viện", systemImage: "film.stack") }
            SettingsView()
                .tabItem { Label("Cài đặt", systemImage: "gearshape") }
        }
    }
}
