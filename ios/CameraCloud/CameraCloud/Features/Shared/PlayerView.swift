import SwiftUI
import AVKit

/// Which interface orientations the app allows right now. The app is portrait-only, except while a video
/// plays full screen, so a landscape video can fill the screen when the phone is turned.
enum OrientationLock {
    static var allowLandscape = false
    static var mask: UIInterfaceOrientationMask { allowLandscape ? .allButUpsideDown : .portrait }

    @MainActor static func apply() {
        guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene else { return }
        scene.windows.first?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
        if !allowLandscape { scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait)) { _ in } }
    }
}

/// System player (AVPlayerViewController): play/pause, scrubbing, AirPlay and the full-screen button.
struct PlayerView: UIViewControllerRepresentable {
    let player: AVPlayer

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let vc = AVPlayerViewController()
        vc.player = player
        vc.videoGravity = .resizeAspect
        vc.entersFullScreenWhenPlaybackBegins = false
        vc.exitsFullScreenWhenPlaybackEnds = false
        vc.delegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ vc: AVPlayerViewController, context: Context) {
        if vc.player !== player { vc.player = player }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, AVPlayerViewControllerDelegate {
        func playerViewController(_ playerViewController: AVPlayerViewController,
                                  willBeginFullScreenPresentationWithAnimationCoordinator coordinator: UIViewControllerTransitionCoordinator) {
            OrientationLock.allowLandscape = true
            Task { @MainActor in OrientationLock.apply() }
        }

        func playerViewController(_ playerViewController: AVPlayerViewController,
                                  willEndFullScreenPresentationWithAnimationCoordinator coordinator: UIViewControllerTransitionCoordinator) {
            coordinator.animate(alongsideTransition: nil) { ctx in
                // Swiping down can cancel the dismissal; only go back to portrait when it really ended.
                guard !ctx.isCancelled else { return }
                OrientationLock.allowLandscape = false
                Task { @MainActor in OrientationLock.apply() }
            }
        }
    }
}
