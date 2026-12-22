package com.ronganminh.cameracloud.media

/** Outcome of choosing the capture frame rate, with the reason shown on the HUD when it is not what was asked. */
data class FpsChoice(val fps: Int, val aeRange: IntRange, val reason: Reason) {
    enum class Reason { OK, NO_60_RANGE, SENSOR_TOO_SLOW, ENCODER_TOO_SLOW }
    val is60: Boolean get() = fps >= 60
}

/** Pure decisions about capture settings (unit-tested; the Android side only gathers the inputs). */
object CapturePolicy {
    /**
     * Picks a fixed AE frame-rate range. 60 fps only when the camera advertises exactly [60,60] (a range like
     * [15,60] lets auto-exposure drop to 15 fps in low light), the sensor can deliver 1080p every 16.7 ms to both
     * outputs, and the H.264 encoder supports 1920×1080 at 60. Otherwise a fixed [30,30] (or the closest fixed
     * range), and the reason is reported — never claims 60 fps it does not get.
     */
    fun chooseFps(
        wantedFps: Int,
        aeRanges: List<IntRange>,
        minFrameDurationNs: Long,
        encoderSupports60: Boolean,
    ): FpsChoice {
        val fixed60 = aeRanges.firstOrNull { it.first == 60 && it.last == 60 }
        if (wantedFps >= 60) {
            when {
                fixed60 == null -> {}
                minFrameDurationNs > 16_700_000L -> return fallback(aeRanges, FpsChoice.Reason.SENSOR_TOO_SLOW)
                !encoderSupports60 -> return fallback(aeRanges, FpsChoice.Reason.ENCODER_TOO_SLOW)
                else -> return FpsChoice(60, fixed60, FpsChoice.Reason.OK)
            }
            return fallback(aeRanges, FpsChoice.Reason.NO_60_RANGE)
        }
        return fallback(aeRanges, FpsChoice.Reason.OK)
    }

    private fun fallback(ranges: List<IntRange>, reason: FpsChoice.Reason): FpsChoice {
        val fixed30 = ranges.firstOrNull { it.first == 30 && it.last == 30 }
        if (fixed30 != null) return FpsChoice(30, fixed30, reason)
        // Highest fixed range ≤ 30, else the range reaching 30 with the highest floor.
        ranges.filter { it.first == it.last && it.last <= 30 }.maxByOrNull { it.last }?.let { return FpsChoice(it.last, it, reason) }
        val r = ranges.filter { it.last >= 30 }.maxByOrNull { it.first } ?: (30..30)
        return FpsChoice(30, r, reason)
    }

    /** Average video bitrate (bits/s). H.264 needs about twice HEVC's rate (iOS: 6 Mb/s HEVC at 1080p60). */
    fun videoBitrate(width: Int, height: Int, fps: Int): Int {
        val pixels = width.toLong() * height
        return when {
            pixels >= 1920L * 1080 && fps >= 60 -> 12_000_000
            pixels >= 1920L * 1080 -> 8_000_000
            fps >= 60 -> 8_000_000
            else -> 5_000_000
        }
    }
}

/** Frames per second over the last second (encoder output), for the HUD and the heartbeat. */
class FpsMeter(private val windowNs: Long = 1_000_000_000L) {
    private val times = ArrayDeque<Long>()
    var total = 0L
        private set

    @Synchronized
    fun tick(nowNs: Long) {
        times.addLast(nowNs); total++
        while (times.isNotEmpty() && nowNs - times.first() > windowNs) times.removeFirst()
    }

    @Synchronized
    fun fps(nowNs: Long): Double {
        while (times.isNotEmpty() && nowNs - times.first() > windowNs) times.removeFirst()
        if (times.size < 2) return times.size.toDouble()
        val span = (times.last() - times.first()).coerceAtLeast(1)
        return (times.size - 1) * 1e9 / span
    }
}

/** Upload throughput over a sliding window. */
class Throughput(private val windowNs: Long = 10_000_000_000L) {
    private val samples = ArrayDeque<Pair<Long, Long>>()

    @Synchronized
    fun add(nowNs: Long, bytes: Long) {
        samples.addLast(nowNs to bytes)
        while (samples.isNotEmpty() && nowNs - samples.first().first > windowNs) samples.removeFirst()
    }

    /** Megabits per second, or null with no recent data. */
    @Synchronized
    fun mbps(nowNs: Long): Double? {
        while (samples.isNotEmpty() && nowNs - samples.first().first > windowNs) samples.removeFirst()
        if (samples.isEmpty()) return null
        val bytes = samples.sumOf { it.second }
        val span = (nowNs - samples.first().first).coerceAtLeast(1_000_000_000L)
        return bytes * 8.0 / (span / 1e9) / 1e6
    }
}

/** Retry delays for uploads: 2, 4, 8 … s, capped at 60 s. */
object Backoff {
    fun delayMs(attempt: Int): Long = (2000L shl (attempt - 1).coerceIn(0, 5)).coerceAtMost(60_000L)
}

/** Splits a library file into the server's fixed-size chunks (seq 1…n, chunk n may be shorter). */
object FileChunkPlan {
    data class Chunk(val seq: Int, val offset: Long, val length: Int)

    fun plan(size: Long, chunkSize: Int): List<Chunk> {
        require(size > 0 && chunkSize > 0)
        val count = ((size + chunkSize - 1) / chunkSize).toInt()
        return (1..count).map { n ->
            val offset = (n - 1).toLong() * chunkSize
            Chunk(n, offset, minOf(chunkSize.toLong(), size - offset).toInt())
        }
    }
}
