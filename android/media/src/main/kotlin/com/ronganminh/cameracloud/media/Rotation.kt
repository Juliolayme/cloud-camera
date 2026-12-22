package com.ronganminh.cameracloud.media

/**
 * Orientation of a recording. Frames are encoded in the sensor's native (landscape) orientation; the rotation is
 * written as the track matrix, exactly like the iOS app and Android's MediaRecorder/MediaMuxer, so no pixel is
 * rotated on the phone.
 */
object Rotation {
    /**
     * Clockwise rotation (0/90/180/270) a player must apply to show the frames upright.
     * Standard Android formula (CameraCharacteristics.SENSOR_ORIENTATION docs):
     *   back camera:  (sensor + device) mod 360
     *   front camera: (sensor − device) mod 360
     * `deviceDegrees` is the physical rotation of the phone (OrientationEventListener, snapped to 0/90/180/270),
     * not the UI's (the UI is locked to portrait). The front camera stream sent to the encoder is not mirrored:
     * the video shows what the lens sees, like iOS and the system camera's recordings.
     */
    fun recordingDegrees(sensorOrientation: Int, deviceDegrees: Int, frontFacing: Boolean): Int {
        val device = snap(deviceDegrees) ?: 0
        val sensor = ((sensorOrientation % 360) + 360) % 360
        return if (frontFacing) (sensor - device + 360) % 360 else (sensor + device) % 360
    }

    /**
     * OrientationEventListener angle (0…359, or -1 when the phone lies flat) → 0/90/180/270, with ±30° hysteresis
     * around the current value so a phone held near 45° does not flip back and forth. Returns null when flat.
     */
    fun snap(angle: Int, current: Int? = null): Int? {
        if (angle < 0) return current
        val a = angle % 360
        if (current != null) {
            val d = minOf((a - current + 360) % 360, (current - a + 360) % 360)
            if (d <= 45 + 15) return current
        }
        return ((a + 45) / 90 % 4) * 90
    }

    /** tkhd/mvhd matrix (a b u c d v x y w) for a clockwise rotation, as written by Android's MPEG4Writer. */
    fun matrix(degrees: Int): IntArray {
        val one = 0x00010000
        val w = 0x40000000
        return when (((degrees % 360) + 360) % 360) {
            0 -> intArrayOf(one, 0, 0, 0, one, 0, 0, 0, w)
            90 -> intArrayOf(0, one, 0, -one, 0, 0, 0, 0, w)
            180 -> intArrayOf(-one, 0, 0, 0, -one, 0, 0, 0, w)
            270 -> intArrayOf(0, -one, 0, one, 0, 0, 0, 0, w)
            else -> throw IllegalArgumentException("rotation must be a multiple of 90, got $degrees")
        }
    }
}
