package com.ronganminh.cameracloud.media

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class NalTest {
    private fun b(vararg v: Int) = ByteArray(v.size) { v[it].toByte() }

    @Test
    fun splitsThreeAndFourByteStartCodes() {
        val nals = Nal.split(b(0, 0, 0, 1, 0x67, 1, 2, 0, 0, 1, 0x68, 3, 0, 0, 0, 1, 0x65, 9, 9))
        assertEquals(3, nals.size)
        assertArrayEquals(b(0x67, 1, 2), nals[0])
        assertArrayEquals(b(0x68, 3), nals[1])
        assertArrayEquals(b(0x65, 9, 9), nals[2])
        assertTrue(Nal.containsIdr(nals))
    }

    @Test
    fun lengthPrefixedDropsAud() {
        val out = Nal.toLengthPrefixed(listOf(b(0x09, 0xF0), b(0x65, 1, 2, 3)))
        assertArrayEquals(b(0, 0, 0, 4, 0x65, 1, 2, 3), out)
    }

    @Test
    fun codecConfigWithSpsAndPpsInOneBuffer() {
        val f = VideoFormat.fromCodecConfig(1920, 1080, 60, b(0, 0, 0, 1, 0x67, 0x64, 0, 0x28, 0, 0, 0, 1, 0x68, 0xEE))
        assertEquals(1, f.sps.size)
        assertEquals(1, f.pps.size)
    }

    @Test
    fun aacLcConfig() {
        assertArrayEquals(b(0x11, 0x88), AudioFormat.aacLc(48000, 1).audioSpecificConfig)
        assertArrayEquals(b(0x12, 0x10), AudioFormat.aacLc(44100, 2).audioSpecificConfig)
    }
}
