package com.ronganminh.cameracloud.recording

import com.ronganminh.cameracloud.core.ignoreErrors
import android.os.Build
import android.util.Log
import android.view.Surface
import com.ronganminh.cameracloud.BuildConfig
import com.ronganminh.cameracloud.api.ApiClient
import com.ronganminh.cameracloud.api.ClientInfoDto
import com.ronganminh.cameracloud.api.CreateRecordingRequest
import com.ronganminh.cameracloud.api.LiveStatsDto
import com.ronganminh.cameracloud.camera.AudioEncoder
import com.ronganminh.cameracloud.camera.CameraController
import com.ronganminh.cameracloud.camera.CameraInfo
import com.ronganminh.cameracloud.camera.CameraTimebase
import com.ronganminh.cameracloud.camera.Muxer
import com.ronganminh.cameracloud.camera.VideoEncoder
import com.ronganminh.cameracloud.media.CapturePolicy
import com.ronganminh.cameracloud.media.FpsChoice
import com.ronganminh.cameracloud.media.FpsMeter
import com.ronganminh.cameracloud.media.Rotation
import com.ronganminh.cameracloud.media.SegmentFile
import com.ronganminh.cameracloud.store.LocalStore
import com.ronganminh.cameracloud.upload.Uploader
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File
import java.util.UUID

enum class Phase { IDLE, STARTING, RECORDING, STOPPING }

data class RecorderState(
    val phase: Phase = Phase.IDLE,
    val startedAtMs: Long = 0,
    val elapsedMs: Long = 0,
    val measuredFps: Double = 0.0,
    val choice: FpsChoice? = null,
    val width: Int = 0,
    val height: Int = 0,
    val rotation: Int = 0,
    val segments: Int = 0,
    val battery: Double? = null,
    val thermal: String? = null,
    val freeDiskBytes: Long? = null,
    /** Last error/notice to show on the camera screen (already localized by the caller when possible). */
    val message: String? = null,
)

/**
 * One recording at a time, foreground only (the screen stops it when the app leaves the foreground):
 * server recording → encoders + muxer → camera session with the encoder Surface → segments into LocalStore and
 * the Uploader while recording → heartbeat every 5 s → stop: back to preview, flush, finish (via Uploader).
 */
class RecordingController(
    private val filesDir: File,
    private val store: LocalStore,
    private val uploader: Uploader,
    private val stats: DeviceStats,
    private val api: () -> ApiClient,
    private val userId: () -> String?,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(RecorderState())
    val state: StateFlow<RecorderState> = _state.asStateFlow()
    private val lock = Mutex()

    private var video: VideoEncoder? = null
    private var audio: AudioEncoder? = null
    private var muxer: Muxer? = null
    private var localId: String? = null
    private var serverId: String? = null
    private var heartbeat: Job? = null
    private var camera: CameraController? = null
    private var preview: Surface? = null
    private val fps = FpsMeter()
    private var firstPtsUs = -1L
    private var lastPtsUs = 0L

    val isRecording get() = _state.value.phase == Phase.RECORDING || _state.value.phase == Phase.STARTING

    /** Free space below which recording does not start / stops (segments must fit until uploaded). */
    private val minFreeBytes = 500L * 1000 * 1000

    suspend fun start(camera: CameraController, info: CameraInfo, preview: Surface, deviceDegrees: Int, withAudio: Boolean, wantedFps: Int) = lock.withLock {
        if (_state.value.phase != Phase.IDLE) return@withLock
        val uid = userId() ?: return@withLock
        if (stats.freeDiskBytes() < minFreeBytes) {
            _state.update { it.copy(message = MSG_DISK_FULL) }
            return@withLock
        }
        _state.update { RecorderState(phase = Phase.STARTING) }
        this.camera = camera
        this.preview = preview
        val w = info.recordSize.width
        val h = info.recordSize.height
        val choice = CapturePolicy.chooseFps(wantedFps, info.aeRanges, info.minFrameDurationNs, VideoEncoder.supports(w, h, 60))
        val bitrate = CapturePolicy.videoBitrate(w, h, choice.fps)
        val rotation = Rotation.recordingDegrees(info.sensorOrientation, deviceDegrees, info.facing == com.ronganminh.cameracloud.camera.Facing.FRONT)
        try {
            uploader.clearQuotaMessage()
            val created = api().createRecording(
                CreateRecordingRequest(
                    width = w, height = h, targetFps = choice.fps.toDouble(), videoBitrate = bitrate, audio = withAudio,
                    clientInfo = ClientInfoDto(
                        model = "${Build.MANUFACTURER} ${Build.MODEL}".take(80),
                        osVersion = "Android ${Build.VERSION.RELEASE}".take(40),
                        appVersion = "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
                        qualityMode = "${h}p${choice.fps}",
                        formatDescription = "Camera2 ${info.facing.name.lowercase()} ${w}x$h AE ${choice.aeRange.first}-${choice.aeRange.last} rot $rotation${if (choice.reason != FpsChoice.Reason.OK) " (${choice.reason})" else ""}".take(200),
                        codec = "h264",
                    ),
                ),
            )
            val segSec = created.segmentIntervalSec ?: created.recording.segmentIntervalSec ?: 20
            val id = UUID.randomUUID().toString()
            val dir = File(filesDir, "recordings/$id").apply { mkdirs() }
            store.insertRecording(
                LocalStore.Recording(
                    localId = id, kind = "recording", serverId = created.recording.id, userId = uid, status = "recording", dir = dir,
                    createdAt = System.currentTimeMillis(), width = w, height = h, fps = choice.fps, rotation = rotation,
                    camera = info.facing.name.lowercase(), segmentCount = null, durationMs = null, partial = false, finishSent = false,
                    displayName = null, mimeType = "video/mp4", size = null, sourceUri = null, error = null,
                ),
            )
            localId = id
            serverId = created.recording.id
            firstPtsUs = -1L
            val m = Muxer(dir, w, h, choice.fps, withAudio, rotation, segSec * 1_000_000L,
                onSegment = { seg -> onSegment(id, seg) },
                onFrame = { pts -> if (firstPtsUs < 0) firstPtsUs = pts; lastPtsUs = pts; fps.tick(System.nanoTime()) },
                onError = { e -> Log.w(TAG, "muxer failed", e); scope.launch { stop(MSG_ENCODER) } },
            )
            val v = VideoEncoder(w, h, choice.fps, bitrate, segSec) { m.post(it) }
            v.prepare()
            m.keyFrameWanted = { v.requestKeyFrame() }
            v.start()
            muxer = m; video = v
            if (withAudio) {
                audio = AudioEncoder(CameraTimebase(info.bootTimeTimestamps)) { m.post(it) }.also { it.start() }
            }
            camera.stream(listOf(preview, v.inputSurface), choice.aeRange, recording = true)
            val now = System.currentTimeMillis()
            _state.update { it.copy(phase = Phase.RECORDING, startedAtMs = now, choice = choice, width = w, height = h, rotation = rotation, message = null) }
            heartbeat = scope.launch { heartbeatLoop() }
        } catch (e: Exception) {
            Log.w(TAG, "start failed: ${e.javaClass.simpleName}")
            teardown()
            localId?.let { lid -> store.recording(lid)?.let { if (store.segments(lid).isEmpty()) store.deleteRecording(lid) } }
            serverId?.let { sid -> scope.launch { ignoreErrors { api().abort(sid) } } }
            localId = null; serverId = null
            ignoreErrors { camera.stream(listOf(preview), choiceRange(info, wantedFps), recording = false) }
            _state.update { RecorderState(message = e.message ?: e.javaClass.simpleName).copy(phase = Phase.IDLE) }
            throw e
        }
    }

    private fun choiceRange(info: CameraInfo, wantedFps: Int) =
        CapturePolicy.chooseFps(wantedFps, info.aeRanges, info.minFrameDurationNs, true).aeRange

    private fun onSegment(localId: String, seg: SegmentFile) {
        store.insertSegment(
            LocalStore.Segment(localId, seg.seq, seg.file.absolutePath, seg.size, seg.sha256,
                seg.durationMs, seg.ptsStartMs, seg.ptsEndMs, null, "pending", 0, 0),
        )
        if (!seg.isInit) _state.update { it.copy(segments = seg.seq) }
        uploader.kick()
    }

    private suspend fun heartbeatLoop() {
        var tick = 0
        while (scope.isActive && _state.value.phase == Phase.RECORDING) {
            val now = System.currentTimeMillis()
            val free = stats.freeDiskBytes()
            _state.update {
                it.copy(
                    elapsedMs = now - it.startedAtMs, measuredFps = fps.fps(System.nanoTime()),
                    battery = stats.battery(), thermal = stats.thermal(), freeDiskBytes = free,
                )
            }
            if (free < minFreeBytes / 2) {
                stop(MSG_DISK_FULL)
                return
            }
            if (tick % 5 == 0) sendHeartbeat(free)
            tick++
            delay(1000)
        }
    }

    private suspend fun sendHeartbeat(free: Long) {
        val sid = serverId ?: return
        val up = uploader.state.value
        val s = _state.value
        ignoreErrors {
            api().heartbeat(sid, LiveStatsDto(
                elapsedMs = s.elapsedMs, measuredFps = s.measuredFps.takeIf { it > 0 }, droppedFrames = null,
                pendingBytes = up.pendingBytes, pendingSegments = up.pendingSegments, uploadedBytes = up.uploadedBytes,
                uploadMbps = up.mbps, batteryLevel = s.battery, lowPowerMode = stats.lowPower(), thermalState = s.thermal,
                freeDiskBytes = free, network = stats.network(), lastSegmentSeq = s.segments.takeIf { it > 0 },
            ))
        }
    }

    /** Stops recording; keeps the preview running. `reason` is shown on the camera screen (null = user stop). */
    suspend fun stop(reason: String? = null, keepPreview: Boolean = true) = lock.withLock {
        if (_state.value.phase != Phase.RECORDING) return@withLock
        _state.update { it.copy(phase = Phase.STOPPING) }
        heartbeat?.cancel()
        val cam = camera
        val pv = preview
        if (keepPreview && cam != null && pv != null && pv.isValid) {
            ignoreErrors { cam.stream(listOf(pv), _state.value.choice?.aeRange ?: 30..30, recording = false) }
        }
        camera = null; preview = null
        val count = teardown()
        val lid = localId
        if (lid != null) {
            val durationMs = if (firstPtsUs >= 0) (lastPtsUs - firstPtsUs) / 1000 else 0
            store.markStopped(lid, count, durationMs, partial = false)
        }
        localId = null; serverId = null
        uploader.kick()
        _state.update { RecorderState(message = reason) }
    }

    /** Stops encoders and the muxer; returns the number of media segments written. */
    private fun teardown(): Int {
        ignoreErrors { audio?.stop() }
        ignoreErrors { video?.stop() }
        val n = muxer?.finish() ?: 0
        audio = null; video = null; muxer = null
        return n
    }

    fun clearMessage() = _state.update { it.copy(message = null) }

    companion object {
        private const val TAG = "Recorder"
        const val MSG_DISK_FULL = "DISK_FULL"
        const val MSG_ENCODER = "ENCODER_FAILED"
        const val MSG_QUOTA = "QUOTA_EXCEEDED"
    }
}
