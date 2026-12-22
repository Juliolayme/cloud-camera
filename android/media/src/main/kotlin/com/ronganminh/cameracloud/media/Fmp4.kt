package com.ronganminh.cameracloud.media

/**
 * Fragmented MP4 (CMAF-style) boxes: an init segment (ftyp + moov with empty sample tables + mvex) and media
 * segments (moof + mdat). Concatenating init + media segments is a valid fragmented MP4, which is exactly what
 * the server does before `ffmpeg -c copy` (lib/server/assembly/assemble.ts); the same files also play as HLS.
 */
object Fmp4 {
    const val VIDEO_TRACK = 1
    const val AUDIO_TRACK = 2
    const val VIDEO_TIMESCALE = 90_000

    /** sample_depends_on = 2 (I-frame). */
    const val FLAGS_SYNC = 0x02000000
    /** sample_depends_on = 1, sample_is_non_sync_sample = 1. */
    const val FLAGS_NON_SYNC = 0x01010000

    fun initSegment(video: VideoFormat, audio: AudioFormat?, rotationDegrees: Int): ByteArray = BoxWriter().apply {
        box("ftyp") {
            fourcc("iso6"); u32(0)
            fourcc("iso6"); fourcc("cmfc"); fourcc("isom"); fourcc("mp41"); fourcc("avc1")
        }
        box("moov") {
            fullBox("mvhd", 0, 0) {
                u32(0); u32(0)            // creation / modification time
                u32(1000); u32(0)         // timescale, duration (fragmented: unknown)
                u32(0x00010000); u16(0x0100); zeros(10)
                Rotation.matrix(0).forEach { u32(it) }
                zeros(24)
                u32(if (audio != null) 3 else 2) // next_track_ID
            }
            videoTrak(video, rotationDegrees)
            if (audio != null) audioTrak(audio)
            box("mvex") {
                trex(VIDEO_TRACK)
                if (audio != null) trex(AUDIO_TRACK)
            }
        }
    }.toByteArray()

    private fun BoxWriter.trex(trackId: Int) = fullBox("trex", 0, 0) {
        u32(trackId); u32(1); u32(0); u32(0); u32(0)
    }

    private fun BoxWriter.tkhd(trackId: Int, matrix: IntArray, width: Int, height: Int, audio: Boolean) =
        fullBox("tkhd", 0, 0x000003) { // enabled | in movie
            u32(0); u32(0); u32(trackId); u32(0); u32(0)
            zeros(8); u16(0); u16(0)
            u16(if (audio) 0x0100 else 0); u16(0)
            matrix.forEach { u32(it) }
            u32(width shl 16); u32(height shl 16)
        }

    private fun BoxWriter.mdhd(timescale: Int) = fullBox("mdhd", 0, 0) {
        u32(0); u32(0); u32(timescale); u32(0)
        u16(0x55C4) // language "und"
        u16(0)
    }

    private fun BoxWriter.hdlr(type: String, name: String) = fullBox("hdlr", 0, 0) {
        u32(0); fourcc(type); zeros(12); bytes(name.toByteArray(Charsets.US_ASCII)); u8(0)
    }

    private fun BoxWriter.dinf() = box("dinf") {
        fullBox("dref", 0, 0) {
            u32(1)
            fullBox("url ", 0, 1) {}
        }
    }

    private fun BoxWriter.emptyTables(sampleEntry: BoxWriter.() -> Unit) = box("stbl") {
        fullBox("stsd", 0, 0) { u32(1); sampleEntry() }
        fullBox("stts", 0, 0) { u32(0) }
        fullBox("stsc", 0, 0) { u32(0) }
        fullBox("stsz", 0, 0) { u32(0); u32(0) }
        fullBox("stco", 0, 0) { u32(0) }
    }

    private fun BoxWriter.videoTrak(v: VideoFormat, rotation: Int) = box("trak") {
        tkhd(VIDEO_TRACK, Rotation.matrix(rotation), v.width, v.height, audio = false)
        box("mdia") {
            mdhd(VIDEO_TIMESCALE)
            hdlr("vide", "VideoHandler")
            box("minf") {
                fullBox("vmhd", 0, 1) { u16(0); zeros(6) }
                dinf()
                emptyTables {
                    box("avc1") {
                        zeros(6); u16(1)           // reserved, data_reference_index
                        zeros(16)                   // pre_defined / reserved
                        u16(v.width); u16(v.height)
                        u32(0x00480000); u32(0x00480000) // 72 dpi
                        u32(0); u16(1)              // reserved, frame_count
                        zeros(32)                   // compressorname
                        u16(0x0018); u16(0xFFFF)    // depth, pre_defined = -1
                        box("avcC") { avcC(v) }
                    }
                }
            }
        }
    }

    private fun BoxWriter.avcC(v: VideoFormat) {
        val sps = v.sps.first()
        u8(1); u8(sps[1].toInt()); u8(sps[2].toInt()); u8(sps[3].toInt())
        u8(0xFF)                        // reserved + lengthSizeMinusOne = 3
        u8(0xE0 or v.sps.size)
        v.sps.forEach { u16(it.size); bytes(it) }
        u8(v.pps.size)
        v.pps.forEach { u16(it.size); bytes(it) }
    }

    private fun BoxWriter.audioTrak(a: AudioFormat) = box("trak") {
        tkhd(AUDIO_TRACK, Rotation.matrix(0), 0, 0, audio = true)
        box("mdia") {
            mdhd(a.sampleRate)
            hdlr("soun", "SoundHandler")
            box("minf") {
                fullBox("smhd", 0, 0) { u16(0); u16(0) }
                dinf()
                emptyTables {
                    box("mp4a") {
                        zeros(6); u16(1)
                        zeros(8)
                        u16(a.channels); u16(16)
                        u16(0); u16(0)
                        u32(a.sampleRate.toLong() shl 16)
                        fullBox("esds", 0, 0) { esDescriptor(a) }
                    }
                }
            }
        }
    }

    /** MPEG-4 ES_Descriptor (ISO 14496-1) for AAC: objectTypeIndication 0x40, streamType audio. */
    private fun BoxWriter.esDescriptor(a: AudioFormat) {
        val asc = a.audioSpecificConfig
        val decSpecific = 2 + asc.size
        val decConfig = 13 + decSpecific
        val es = 3 + (2 + decConfig) + 3
        u8(0x03); u8(es); u16(0); u8(0)                       // ES_DescrTag, ES_ID 0, flags
        u8(0x04); u8(decConfig)                               // DecoderConfigDescrTag
        u8(0x40); u8(0x15); u24(0)                            // AAC, audio stream, bufferSizeDB
        u32(a.bitrate); u32(a.bitrate)                        // max / avg bitrate
        u8(0x05); u8(asc.size); bytes(asc)                    // DecSpecificInfoTag
        u8(0x06); u8(1); u8(0x02)                             // SLConfigDescrTag, predefined = MP4
    }

    /** One sample inside a fragment: its decode duration (track timescale), byte size and flags. */
    data class SampleInfo(val duration: Int, val size: Int, val flags: Int)

    /** Samples of one track in a fragment. `baseDecodeTime` is the decode time of the first sample. */
    data class TrackRun(val trackId: Int, val baseDecodeTime: Long, val samples: List<SampleInfo>) {
        val dataSize: Long get() = samples.sumOf { it.size.toLong() }
    }

    /**
     * moof for one fragment whose mdat payload is the runs' sample data in order (run 1's samples, then run 2's).
     * Returns the moof bytes; the caller writes `mdat` header (8 bytes, see [mdatHeader]) and then the data.
     */
    fun moof(sequenceNumber: Int, runs: List<TrackRun>): ByteArray {
        // trun data offsets depend on the moof size, which does not depend on the offsets: build twice.
        fun build(moofSize: Int): ByteArray = BoxWriter().apply {
            box("moof") {
                fullBox("mfhd", 0, 0) { u32(sequenceNumber) }
                var offset = moofSize.toLong() + 8 // first byte after the mdat header
                for (run in runs.filter { it.samples.isNotEmpty() }) {
                    box("traf") {
                        fullBox("tfhd", 0, 0x020000) { u32(run.trackId) } // default-base-is-moof
                        fullBox("tfdt", 1, 0) { u64(run.baseDecodeTime) }
                        fullBox("trun", 0, 0x000701) { // data-offset, duration, size, flags
                            u32(run.samples.size)
                            u32(offset.toInt())
                            run.samples.forEach { u32(it.duration); u32(it.size); u32(it.flags) }
                        }
                    }
                    offset += run.dataSize
                }
            }
        }.toByteArray()
        val first = build(0)
        return build(first.size)
    }

    fun mdatHeader(payloadSize: Long): ByteArray {
        val size = payloadSize + 8
        require(size <= 0xFFFFFFFFL) { "fragment too large" }
        return BoxWriter().u32(size).fourcc("mdat").toByteArray()
    }
}
