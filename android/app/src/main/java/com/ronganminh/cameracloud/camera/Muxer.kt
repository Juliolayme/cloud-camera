package com.ronganminh.cameracloud.camera

import com.ronganminh.cameracloud.media.AudioFormat
import com.ronganminh.cameracloud.media.SegmentFile
import com.ronganminh.cameracloud.media.SegmentWriter
import com.ronganminh.cameracloud.media.VideoFormat
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Single thread that owns the [SegmentWriter]. Waits for the codec configs (H.264 SPS/PPS, AAC ASC), then writes
 * the init segment and every sample. Samples that arrive before both configs are buffered (bounded).
 */
class Muxer(
    private val dir: File,
    private val width: Int,
    private val height: Int,
    private val fps: Int,
    private val withAudio: Boolean,
    private val rotation: Int,
    private val segmentUs: Long,
    private val onSegment: (SegmentFile) -> Unit,
    private val onFrame: (ptsUs: Long) -> Unit,
    private val onError: (Throwable) -> Unit,
) {
    private val exec = Executors.newSingleThreadExecutor { r -> Thread(r, "muxer") }
    private var videoCsd: List<ByteArray>? = null
    private var audioCfg: EncodedEvent.AudioConfig? = null
    private var writer: SegmentWriter? = null
    private val early = ArrayList<EncodedEvent>()
    @Volatile var failed = false
        private set

    /** Wants a keyframe soon (segment boundary reached): set by the recorder to the encoder. */
    var keyFrameWanted: (() -> Unit)? = null
    private var segmentStartUs = -1L
    private var keyRequestedAt = -1L

    fun post(e: EncodedEvent) {
        if (failed) return
        exec.execute {
            try {
                handle(e)
            } catch (t: Throwable) {
                failed = true
                writer?.abandon()
                onError(t)
            }
        }
    }

    private fun handle(e: EncodedEvent) {
        when (e) {
            is EncodedEvent.VideoConfig -> if (videoCsd == null) videoCsd = e.csd
            is EncodedEvent.AudioConfig -> if (audioCfg == null) audioCfg = e
            is EncodedEvent.Error -> throw e.error
            is EncodedEvent.Video, is EncodedEvent.Audio -> {
                val w = writer ?: tryStart()
                if (w == null) {
                    if (early.size < 600) early.add(e)
                    return
                }
                write(w, e)
            }
        }
        if (writer == null) tryStart()
    }

    private fun tryStart(): SegmentWriter? {
        val csd = videoCsd ?: return null
        val asc = audioCfg
        if (withAudio && asc == null) return null
        val video = VideoFormat.fromCodecConfig(width, height, fps, *csd.toTypedArray())
        val audio = asc?.let { AudioFormat(it.sampleRate, it.channels, it.asc) }
        val w = SegmentWriter(dir, video, audio, rotation, segmentUs, onSegment)
        writer = w
        w.start()
        early.sortedBy { if (it is EncodedEvent.Video) it.ptsUs else (it as EncodedEvent.Audio).ptsUs }.forEach { write(w, it) }
        early.clear()
        return w
    }

    private fun write(w: SegmentWriter, e: EncodedEvent) {
        when (e) {
            is EncodedEvent.Video -> {
                if (segmentStartUs < 0 && e.keyFrame) segmentStartUs = e.ptsUs
                if (e.keyFrame && segmentStartUs >= 0 && e.ptsUs - segmentStartUs >= segmentUs) { segmentStartUs = e.ptsUs; keyRequestedAt = -1 }
                // Ask the encoder for the boundary keyframe one frame early.
                if (segmentStartUs >= 0 && keyRequestedAt < 0 && e.ptsUs - segmentStartUs >= segmentUs - 1_000_000L / fps) {
                    keyRequestedAt = e.ptsUs; keyFrameWanted?.invoke()
                }
                w.writeVideo(e.ptsUs, e.data, e.keyFrame)
                onFrame(e.ptsUs)
            }
            is EncodedEvent.Audio -> w.writeAudio(e.ptsUs, e.data)
            else -> Unit
        }
    }

    /** Flushes and closes the last segment; returns the number of media segments (0 if nothing was written). */
    fun finish(): Int {
        val f = exec.submit<Int> { if (failed) writer?.let { it.finish() } ?: 0 else writer?.finish() ?: 0 }
        val n = runCatching { f.get(10, TimeUnit.SECONDS) }.getOrDefault(0)
        exec.shutdown()
        return n
    }
}
