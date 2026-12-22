package com.ronganminh.cameracloud.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CapturePolicyTest {
    private val typical = listOf(15..15, 15..30, 30..30, 15..60, 60..60)

    @Test
    fun sixtyWhenFixedRangeSensorAndEncoderAllow() {
        val c = CapturePolicy.chooseFps(60, typical, 16_666_666L, encoderSupports60 = true)
        assertEquals(60, c.fps); assertEquals(60..60, c.aeRange); assertTrue(c.is60)
    }

    @Test
    fun variableRangeUpTo60IsNotEnough() {
        val c = CapturePolicy.chooseFps(60, listOf(15..30, 30..30, 15..60), 16_666_666L, true)
        assertEquals(30, c.fps); assertEquals(30..30, c.aeRange); assertEquals(FpsChoice.Reason.NO_60_RANGE, c.reason)
    }

    @Test
    fun slowSensorOrEncoderFallsBackWithReason() {
        assertEquals(FpsChoice.Reason.SENSOR_TOO_SLOW, CapturePolicy.chooseFps(60, typical, 33_333_333L, true).reason)
        val enc = CapturePolicy.chooseFps(60, typical, 16_666_666L, false)
        assertEquals(30, enc.fps); assertEquals(FpsChoice.Reason.ENCODER_TOO_SLOW, enc.reason); assertFalse(enc.is60)
    }

    @Test
    fun thirtyWanted() {
        val c = CapturePolicy.chooseFps(30, typical, 16_666_666L, true)
        assertEquals(30, c.fps); assertEquals(FpsChoice.Reason.OK, c.reason)
    }

    @Test
    fun noFixed30() {
        assertEquals(24..24, CapturePolicy.chooseFps(30, listOf(15..30, 24..24), 1, true).aeRange)
        assertEquals(15..30, CapturePolicy.chooseFps(30, listOf(7..30, 15..30), 1, true).aeRange)
    }

    @Test
    fun meters() {
        val m = FpsMeter()
        for (i in 0..60) m.tick(i * 16_666_667L)
        assertEquals(60.0, m.fps(60 * 16_666_667L), 0.5)
        val t = Throughput()
        assertNull(t.mbps(0))
        t.add(0, 1_250_000); t.add(1_000_000_000L, 1_250_000)
        assertEquals(20.0, t.mbps(1_000_000_000L)!!, 0.01) // 2.5 MB in ≥1 s window
        assertEquals(2000, Backoff.delayMs(1)); assertEquals(4000, Backoff.delayMs(2)); assertEquals(60_000, Backoff.delayMs(20))
    }

    @Test
    fun chunkPlanLikeTheServer() {
        val p = FileChunkPlan.plan(20_000_001L, 8_000_000)
        assertEquals(listOf(1, 2, 3), p.map { it.seq })
        assertEquals(listOf(8_000_000, 8_000_000, 4_000_001), p.map { it.length })
        assertEquals(16_000_000L, p[2].offset)
        assertEquals(1, FileChunkPlan.plan(5, 8).size)
    }
}
