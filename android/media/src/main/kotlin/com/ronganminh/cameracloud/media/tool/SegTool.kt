package com.ronganminh.cameracloud.media.tool

import com.ronganminh.cameracloud.media.AudioFormat
import com.ronganminh.cameracloud.media.Nal
import com.ronganminh.cameracloud.media.SegmentFile
import com.ronganminh.cameracloud.media.SegmentWriter
import com.ronganminh.cameracloud.media.VideoFormat
import java.io.File

/**
 * Test tool: feeds an H.264 Annex-B elementary stream (with access unit delimiters, e.g. x264 `aud=1`) and an
 * optional AAC ADTS stream through the app's [SegmentWriter], exactly as the camera pipeline does with
 * MediaCodec output, and writes the init + media segments. Used by unit tests and by
 * tests/e2e/run-android-segments-e2e.mjs to send Android-made segments through the real server + ffprobe.
 *
 *   SegTool <video.h264> <audio.aac|-> <fps> <segmentSeconds> <rotation> <outDir>
 * Prints one JSON line per segment.
 */
object SegTool {
    @JvmStatic
    fun main(args: Array<String>) {
        require(args.size == 6) { "usage: SegTool <video.h264> <audio.aac|-> <fps> <segmentSeconds> <rotation> <outDir>" }
        val segs = run(File(args[0]), args[1].takeIf { it != "-" }?.let(::File), args[2].toInt(), args[3].toInt(), args[4].toInt(), File(args[5]))
        segs.forEach { s ->
            println("""{"seq":${s.seq},"file":"${s.file.absolutePath}","size":${s.size},"sha256":"${s.sha256}","durationMs":${s.durationMs},"ptsStartMs":${s.ptsStartMs},"ptsEndMs":${s.ptsEndMs},"frames":${s.videoFrames}}""")
        }
    }

    fun run(h264: File, aac: File?, fps: Int, segmentSeconds: Int, rotation: Int, out: File): List<SegmentFile> {
        val units = accessUnits(h264.readBytes())
        val firstNals = units.first()
        val sps = firstNals.filter { Nal.avcType(it) == Nal.AVC_SPS }
        val pps = firstNals.filter { Nal.avcType(it) == Nal.AVC_PPS }
        val (w, h) = spsSize(sps.first())
        val video = VideoFormat(w, h, sps, pps, fps)
        val audioFrames = aac?.let { adtsFrames(it.readBytes()) }
        val audio = audioFrames?.let { AudioFormat.aacLc(it.sampleRate, it.channels) }
        val result = ArrayList<SegmentFile>()
        out.mkdirs()
        val writer = SegmentWriter(out, video, audio, rotation, segmentSeconds * 1_000_000L) { result.add(it) }
        writer.start()
        // Interleave like a live capture: audio up to each frame's time, then the frame.
        var ai = 0
        val frameUs = 1_000_000.0 / fps
        units.forEachIndexed { i, nals ->
            val pts = (i * frameUs).toLong()
            if (audioFrames != null) {
                while (ai < audioFrames.frames.size && audioFrames.ptsUs(ai) <= pts) {
                    writer.writeAudio(audioFrames.ptsUs(ai), audioFrames.frames[ai]); ai++
                }
            }
            writer.writeVideo(pts, annexB(nals), Nal.containsIdr(nals))
        }
        writer.finish()
        return result
    }

    /** Splits an Annex-B stream into access units at AUD NALs (type 9). */
    fun accessUnits(stream: ByteArray): List<List<ByteArray>> {
        val out = ArrayList<List<ByteArray>>()
        var current = ArrayList<ByteArray>()
        for (nal in Nal.split(stream)) {
            if (Nal.avcType(nal) == Nal.AVC_AUD && current.isNotEmpty()) {
                out.add(current); current = ArrayList()
            }
            current.add(nal)
        }
        if (current.isNotEmpty()) out.add(current)
        return out.filter { au -> au.any { Nal.avcType(it) in 1..5 } }
    }

    private fun annexB(nals: List<ByteArray>): ByteArray {
        val total = nals.sumOf { 4 + it.size }
        val buf = ByteArray(total)
        var p = 0
        for (n in nals) {
            buf[p + 3] = 1; n.copyInto(buf, p + 4); p += 4 + n.size
        }
        return buf
    }

    class Adts(val sampleRate: Int, val channels: Int, val frames: List<ByteArray>) {
        fun ptsUs(i: Int): Long = i * 1024L * 1_000_000L / sampleRate
    }

    fun adtsFrames(data: ByteArray): Adts {
        val frames = ArrayList<ByteArray>()
        var p = 0
        var rate = 48000
        var channels = 1
        while (p + 7 <= data.size) {
            require((data[p].toInt() and 0xFF) == 0xFF && (data[p + 1].toInt() and 0xF0) == 0xF0) { "not ADTS at $p" }
            val protectionAbsent = data[p + 1].toInt() and 1
            rate = AudioFormat.sampleRateAt((data[p + 2].toInt() shr 2) and 0xF)
            channels = ((data[p + 2].toInt() and 1) shl 2) or ((data[p + 3].toInt() and 0xFF) shr 6)
            val len = ((data[p + 3].toInt() and 3) shl 11) or ((data[p + 4].toInt() and 0xFF) shl 3) or ((data[p + 5].toInt() and 0xFF) shr 5)
            val header = if (protectionAbsent == 1) 7 else 9
            frames.add(data.copyOfRange(p + header, p + len))
            p += len
        }
        return Adts(rate, channels, frames)
    }

    /** Width/height from an H.264 SPS (enough of the syntax for 4:2:0 / frame_mbs_only streams and cropping). */
    fun spsSize(sps: ByteArray): Pair<Int, Int> {
        val r = BitReader(unescape(sps), 1)
        val profile = r.bits(8); r.bits(16); r.ue()
        var chroma = 1
        if (profile in intArrayOf(100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135)) {
            chroma = r.ue()
            if (chroma == 3) r.bits(1)
            r.ue(); r.ue(); r.bits(1)
            if (r.bits(1) == 1) repeat(if (chroma != 3) 8 else 12) { i -> if (r.bits(1) == 1) skipScaling(r, if (i < 6) 16 else 64) }
        }
        r.ue()
        when (r.ue()) {
            0 -> r.ue()
            1 -> { r.bits(1); r.se(); r.se(); repeat(r.ue()) { r.se() } }
        }
        r.ue(); r.bits(1)
        val wMbs = r.ue() + 1
        val hMapUnits = r.ue() + 1
        val frameMbsOnly = r.bits(1)
        if (frameMbsOnly == 0) r.bits(1)
        r.bits(1)
        var w = wMbs * 16
        var h = (2 - frameMbsOnly) * hMapUnits * 16
        if (r.bits(1) == 1) {
            val cx = if (chroma == 0) 1 else 2
            val cy = (if (chroma == 1) 2 else 1) * (2 - frameMbsOnly)
            val l = r.ue(); val rr = r.ue(); val t = r.ue(); val b = r.ue()
            w -= (l + rr) * cx; h -= (t + b) * cy
        }
        return w to h
    }

    private fun skipScaling(r: BitReader, size: Int) {
        var last = 8; var next = 8
        repeat(size) { if (next != 0) { next = (last + r.se() + 256) % 256 }; if (next != 0) last = next }
    }

    private fun unescape(b: ByteArray): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        var zeros = 0
        for (x in b) {
            val v = x.toInt() and 0xFF
            if (zeros >= 2 && v == 3) { zeros = 0; continue }
            out.write(v); zeros = if (v == 0) zeros + 1 else 0
        }
        return out.toByteArray()
    }

    private class BitReader(val d: ByteArray, startByte: Int) {
        var pos = startByte * 8
        fun bits(n: Int): Int { var v = 0; repeat(n) { v = (v shl 1) or ((d[pos / 8].toInt() shr (7 - pos % 8)) and 1); pos++ }; return v }
        fun ue(): Int { var z = 0; while (bits(1) == 0) z++; return (1 shl z) - 1 + bits(z) }
        fun se(): Int { val k = ue(); return if (k % 2 == 1) (k + 1) / 2 else -(k / 2) }
    }
}
