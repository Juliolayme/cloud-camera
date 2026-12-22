package com.ronganminh.cameracloud

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.os.Bundle
import com.ronganminh.cameracloud.camera.EncodedEvent
import com.ronganminh.cameracloud.camera.VideoEncoder
import kotlin.math.PI
import kotlin.math.sin

/**
 * Test-only: drives this phone's (emulator's) own H.264 and AAC MediaCodec encoders with synthetic frames and
 * a sine tone at exact timestamps (not real time), and hands the output to the app's Muxer exactly as the
 * camera pipeline does. The bytes on the wire are therefore produced by Android's encoders and our muxer.
 */
object SyntheticEncoder {
    fun video(width: Int, height: Int, fps: Int, seconds: Int, keyEverySec: Int, sink: (EncodedEvent) -> Unit, keyRequest: (MediaCodec) -> Unit = {}) {
        val codec = MediaCodec.createEncoderByType(VideoEncoder.MIME)
        val format = MediaFormat.createVideoFormat(VideoEncoder.MIME, width, height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
            setInteger(MediaFormat.KEY_BIT_RATE, 8_000_000)
            setInteger(MediaFormat.KEY_FRAME_RATE, fps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, keyEverySec)
            setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0)
        }
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        codec.start()
        val total = fps * seconds
        val info = MediaCodec.BufferInfo()
        var queued = 0
        var done = false
        while (!done) {
            if (queued <= total) {
                val i = codec.dequeueInputBuffer(10_000)
                if (i >= 0) {
                    if (queued == total) {
                        codec.queueInputBuffer(i, 0, 0, queued * 1_000_000L / fps, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                    } else {
                        val img = codec.getInputImage(i)!!
                        val y = img.planes[0]
                        // Moving bars so every frame differs (the encoder cannot skip them).
                        val shift = queued * 8
                        for (row in 0 until height) {
                            for (col in 0 until width step 4) {
                                val v = (((col + shift) / 64) % 2) * 180 + 40
                                val off = row * y.rowStride + col * y.pixelStride
                                for (k in 0 until 4) y.buffer.put(off + k * y.pixelStride, v.toByte())
                            }
                        }
                        for (p in 1..2) {
                            val pl = img.planes[p]
                            for (row in 0 until height / 2) for (col in 0 until width / 2) pl.buffer.put(row * pl.rowStride + col * pl.pixelStride, 128.toByte())
                        }
                        codec.queueInputBuffer(i, 0, width * height * 3 / 2, queued * 1_000_000L / fps, 0)
                    }
                    queued++
                }
            }
            while (true) {
                val o = codec.dequeueOutputBuffer(info, if (queued > total) 10_000 else 0)
                if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    val f = codec.outputFormat
                    val csd = listOfNotNull(f.getByteBuffer("csd-0"), f.getByteBuffer("csd-1")).map { b -> ByteArray(b.remaining()).also { b.duplicate().get(it) } }
                    if (csd.isNotEmpty()) sink(EncodedEvent.VideoConfig(csd))
                    continue
                }
                if (o < 0) break
                val buf = codec.getOutputBuffer(o)!!
                if (info.size > 0) {
                    val bytes = VideoEncoder.copy(buf, info)
                    if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) sink(EncodedEvent.VideoConfig(listOf(bytes)))
                    else sink(EncodedEvent.Video(info.presentationTimeUs, bytes, info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0))
                }
                codec.releaseOutputBuffer(o, false)
                if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) { done = true; break }
            }
        }
        codec.stop(); codec.release()
    }

    fun requestKey(codec: MediaCodec) = codec.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) })

    fun audio(seconds: Int, sink: (EncodedEvent) -> Unit) {
        val rate = 48_000
        val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
        codec.configure(MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, rate, 1).apply {
            setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            setInteger(MediaFormat.KEY_BIT_RATE, 128_000)
            setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 2048)
        }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        codec.start()
        val totalSamples = rate * seconds
        var sample = 0
        val info = MediaCodec.BufferInfo()
        var done = false
        var eosQueued = false
        while (!done) {
            if (!eosQueued) {
                val i = codec.dequeueInputBuffer(10_000)
                if (i >= 0) {
                    if (sample >= totalSamples) {
                        codec.queueInputBuffer(i, 0, 0, sample * 1_000_000L / rate, MediaCodec.BUFFER_FLAG_END_OF_STREAM); eosQueued = true
                    } else {
                        val b = codec.getInputBuffer(i)!!
                        b.clear()
                        val n = minOf(1024, totalSamples - sample)
                        for (k in 0 until n) {
                            val v = (sin(2 * PI * 440 * (sample + k) / rate) * 8000).toInt()
                            b.put((v and 0xff).toByte()); b.put((v shr 8).toByte())
                        }
                        codec.queueInputBuffer(i, 0, n * 2, sample * 1_000_000L / rate, 0)
                        sample += n
                    }
                }
            }
            while (true) {
                val o = codec.dequeueOutputBuffer(info, if (eosQueued) 10_000 else 0)
                if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    codec.outputFormat.getByteBuffer("csd-0")?.let { b -> sink(EncodedEvent.AudioConfig(ByteArray(b.remaining()).also { b.duplicate().get(it) }, rate, 1)) }
                    continue
                }
                if (o < 0) break
                val buf = codec.getOutputBuffer(o)!!
                if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) sink(EncodedEvent.Audio(info.presentationTimeUs, VideoEncoder.copy(buf, info)))
                else if (info.size > 0) sink(EncodedEvent.AudioConfig(VideoEncoder.copy(buf, info), rate, 1))
                codec.releaseOutputBuffer(o, false)
                if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) { done = true; break }
            }
        }
        codec.stop(); codec.release()
    }
}
