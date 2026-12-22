package com.ronganminh.cameracloud.camera

import android.util.Size
import com.ronganminh.cameracloud.media.Rotation
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * How the recorder turns (camera, phone orientation) into the rotation written in the video, for the usual
 * mounting (back sensor 90°, front sensor 270°). The formula itself and the tkhd matrices are tested in
 * :media (RotationTest); the CI e2e checks that ffprobe reads −90 (= portrait, back camera) from a real file.
 *
 * Device degrees are clockwise from upright portrait: 0 portrait, 90 landscape with the top of the phone to
 * the right, 180 upside down, 270 landscape with the top to the left.
 */
class CameraRotationTest {
    private fun camera(facing: Facing, sensor: Int) =
        CameraInfo("0", facing, sensor, true, listOf(30..30, 60..60), Size(1920, 1080), 16_666_666L, Size(1280, 720))

    private val back = camera(Facing.BACK, 90)
    private val front = camera(Facing.FRONT, 270)

    @Test
    fun backCameraAllOrientations() {
        assertEquals(mapOf(0 to 90, 90 to 180, 180 to 270, 270 to 0), listOf(0, 90, 180, 270).associateWith { back.recordingRotation(it) })
    }

    @Test
    fun frontCameraAllOrientationsTurnTheOtherWay() {
        // Front sensor faces the user: turning the phone clockwise turns the image the other way.
        assertEquals(mapOf(0 to 270, 90 to 180, 180 to 90, 270 to 0), listOf(0, 90, 180, 270).associateWith { front.recordingRotation(it) })
    }

    @Test
    fun portraitIsUprightForBothCameras() {
        // Upright portrait: the 1920×1080 sensor frame must be shown 1080×1920, never upside down.
        // ffprobe/Chrome report the display matrix as negative degrees: back -90, front +90 (= -270).
        assertEquals(90, back.recordingRotation(0))
        assertEquals(270, front.recordingRotation(0))
        assertEquals(listOf(0, 1, 0, -1, 0, 0), Rotation.matrix(90).take(6).map { Integer.signum(it) })
    }

    @Test
    fun landscapeIsTheSameForBothCameras() {
        for (d in listOf(90, 270)) assertEquals("device $d", back.recordingRotation(d), front.recordingRotation(d))
    }
}
