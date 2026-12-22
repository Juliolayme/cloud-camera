package com.ronganminh.cameracloud.media

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RotationTest {
    /**
     * Most phones: back sensor mounted at 90°, front at 270°. Device degrees are clockwise physical rotation
     * (0 = portrait, 90 = turned right / landscape with the top to the right, 180 = upside down, 270 = turned left).
     */
    @Test
    fun backCameraSensor90() {
        assertEquals(90, Rotation.recordingDegrees(90, 0, frontFacing = false))    // portrait
        assertEquals(180, Rotation.recordingDegrees(90, 90, frontFacing = false))
        assertEquals(270, Rotation.recordingDegrees(90, 180, frontFacing = false))
        assertEquals(0, Rotation.recordingDegrees(90, 270, frontFacing = false))
    }

    /** iOS 0.2.2 bug: using the back camera's portrait rotation for the front camera gave upside-down selfies. */
    @Test
    fun frontCameraSensor270TurnsTheOtherWay() {
        assertEquals(270, Rotation.recordingDegrees(270, 0, frontFacing = true))   // portrait selfie
        assertEquals(180, Rotation.recordingDegrees(270, 90, frontFacing = true))
        assertEquals(90, Rotation.recordingDegrees(270, 180, frontFacing = true))
        assertEquals(0, Rotation.recordingDegrees(270, 270, frontFacing = true))
    }

    @Test
    fun portraitFrontAndBackAreOppositeQuarterTurnsOnTypicalPhones() {
        val back = Rotation.recordingDegrees(90, 0, false)
        val front = Rotation.recordingDegrees(270, 0, true)
        assertEquals(180, (back - front + 360) % 360)
    }

    /** Landscape: both cameras need the same rotation when the phone is turned the same way (iOS rule). */
    @Test
    fun landscapeMatchesBetweenCameras() {
        for (device in listOf(90, 270)) {
            assertEquals("device $device", Rotation.recordingDegrees(90, device, false), Rotation.recordingDegrees(270, device, true))
        }
    }

    @Test
    fun unusualSensorMountings() {
        assertEquals(270, Rotation.recordingDegrees(270, 0, frontFacing = false)) // e.g. Nexus 5X back camera
        assertEquals(90, Rotation.recordingDegrees(90, 0, frontFacing = true))
        assertEquals(0, Rotation.recordingDegrees(0, 0, frontFacing = false))      // tablets / landscape-native
        assertEquals(90, Rotation.recordingDegrees(450, 0, frontFacing = false))
    }

    @Test
    fun snapWithHysteresis() {
        assertNull(Rotation.snap(-1))
        assertEquals(0, Rotation.snap(10))
        assertEquals(90, Rotation.snap(80))
        assertEquals(0, Rotation.snap(350))
        assertEquals(270, Rotation.snap(260))
        assertEquals(0, Rotation.snap(50, current = 0))    // near 45°: keep the current orientation
        assertEquals(90, Rotation.snap(70, current = 0))   // clearly turned
        assertEquals(90, Rotation.snap(-1, current = 90))  // flat: keep
        assertEquals(0, Rotation.snap(330, current = 0))
    }

    @Test
    fun matricesLikeMpeg4Writer() {
        val one = 0x10000
        val w = 0x40000000
        assertArrayEquals(intArrayOf(one, 0, 0, 0, one, 0, 0, 0, w), Rotation.matrix(0))
        assertArrayEquals(intArrayOf(0, one, 0, -one, 0, 0, 0, 0, w), Rotation.matrix(90))
        assertArrayEquals(intArrayOf(-one, 0, 0, 0, -one, 0, 0, 0, w), Rotation.matrix(180))
        assertArrayEquals(intArrayOf(0, -one, 0, one, 0, 0, 0, 0, w), Rotation.matrix(270))
    }
}
