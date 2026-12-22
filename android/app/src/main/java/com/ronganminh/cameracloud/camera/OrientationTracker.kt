package com.ronganminh.cameracloud.camera

import android.content.Context
import android.view.OrientationEventListener
import com.ronganminh.cameracloud.media.Rotation

/**
 * Physical orientation of the phone (clockwise 0/90/180/270) from the accelerometer, independent of the UI,
 * which stays portrait. Read when recording starts to decide the video's rotation.
 */
class OrientationTracker(context: Context) {
    @Volatile var degrees: Int = 0
        private set

    private val listener = object : OrientationEventListener(context) {
        override fun onOrientationChanged(orientation: Int) {
            Rotation.snap(orientation, degrees)?.let { degrees = it }
        }
    }

    fun start() { if (listener.canDetectOrientation()) listener.enable() }
    fun stop() = listener.disable()
}
