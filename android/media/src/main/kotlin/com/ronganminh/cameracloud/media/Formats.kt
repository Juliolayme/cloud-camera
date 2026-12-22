package com.ronganminh.cameracloud.media

/** H.264 track: coded size (sensor orientation, e.g. 1920×1080) and its parameter sets (without start codes). */
data class VideoFormat(
    val width: Int,
    val height: Int,
    val sps: List<ByteArray>,
    val pps: List<ByteArray>,
    /** Nominal frame rate, used only for the duration of the very last frame. */
    val frameRate: Int,
) {
    init {
        require(sps.isNotEmpty() && pps.isNotEmpty()) { "H.264 needs SPS and PPS" }
        require(sps.all { it.size >= 4 }) { "SPS too short" }
    }

    companion object {
        /** From MediaCodec's csd-0/csd-1 (Annex-B; some encoders put SPS+PPS together in csd-0). */
        fun fromCodecConfig(width: Int, height: Int, frameRate: Int, vararg csd: ByteArray): VideoFormat {
            val nals = csd.flatMap { Nal.split(it) }
            return VideoFormat(
                width, height,
                sps = nals.filter { Nal.avcType(it) == Nal.AVC_SPS },
                pps = nals.filter { Nal.avcType(it) == Nal.AVC_PPS },
                frameRate = frameRate,
            )
        }
    }
}

/** AAC-LC track. `audioSpecificConfig` is MediaCodec's csd-0 (2 bytes for AAC-LC). */
data class AudioFormat(val sampleRate: Int, val channels: Int, val audioSpecificConfig: ByteArray, val bitrate: Int = 128_000) {
    companion object {
        private val RATES = intArrayOf(96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350)

        /** AudioSpecificConfig for AAC-LC (object type 2). */
        fun aacLc(sampleRate: Int, channels: Int, bitrate: Int = 128_000): AudioFormat {
            val idx = RATES.indexOf(sampleRate)
            require(idx >= 0) { "unsupported AAC sample rate $sampleRate" }
            val asc = byteArrayOf(((2 shl 3) or (idx shr 1)).toByte(), (((idx and 1) shl 7) or (channels shl 3)).toByte())
            return AudioFormat(sampleRate, channels, asc, bitrate)
        }

        fun sampleRateIndex(rate: Int) = RATES.indexOf(rate)
        fun sampleRateAt(index: Int) = RATES[index]
    }
}

/** NAL unit helpers (H.264 Annex-B ↔ length-prefixed). */
object Nal {
    const val AVC_IDR = 5
    const val AVC_SPS = 7
    const val AVC_PPS = 8
    const val AVC_AUD = 9

    fun avcType(nal: ByteArray): Int = if (nal.isEmpty()) -1 else nal[0].toInt() and 0x1F

    /** Splits an Annex-B buffer on 00 00 01 / 00 00 00 01 start codes. Without start code: one NAL. */
    fun split(data: ByteArray, offset: Int = 0, length: Int = data.size - offset): List<ByteArray> {
        val end = offset + length
        val starts = ArrayList<Pair<Int, Int>>() // (start-code position, payload position)
        var i = offset
        while (i + 2 < end) {
            if (data[i].toInt() == 0 && data[i + 1].toInt() == 0) {
                if (data[i + 2].toInt() == 1) {
                    starts.add(i to i + 3); i += 3; continue
                }
                if (i + 3 < end && data[i + 2].toInt() == 0 && data[i + 3].toInt() == 1) {
                    starts.add(i to i + 4); i += 4; continue
                }
            }
            i++
        }
        if (starts.isEmpty()) return if (length > 0) listOf(data.copyOfRange(offset, end)) else emptyList()
        val out = ArrayList<ByteArray>(starts.size)
        for (k in starts.indices) {
            val from = starts[k].second
            var to = if (k + 1 < starts.size) starts[k + 1].first else end
            while (to > from && data[to - 1].toInt() == 0) to-- // trailing zero bytes belong to the next start code
            if (to > from) out.add(data.copyOfRange(from, to))
        }
        return out
    }

    /** Annex-B access unit → MP4 sample (4-byte big-endian length before each NAL). AUDs are dropped. */
    fun toLengthPrefixed(nals: List<ByteArray>): ByteArray {
        val keep = nals.filter { avcType(it) != AVC_AUD }
        val out = ByteArray(keep.sumOf { 4 + it.size })
        var p = 0
        for (n in keep) {
            out[p] = (n.size ushr 24).toByte(); out[p + 1] = (n.size ushr 16).toByte()
            out[p + 2] = (n.size ushr 8).toByte(); out[p + 3] = n.size.toByte()
            n.copyInto(out, p + 4); p += 4 + n.size
        }
        return out
    }

    fun containsIdr(nals: List<ByteArray>) = nals.any { avcType(it) == AVC_IDR }
}
