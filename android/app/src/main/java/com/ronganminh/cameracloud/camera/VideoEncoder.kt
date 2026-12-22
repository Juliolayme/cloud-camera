package com.ronganminh.cameracloud.camera

import com.ronganminh.cameracloud.core.ignoreErrors
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Surface
import java.nio.ByteBuffer

/** Encoded output delivered to the muxer. `data` is a copy (the codec buffer is released right away). */
sealed interface EncodedEvent {
    data class VideoConfig(val csd: List<ByteArray>) : EncodedEvent
    data class Video(val ptsUs: Long, val data: ByteArray, val keyFrame: Boolean) : EncodedEvent
    data class AudioConfig(val asc: ByteArray, val sampleRate: Int, val channels: Int) : EncodedEvent
    data class Audio(val ptsUs: Long, val data: ByteArray) : EncodedEvent
    data class Error(val source: String, val error: Throwable) : EncodedEvent
}

/**
 * H.264 encoder fed by the camera through an input Surface (no copies through the app).
 * Settings like the iOS writer: fixed frame rate, keyframe every `keyFrameIntervalSec` (the segment length;
 * [requestKeyFrame] forces one at a boundary), no B-frames, realtime priority.
 */
class VideoEncoder(
    private val width: Int,
    private val height: Int,
    private val fps: Int,
    private val bitrate: Int,
    private val keyFrameIntervalSec: Int,
    private val sink: (EncodedEvent) -> Unit,
) {
    private val thread = HandlerThread("video-encoder").apply { start() }
    private val handler = Handler(thread.looper)
    private val codec: MediaCodec = MediaCodec.createEncoderByType(MIME)
    lateinit var inputSurface: Surface
        private set
    @Volatile private var stopped = false

    val codecName: String get() = codec.name

    fun prepare() {
        val format = MediaFormat.createVideoFormat(MIME, width, height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
            setInteger(MediaFormat.KEY_FRAME_RATE, fps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, keyFrameIntervalSec)
            setInteger(MediaFormat.KEY_PRIORITY, 0) // realtime
            setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0)
            if (supportsHighProfile()) {
                setInteger(MediaFormat.KEY_PROFILE, MediaCodecInfo.CodecProfileLevel.AVCProfileHigh)
                setInteger(MediaFormat.KEY_LEVEL, if (fps > 30) MediaCodecInfo.CodecProfileLevel.AVCLevel42 else MediaCodecInfo.CodecProfileLevel.AVCLevel4)
            }
        }
        codec.setCallback(object : MediaCodec.Callback() {
            override fun onInputBufferAvailable(codec: MediaCodec, index: Int) = Unit // Surface input

            override fun onOutputBufferAvailable(codec: MediaCodec, index: Int, info: MediaCodec.BufferInfo) {
                if (stopped) return
                try {
                    val buf = codec.getOutputBuffer(index)
                    if (buf != null && info.size > 0) {
                        val bytes = copy(buf, info)
                        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
                            sink(EncodedEvent.VideoConfig(listOf(bytes)))
                        } else {
                            sink(EncodedEvent.Video(info.presentationTimeUs, bytes, info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0))
                        }
                    }
                    codec.releaseOutputBuffer(index, false)
                } catch (e: IllegalStateException) {
                    if (!stopped) sink(EncodedEvent.Error("video", e))
                }
            }

            override fun onOutputFormatChanged(codec: MediaCodec, format: MediaFormat) {
                val csd = listOfNotNull(format.getByteBuffer("csd-0"), format.getByteBuffer("csd-1")).map { b ->
                    ByteArray(b.remaining()).also { b.duplicate().get(it) }
                }
                if (csd.isNotEmpty()) sink(EncodedEvent.VideoConfig(csd))
            }

            override fun onError(codec: MediaCodec, e: MediaCodec.CodecException) {
                if (!stopped) sink(EncodedEvent.Error("video", e))
            }
        }, handler)
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        inputSurface = codec.createInputSurface()
    }

    fun start() = codec.start()

    /** Ask for an IDR as soon as possible (segment boundary). */
    fun requestKeyFrame() {
        if (stopped) return
        ignoreErrors { codec.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) }) }
    }

    /** Stops after the camera stopped drawing: frames already queued are drained first. */
    fun stop() {
        ignoreErrors { codec.signalEndOfInputStream() }
        // Give the codec a moment to emit the last frames before tearing down.
        Thread.sleep(150)
        stopped = true
        ignoreErrors { codec.stop() }
        ignoreErrors { codec.release() }
        ignoreErrors { inputSurface.release() }
        thread.quitSafely()
    }

    private fun supportsHighProfile(): Boolean = runCatching {
        MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filter { it.isEncoder && it.supportedTypes.any { t -> t.equals(MIME, true) } }
            .any { info -> info.getCapabilitiesForType(MIME).profileLevels.any { it.profile == MediaCodecInfo.CodecProfileLevel.AVCProfileHigh } }
    }.getOrDefault(false)

    companion object {
        const val MIME = MediaFormat.MIMETYPE_VIDEO_AVC
        private const val TAG = "VideoEncoder"

        fun copy(buf: ByteBuffer, info: MediaCodec.BufferInfo): ByteArray {
            val out = ByteArray(info.size)
            val dup = buf.duplicate()
            dup.position(info.offset)
            dup.limit(info.offset + info.size)
            dup.get(out)
            return out
        }

        /** Whether some H.264 encoder on this phone can do width×height at `fps`. */
        fun supports(width: Int, height: Int, fps: Int): Boolean = runCatching {
            MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
                .filter { it.isEncoder && it.supportedTypes.any { t -> t.equals(MIME, true) } }
                .any { info ->
                    val v = info.getCapabilitiesForType(MIME).videoCapabilities
                    v != null && v.areSizeAndRateSupported(width, height, fps.toDouble())
                }
        }.getOrElse { Log.w(TAG, "codec query failed", it); false }
    }
}
