import SwiftUI
import AVFoundation

/// Full-screen AVCaptureVideoPreviewLayer bound to the shared capture session.
struct CameraPreview: UIViewRepresentable {
    let session: AVCaptureSession

    final class PreviewView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    func makeUIView(context: Context) -> PreviewView {
        let v = PreviewView()
        // Attach the session on the next run-loop turn: doing it inside makeUIView re-enters SwiftUI's
        // accessibility update (seen as an AttributeGraph abort when accessibility/UI testing is active).
        DispatchQueue.main.async { [session] in v.previewLayer.session = session }
        v.previewLayer.videoGravity = .resizeAspectFill
        v.backgroundColor = .black
        return v
    }

    func updateUIView(_ uiView: PreviewView, context: Context) {
        if let c = uiView.previewLayer.connection, c.isVideoOrientationSupported {
            c.videoOrientation = .portrait
        }
    }
}
