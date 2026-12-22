package com.ronganminh.cameracloud.camera

import com.ronganminh.cameracloud.core.ignoreErrors
import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaRecorder
import android.os.SystemClock

/**
 * Microphone → AAC-LC 48 kHz mono 128 kb/s (same as iOS). Timestamps are on the same clock as the camera's
 * frames ([timebase]): the AudioRecord timestamp (CLOCK_MONOTONIC) of each chunk, shifted to BOOTTIME when the
 * camera uses BOOTTIME (SENSOR_INFO_TIMESTAMP_SOURCE_REALTIME), so audio and video line up in the file.
 */
class AudioEncoder(
    private val timebase: CameraTimebase,
    private val sink: (EncodedEvent) -> Unit,
) {
    private val codec = MediaCodec.createEncoderByType(MIME)
    private var record: AudioRecord? = null
    private var thread: Thread? = null
    @Volatile private var running = false

    @SuppressLint("MissingPermission") // checked by the caller (RECORD_AUDIO granted)
    fun start() {
        val minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val rec = AudioRecord(MediaRecorder.AudioSource.CAMCORDER, SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minBuf, 4 * CHUNK_BYTES))
        check(rec.state == AudioRecord.STATE_INITIALIZED) { "microphone unavailable" }
        record = rec
        val format = MediaFormat.createAudioFormat(MIME, SAMPLE_RATE, 1).apply {
            setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            setInteger(MediaFormat.KEY_BIT_RATE, 128_000)
            setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, CHUNK_BYTES)
        }
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        codec.start()
        rec.startRecording()
        running = true
        thread = Thread({ loop(rec) }, "audio-encoder").apply { start() }
    }

    private fun loop(rec: AudioRecord) {
        val pcm = ByteArray(CHUNK_BYTES)
        val info = MediaCodec.BufferInfo()
        val ts = AudioTimestamp()
        var framesRead = 0L
        var sentConfig = false
        try {
            while (running) {
                val n = rec.read(pcm, 0, pcm.size)
                if (n <= 0) continue
                val frames = n / 2L
                // Time of the first sample of this chunk.
                val ptsNs = if (rec.getTimestamp(ts, AudioTimestamp.TIMEBASE_MONOTONIC) == AudioRecord.SUCCESS) {
                    ts.nanoTime + (framesRead - ts.framePosition) * 1_000_000_000L / SAMPLE_RATE
                } else {
                    System.nanoTime() - frames * 1_000_000_000L / SAMPLE_RATE
                }
                framesRead += frames
                val inIndex = codec.dequeueInputBuffer(10_000)
                if (inIndex >= 0) {
                    codec.getInputBuffer(inIndex)!!.apply { clear(); put(pcm, 0, n) }
                    codec.queueInputBuffer(inIndex, 0, n, timebase.fromMonotonicNs(ptsNs) / 1000, 0)
                }
                while (true) {
                    val out = codec.dequeueOutputBuffer(info, 0)
                    if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        val f = codec.outputFormat
                        f.getByteBuffer("csd-0")?.let { b ->
                            val asc = ByteArray(b.remaining()).also { b.duplicate().get(it) }
                            sink(EncodedEvent.AudioConfig(asc, SAMPLE_RATE, 1)); sentConfig = true
                        }
                        continue
                    }
                    if (out < 0) break
                    val buf = codec.getOutputBuffer(out)
                    if (buf != null && info.size > 0) {
                        val bytes = VideoEncoder.copy(buf, info)
                        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
                            if (!sentConfig) { sink(EncodedEvent.AudioConfig(bytes, SAMPLE_RATE, 1)); sentConfig = true }
                        } else {
                            sink(EncodedEvent.Audio(info.presentationTimeUs, bytes))
                        }
                    }
                    codec.releaseOutputBuffer(out, false)
                }
            }
        } catch (e: Exception) {
            if (running) sink(EncodedEvent.Error("audio", e))
        }
    }

    fun stop() {
        running = false
        thread?.join(1000)
        ignoreErrors { record?.stop() }
        ignoreErrors { record?.release() }
        ignoreErrors { codec.stop() }
        ignoreErrors { codec.release() }
    }

    companion object {
        const val MIME = MediaFormat.MIMETYPE_AUDIO_AAC
        const val SAMPLE_RATE = 48_000
        /** 1024 samples (one AAC frame) of 16-bit mono. */
        const val CHUNK_BYTES = 2048
    }
}

/** Clock the camera stamps frames with (Camera2 SENSOR_INFO_TIMESTAMP_SOURCE). */
class CameraTimebase(private val bootTime: Boolean) {
    fun fromMonotonicNs(ns: Long): Long =
        if (bootTime) ns + (SystemClock.elapsedRealtimeNanos() - System.nanoTime()) else ns
}
