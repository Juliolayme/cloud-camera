package com.ronganminh.cameracloud.camera

import com.ronganminh.cameracloud.core.ignoreErrors
import android.annotation.SuppressLint
import android.content.Context
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.media.MediaCodec
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.util.Range
import android.util.Size
import android.view.Surface
import android.view.SurfaceHolder
import kotlinx.coroutines.suspendCancellableCoroutine
import java.util.concurrent.Executor
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

enum class Facing { BACK, FRONT }

/** What the recorder needs to know about one camera. */
data class CameraInfo(
    val id: String,
    val facing: Facing,
    val sensorOrientation: Int,
    val bootTimeTimestamps: Boolean,
    val aeRanges: List<IntRange>,
    /** Size sent to the encoder (sensor orientation, 16:9), normally 1920×1080. */
    val recordSize: Size,
    /** Minimum frame duration (ns) at recordSize for an encoder output. */
    val minFrameDurationNs: Long,
    val previewSize: Size,
)

/**
 * Camera2 with two outputs: the on-screen preview (SurfaceView) and, while recording, the H.264 encoder's input
 * Surface. Camera2 rotates and mirrors only the SurfaceView output for display; the encoder receives the sensor's
 * native, unmirrored frames, whose rotation is written as metadata (see media.Rotation).
 */
class CameraController(context: Context) {
    private val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    private val thread = HandlerThread("camera").apply { start() }
    private val handler = Handler(thread.looper)
    private val executor = Executor { handler.post(it) }
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    var info: CameraInfo? = null
        private set

    fun available(): Map<Facing, String> {
        val out = LinkedHashMap<Facing, String>()
        for (id in manager.cameraIdList) {
            val c = manager.getCameraCharacteristics(id)
            val facing = when (c.get(CameraCharacteristics.LENS_FACING)) {
                CameraCharacteristics.LENS_FACING_BACK -> Facing.BACK
                CameraCharacteristics.LENS_FACING_FRONT -> Facing.FRONT
                else -> null
            } ?: continue
            out.putIfAbsent(facing, id)
        }
        return out
    }

    fun describe(id: String, facing: Facing): CameraInfo {
        val c = manager.getCameraCharacteristics(id)
        val map = c.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)!!
        val encoderSizes = map.getOutputSizes(MediaCodec::class.java)?.toList().orEmpty()
        val record = pick16x9(encoderSizes, 1920) ?: pick16x9(encoderSizes, 1280) ?: Size(1280, 720)
        val previewSizes = map.getOutputSizes(SurfaceHolder::class.java)?.toList().orEmpty()
        val preview = pick16x9(previewSizes, 1280) ?: pick16x9(previewSizes, 1920) ?: record
        return CameraInfo(
            id = id,
            facing = facing,
            sensorOrientation = c.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90,
            bootTimeTimestamps = c.get(CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE) == CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE_REALTIME,
            aeRanges = c.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES).orEmpty().map { it.lower..it.upper },
            recordSize = record,
            minFrameDurationNs = runCatching { map.getOutputMinFrameDuration(MediaCodec::class.java, record) }.getOrDefault(33_333_333L),
            previewSize = preview,
        )
    }

    @SuppressLint("MissingPermission") // CAMERA is checked by the screen before opening
    suspend fun open(facing: Facing): CameraInfo {
        close()
        val id = available()[facing] ?: available().values.first()
        val i = describe(id, facing)
        device = suspendCancellableCoroutine { cont ->
            manager.openCamera(id, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) { if (cont.isActive) cont.resume(camera) else camera.close() }
                override fun onDisconnected(camera: CameraDevice) {
                    camera.close()
                    if (cont.isActive) cont.resumeWithException(IllegalStateException("camera disconnected"))
                }
                override fun onError(camera: CameraDevice, error: Int) {
                    camera.close()
                    if (cont.isActive) cont.resumeWithException(IllegalStateException("camera error $error"))
                }
            }, handler)
        }
        info = i
        return i
    }

    /** (Re)creates the capture session with these outputs and starts repeating at a fixed frame-rate range. */
    suspend fun stream(outputs: List<Surface>, fps: IntRange, recording: Boolean) {
        val dev = device ?: error("camera not open")
        session?.let { ignoreErrors { it.stopRepeating() }; it.close() }
        session = null
        val s = suspendCancellableCoroutine { cont ->
            val cb = object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) { if (cont.isActive) cont.resume(s) }
                override fun onConfigureFailed(s: CameraCaptureSession) {
                    if (cont.isActive) cont.resumeWithException(IllegalStateException("camera session configuration failed"))
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                dev.createCaptureSession(SessionConfiguration(SessionConfiguration.SESSION_REGULAR, outputs.map { OutputConfiguration(it) }, executor, cb))
            } else {
                @Suppress("DEPRECATION")
                dev.createCaptureSession(outputs, cb, handler)
            }
        }
        session = s
        val req = dev.createCaptureRequest(if (recording) CameraDevice.TEMPLATE_RECORD else CameraDevice.TEMPLATE_PREVIEW).apply {
            outputs.forEach { addTarget(it) }
            set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, Range(fps.first, fps.last))
            set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
            set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
            set(CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE, CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE_OFF)
        }.build()
        s.setRepeatingRequest(req, null, handler)
    }

    fun close() {
        session?.let { ignoreErrors { it.stopRepeating() }; ignoreErrors { it.close() } }
        session = null
        device?.let { ignoreErrors { it.close() } }
        device = null
    }

    fun release() {
        close()
        thread.quitSafely()
    }

    private fun pick16x9(sizes: List<Size>, width: Int): Size? =
        sizes.firstOrNull { it.width == width && it.width * 9 == it.height * 16 }
}

/**
 * Rotation (clockwise degrees) written into the video for this camera when recording starts with the phone
 * turned `deviceDegrees` clockwise from portrait. Frames stay in sensor orientation and are not mirrored.
 */
fun CameraInfo.recordingRotation(deviceDegrees: Int): Int =
    com.ronganminh.cameracloud.media.Rotation.recordingDegrees(sensorOrientation, deviceDegrees, facing == Facing.FRONT)
