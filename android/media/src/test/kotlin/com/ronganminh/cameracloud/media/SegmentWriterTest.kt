package com.ronganminh.cameracloud.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.nio.ByteBuffer

class SegmentWriterTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val sps = byteArrayOf(0x67, 0x64, 0x00, 0x28, 0x01)
    private val pps = byteArrayOf(0x68, 0xEE.toByte(), 0x3C)
    private val video = VideoFormat(1920, 1080, listOf(sps), listOf(pps), 60)
    private val audio = AudioFormat.aacLc(48000, 1)

    private fun frame(idr: Boolean, size: Int = 100) =
        byteArrayOf(0, 0, 0, 1, if (idr) 0x65 else 0x41) + ByteArray(size)

    /** Top-level boxes of a file: (type, size). */
    private fun boxes(f: File): List<Pair<String, Long>> {
        val bb = ByteBuffer.wrap(f.readBytes())
        val out = ArrayList<Pair<String, Long>>()
        while (bb.remaining() >= 8) {
            val size = bb.int.toLong() and 0xFFFFFFFFL
            val type = String(ByteArray(4).also { bb.get(it) }, Charsets.US_ASCII)
            out.add(type to size)
            bb.position(bb.position() + (size - 8).toInt())
        }
        return out
    }

    /** baseMediaDecodeTime of each traf (track id → tfdt) found in a media segment. */
    private fun tfdts(f: File): Map<Int, Long> {
        val d = f.readBytes()
        val out = HashMap<Int, Long>()
        var i = 0
        var track = -1
        while (i + 8 < d.size) {
            val t = String(d, i + 4, 4, Charsets.US_ASCII)
            if (t == "tfhd") track = ByteBuffer.wrap(d, i + 12, 4).int
            if (t == "tfdt") { out[track] = ByteBuffer.wrap(d, i + 12, 8).long; }
            if (t == "mdat") break
            i++
        }
        return out
    }

    @Test
    fun cutsAtKeyframesAfterTheIntervalWithContinuousTimelines() {
        val segs = ArrayList<SegmentFile>()
        val w = SegmentWriter(tmp.root, video, audio, 90, 1_000_000L) { segs.add(it) }
        val init = w.start()
        assertEquals(listOf("ftyp", "moov"), boxes(init.file).map { it.first })

        // 3.5 s at 60 fps, keyframe every 0.5 s (30 frames); audio every 1024/48000 s.
        val frameUs = 1_000_000L / 60
        var audioPts = 0L
        w.writeVideo(-frameUs, frame(idr = false), false) // before the first keyframe: dropped
        for (i in 0 until 210) {
            val pts = i * 1_000_000L / 60
            while (audioPts <= pts) { w.writeAudio(audioPts, ByteArray(20)); audioPts += 1024L * 1_000_000 / 48000 }
            w.writeVideo(pts, frame(idr = i % 30 == 0), i % 30 == 0)
        }
        val mediaCount = w.finish()

        assertEquals(1, w.droppedBeforeStart)
        assertEquals(210, w.framesWritten)
        assertEquals(4, mediaCount) // cuts at 1.0, 2.0, 3.0 s
        val media = segs.filter { !it.isInit }
        assertEquals(listOf(1, 2, 3, 4), media.map { it.seq })
        assertEquals(listOf(60, 60, 60, 30), media.map { it.videoFrames })
        media.forEach { s ->
            assertEquals(listOf("moof", "mdat"), boxes(s.file).map { it.first })
            assertEquals(s.size, s.file.length())
            assertEquals(64, s.sha256.length)
        }
        // Video tfdt: 0, 90000, 180000, 270000 (90 kHz) — continuous.
        assertEquals(listOf(0L, 90_000L, 180_000L, 270_000L), media.map { tfdts(it.file)[Fmp4.VIDEO_TRACK] })
        // Audio tfdt increases and stays within one AAC frame of the video boundary.
        val audioBases = media.map { tfdts(it.file)[Fmp4.AUDIO_TRACK]!! }
        assertTrue(audioBases.zipWithNext().all { (a, b) -> b > a })
        audioBases.forEachIndexed { i, base -> assertTrue("seg ${i + 1} audio at $base", kotlin.math.abs(base - i * 48_000L) <= 1024) }
        assertEquals(listOf(0L, 1000L, 2000L, 3000L), media.map { it.ptsStartMs })
        // No temporary files left.
        assertTrue(tmp.root.listFiles()!!.none { it.name.endsWith(".tmp") })
    }

    @Test
    fun keyframeBeforeTheIntervalDoesNotCut() {
        val segs = ArrayList<SegmentFile>()
        val w = SegmentWriter(tmp.root, video, null, 0, 2_000_000L) { segs.add(it) }
        w.start()
        for (i in 0 until 120) w.writeVideo(i * 1_000_000L / 60, frame(idr = i % 30 == 0), i % 30 == 0)
        assertEquals(1, w.finish())
        assertEquals(120, segs.last().videoFrames)
    }
}
