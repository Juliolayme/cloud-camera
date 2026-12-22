package com.ronganminh.cameracloud.media

import com.ronganminh.cameracloud.media.tool.SegTool
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Real H.264/AAC from ffmpeg → SegmentWriter → the server's assembly (concat + `ffmpeg -c copy`) → ffprobe.
 * Skipped when ffmpeg is not installed (CI installs it).
 */
class FfprobeIntegrationTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private fun has(tool: String) = runCatching { ProcessBuilder(tool, "-version").start().waitFor(10, TimeUnit.SECONDS) }.getOrDefault(false)

    private fun run(vararg cmd: String): String {
        val p = ProcessBuilder(*cmd).redirectErrorStream(true).start()
        val out = p.inputStream.readBytes().toString(Charsets.UTF_8)
        check(p.waitFor(120, TimeUnit.SECONDS) && p.exitValue() == 0) { "${cmd.joinToString(" ")} failed:\n$out" }
        return out
    }

    private fun encode(seconds: Int): Pair<File, File> {
        val v = File(tmp.root, "v.h264")
        val a = File(tmp.root, "a.aac")
        run("ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=60", "-t", "$seconds",
            "-c:v", "libx264", "-preset", "ultrafast", "-profile:v", "high", "-pix_fmt", "yuv420p",
            "-bf", "0", "-g", "60", "-keyint_min", "60", "-sc_threshold", "0", "-x264-params", "aud=1",
            "-f", "h264", v.path)
        run("ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "$seconds",
            "-c:a", "aac", "-ac", "1", "-b:a", "128k", "-f", "adts", a.path)
        return v to a
    }

    @Test
    fun androidSegmentsAssembleAndProbeAs1080p60WithRotation() {
        assumeTrue("ffmpeg/ffprobe not installed", has("ffmpeg") && has("ffprobe"))
        val (v, a) = encode(5)
        val out = File(tmp.root, "segs")
        val segs = SegTool.run(v, a, fps = 60, segmentSeconds = 2, rotation = 90, out = out)
        assertEquals(0, segs.first().seq)
        assertEquals(listOf(1, 2, 3), segs.drop(1).map { it.seq }) // 2 s + 2 s + 1 s

        // Each media segment is playable on its own after the init segment (HLS).
        segs.drop(1).forEach { s ->
            val single = File(tmp.root, "single-${s.seq}.mp4")
            single.writeBytes(segs[0].file.readBytes() + s.file.readBytes())
            run("ffprobe", "-v", "error", "-show_entries", "stream=codec_name", single.path)
        }

        // Server assembly: concat, then ffmpeg -c copy -movflags +faststart.
        val joined = File(tmp.root, "assembled.fmp4")
        joined.outputStream().use { o -> segs.forEach { o.write(it.file.readBytes()) } }
        val final = File(tmp.root, "final.mp4")
        run("ffmpeg", "-y", "-v", "error", "-i", joined.path, "-c", "copy", "-movflags", "+faststart", final.path)

        val json = run("ffprobe", "-v", "error", "-count_packets", "-show_streams", "-show_format", "-of", "json", final.path)
        assertTrue(json, json.contains("\"codec_name\": \"h264\""))
        assertTrue(json, json.contains("\"codec_name\": \"aac\""))
        assertTrue(json, json.contains("\"width\": 1920") && json.contains("\"height\": 1080"))
        assertTrue(json, json.contains("\"nb_read_packets\": \"300\""))
        assertTrue(json, json.contains("\"r_frame_rate\": \"60/1\""))
        assertTrue("rotation side data: $json", json.contains("\"rotation\": -90"))
        val duration = Regex("\"duration\": \"([0-9.]+)\"").findAll(json).map { it.groupValues[1].toDouble() }.toList()
        assertTrue("durations $duration", duration.all { it in 4.9..5.1 })
    }
}
