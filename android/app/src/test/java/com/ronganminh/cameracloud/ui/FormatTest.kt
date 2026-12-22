package com.ronganminh.cameracloud.ui

import com.ronganminh.cameracloud.library.MediaExport
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FormatTest {
    @Test
    fun durations() {
        assertEquals("0:00", Format.duration(0))
        assertEquals("0:07", Format.duration(6_600))
        assertEquals("12:34", Format.duration(754_000))
        assertEquals("1:02:03", Format.duration(3_723_000))
    }

    @Test
    fun serverTimestamps() {
        assertEquals(1_766_413_800_000L, Format.parseIso("2025-12-22T14:30:00.000Z"))
        assertEquals(1_766_413_800_000L, Format.parseIso("2025-12-22 14:30:00"))
        assertEquals(1_766_413_800_000L, Format.parseIso("2025-12-22T15:30:00+01:00"))
        assertNull(Format.parseIso("yesterday"))
        assertEquals("yesterday", Format.isoDateTime("yesterday"))
    }

    @Test
    fun exportFileNames() {
        assertEquals("CloudCamera-2025-12-22-1430.mp4", MediaExport.fileName(null, "2025-12-22T14:30:00.000Z", "video/mp4"))
        assertEquals("CloudCamera-2025-12-22-1430.mov", MediaExport.fileName("", "2025-12-22 14:30:00", "video/quicktime"))
        assertEquals("IMG_0001.HEIC", MediaExport.fileName("IMG_0001.HEIC", "2025-12-22", "image/heic"))
    }
}
