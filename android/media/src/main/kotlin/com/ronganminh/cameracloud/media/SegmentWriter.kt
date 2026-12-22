package com.ronganminh.cameracloud.media

import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import kotlin.math.roundToLong

/** A finished segment file, ready to upload. seq 0 = init, 1… = media. Times are relative to the first frame. */
data class SegmentFile(
    val seq: Int,
    val file: File,
    val size: Long,
    val sha256: String,
    val durationMs: Long,
    val ptsStartMs: Long,
    val ptsEndMs: Long,
    val videoFrames: Int,
) {
    val isInit: Boolean get() = seq == 0
}

/**
 * Turns encoded H.264 + AAC samples into an init segment and media segments of ~`segmentDurationUs` each.
 *
 * - The session starts at the first video keyframe; earlier video and audio are dropped (like the iOS writer,
 *   whose session starts at the first video sample).
 * - A media segment is closed when a keyframe arrives at least `segmentDurationUs` after the segment's first
 *   frame, so every segment starts with a keyframe (the encoder is asked for one at each boundary).
 * - Durations come from the next sample's timestamp (one-sample lookahead per track), so each track's decode
 *   timeline is continuous across segments and A/V stay in sync even if frames are dropped.
 * - Sample bytes go to a temporary file while the segment is open (no multi-MB buffers in RAM); on close the
 *   segment is written to `<name>.tmp`, fsynced and renamed, then reported to [onSegment].
 *
 * Not thread-safe: call from one thread (the muxer thread).
 */
class SegmentWriter(
    private val dir: File,
    private val video: VideoFormat,
    private val audio: AudioFormat?,
    private val rotationDegrees: Int,
    private val segmentDurationUs: Long,
    private val onSegment: (SegmentFile) -> Unit,
) {
    private class Pending(val ticks: Long, val ptsUs: Long, val data: ByteArray, val sync: Boolean)

    private var startPtsUs = -1L
    private var nextSeq = 1
    private var pendingVideo: Pending? = null
    private var pendingAudio: Pending? = null
    private var lastVideoDuration = Fmp4.VIDEO_TIMESCALE / video.frameRate.coerceAtLeast(1)
    private var lastAudioTicks = -1L

    // Open segment
    private var data: RandomAccessFile? = null
    private var dataFile: File? = null
    private val videoSamples = ArrayList<Fmp4.SampleInfo>()
    private val audioSamples = ArrayList<Fmp4.SampleInfo>()
    private val videoBytes = ArrayList<Long>() // offsets into the data file, per sample
    private val audioBytes = ArrayList<Long>()
    private var videoBase = 0L
    private var audioBase = 0L
    private var segmentStartPtsUs = 0L
    private var segmentEndPtsUs = 0L
    private var finished = false

    var framesWritten = 0
        private set
    var droppedBeforeStart = 0
        private set

    init {
        dir.mkdirs()
    }

    /** Writes the init segment (seq 0). Call once, before the first sample. */
    fun start(): SegmentFile {
        val bytes = Fmp4.initSegment(video, audio, rotationDegrees)
        return publish(0, bytes, null, durationMs = 0, startMs = 0, endMs = 0, frames = 0)
    }

    /** One encoded video access unit (Annex-B, as MediaCodec outputs it). */
    fun writeVideo(ptsUs: Long, annexB: ByteArray, keyFrame: Boolean) {
        check(!finished) { "writer finished" }
        val nals = Nal.split(annexB)
        val sync = keyFrame || Nal.containsIdr(nals)
        if (startPtsUs < 0) {
            if (!sync) { droppedBeforeStart++; return }
            startPtsUs = ptsUs
            segmentStartPtsUs = ptsUs
        }
        var ticks = toTicks(ptsUs, Fmp4.VIDEO_TIMESCALE)
        pendingVideo?.let { prev ->
            if (ticks <= prev.ticks) ticks = prev.ticks + 1 // timestamps must increase
            val duration = (ticks - prev.ticks).toInt()
            lastVideoDuration = duration
            commitVideo(prev, duration)
        }
        if (sync && videoSamples.isNotEmpty() && ptsUs - segmentStartPtsUs >= segmentDurationUs) {
            closeSegment()
            segmentStartPtsUs = ptsUs
        }
        pendingVideo = Pending(ticks, ptsUs, Nal.toLengthPrefixed(nals), sync)
    }

    /** One raw AAC frame (no ADTS header), as MediaCodec outputs it. Ignored without an audio track. */
    fun writeAudio(ptsUs: Long, aac: ByteArray) {
        check(!finished) { "writer finished" }
        val a = audio ?: return
        if (startPtsUs < 0 || ptsUs < startPtsUs) return // session starts with the first video keyframe
        var ticks = toTicks(ptsUs, a.sampleRate)
        if (ticks <= lastAudioTicks) ticks = lastAudioTicks + 1
        lastAudioTicks = ticks
        pendingAudio?.let { prev -> commitAudio(prev, (ticks - prev.ticks).toInt()) }
        pendingAudio = Pending(ticks, ptsUs, aac, true)
    }

    /** Flushes the last samples and closes the last media segment. Returns the number of media segments. */
    fun finish(): Int {
        if (finished) return nextSeq - 1
        pendingVideo?.let { commitVideo(it, lastVideoDuration) }
        pendingAudio?.let { commitAudio(it, AAC_FRAME) }
        pendingVideo = null
        pendingAudio = null
        if (videoSamples.isNotEmpty() || audioSamples.isNotEmpty()) closeSegment()
        finished = true
        return nextSeq - 1
    }

    /** Stops without writing the open segment (e.g. the disk is full). Already published segments stay. */
    fun abandon() {
        finished = true
        data?.close()
        dataFile?.delete()
        data = null
    }

    private fun toTicks(ptsUs: Long, timescale: Int): Long =
        ((ptsUs - startPtsUs).toDouble() * timescale / 1_000_000.0).roundToLong()

    private fun openData(): RandomAccessFile {
        data?.let { return it }
        val f = File(dir, "seg-%05d.data.tmp".format(nextSeq))
        dataFile = f
        return RandomAccessFile(f, "rw").also { it.setLength(0); data = it }
    }

    private fun commitVideo(p: Pending, duration: Int) {
        val d = openData()
        if (videoSamples.isEmpty()) videoBase = p.ticks
        videoBytes.add(d.filePointer)
        d.write(p.data)
        videoSamples.add(Fmp4.SampleInfo(duration, p.data.size, if (p.sync) Fmp4.FLAGS_SYNC else Fmp4.FLAGS_NON_SYNC))
        segmentEndPtsUs = p.ptsUs + duration * 1_000_000L / Fmp4.VIDEO_TIMESCALE
        framesWritten++
    }

    private fun commitAudio(p: Pending, duration: Int) {
        val d = openData()
        if (audioSamples.isEmpty()) audioBase = p.ticks
        audioBytes.add(d.filePointer)
        d.write(p.data)
        audioSamples.add(Fmp4.SampleInfo(duration, p.data.size, Fmp4.FLAGS_SYNC))
    }

    private fun closeSegment() {
        val d = data ?: return
        val seq = nextSeq++
        val runs = buildList {
            add(Fmp4.TrackRun(Fmp4.VIDEO_TRACK, videoBase, videoSamples.toList()))
            if (audio != null && audioSamples.isNotEmpty()) add(Fmp4.TrackRun(Fmp4.AUDIO_TRACK, audioBase, audioSamples.toList()))
        }
        val moof = Fmp4.moof(seq, runs)
        // mdat payload = video samples then audio samples (trun order); the data file has them interleaved.
        val order = videoSamples.indices.map { videoBytes[it] to videoSamples[it].size } +
            (if (runs.size > 1) audioSamples.indices.map { audioBytes[it] to audioSamples[it].size } else emptyList())
        val payload = order.sumOf { it.second.toLong() }
        val durationUs = videoSamples.sumOf { it.duration.toLong() } * 1_000_000L / Fmp4.VIDEO_TIMESCALE
        val frames = videoSamples.size
        publish(seq, moof + Fmp4.mdatHeader(payload), d to order,
            durationMs = durationUs / 1000,
            startMs = (segmentStartPtsUs - startPtsUs) / 1000,
            endMs = (segmentEndPtsUs - startPtsUs) / 1000,
            frames = frames)
        d.close()
        dataFile?.delete()
        data = null
        dataFile = null
        videoSamples.clear(); audioSamples.clear(); videoBytes.clear(); audioBytes.clear()
    }

    private fun publish(
        seq: Int,
        head: ByteArray,
        body: Pair<RandomAccessFile, List<Pair<Long, Int>>>?,
        durationMs: Long,
        startMs: Long,
        endMs: Long,
        frames: Int,
    ): SegmentFile {
        val name = if (seq == 0) "seg-00000.mp4" else "seg-%05d.m4s".format(seq)
        val target = File(dir, name)
        val tmp = File(dir, "$name.tmp")
        val sha = MessageDigest.getInstance("SHA-256")
        var size = 0L
        FileOutputStream(tmp).use { out ->
            out.write(head); sha.update(head); size += head.size
            if (body != null) {
                val (src, parts) = body
                val buf = ByteArray(256 * 1024)
                for ((offset, length) in parts) {
                    src.seek(offset)
                    var left = length
                    while (left > 0) {
                        val n = src.read(buf, 0, minOf(buf.size, left))
                        check(n > 0) { "short read in segment data" }
                        out.write(buf, 0, n); sha.update(buf, 0, n)
                        left -= n; size += n
                    }
                }
            }
            out.fd.sync()
        }
        check(tmp.renameTo(target)) { "rename $tmp failed" }
        val seg = SegmentFile(seq, target, size, sha.digest().joinToString("") { "%02x".format(it) }, durationMs, startMs, endMs, frames)
        onSegment(seg)
        return seg
    }

    companion object {
        /** AAC-LC frame = 1024 samples (duration in the audio track's timescale = sample rate). */
        const val AAC_FRAME = 1024

        /** Name of the file a media segment with this seq is written to (for recovery scans). */
        fun fileName(seq: Int) = if (seq == 0) "seg-00000.mp4" else "seg-%05d.m4s".format(seq)
    }
}
