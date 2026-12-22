package com.ronganminh.cameracloud

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.ronganminh.cameracloud.api.ClientInfoDto
import com.ronganminh.cameracloud.api.CreateRecordingRequest
import com.ronganminh.cameracloud.camera.EncodedEvent
import com.ronganminh.cameracloud.camera.Muxer
import com.ronganminh.cameracloud.media.Rotation
import com.ronganminh.cameracloud.store.LocalStore
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID

/**
 * Runs only when tests/e2e/run-android-e2e.mjs passes a test server (instrumentation args ccBaseUrl, ccUser,
 * ccPass). Records 6 s of 1080p60 + AAC with this device's encoders through the app's Muxer, LocalStore and
 * Uploader (register → PUT → confirm → finish) against that server; the Node script then checks the server's
 * ffprobe verdict and the assembled file.
 */
@RunWith(AndroidJUnit4::class)
class AndroidSegmentsE2ETest {
    private val args = InstrumentationRegistry.getArguments()
    private val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as CloudCameraApp

    @Test
    fun recordsUploadsAndFinishes() = runBlocking {
        val base = args.getString("ccBaseUrl")
        assumeTrue("no test server", !base.isNullOrBlank())
        val oldBase = app.settings.apiBaseUrl
        app.settings.apiBaseUrl = base!!
        try {
            app.auth.login(args.getString("ccUser")!!, args.getString("ccPass")!!)
            val session = app.auth.session.value!!
            val (w, h, fps, seconds) = listOf(1920, 1080, 60, 6)
            val rotation = Rotation.recordingDegrees(sensorOrientation = 90, deviceDegrees = 0, frontFacing = false)
            assertEquals(90, rotation)
            val created = app.auth.api.createRecording(
                CreateRecordingRequest(w, h, fps.toDouble(), 8_000_000, true, clientInfo = ClientInfoDto(model = "android-e2e", codec = "h264")),
            )
            val segSec = created.segmentIntervalSec ?: 2
            val id = UUID.randomUUID().toString()
            val dir = File(app.filesDir, "recordings/$id").apply { mkdirs() }
            app.store.insertRecording(
                LocalStore.Recording(id, "recording", created.recording.id, session.user.id, "recording", dir, System.currentTimeMillis(),
                    w, h, fps, rotation, "back", null, null, false, false, null, "video/mp4", null, null, null),
            )
            var lastPts = 0L
            val muxer = Muxer(dir, w, h, fps, true, rotation, segSec * 1_000_000L,
                onSegment = { s ->
                    app.store.insertSegment(LocalStore.Segment(id, s.seq, s.file.absolutePath, s.size, s.sha256, s.durationMs, s.ptsStartMs, s.ptsEndMs, null, "pending", 0, 0))
                },
                onFrame = { lastPts = it },
                onError = { throw AssertionError("muxer failed", it) },
            )
            // Audio first (fast), then video: the muxer buffers until both configs are known, then interleaves by time.
            val events = ArrayList<EncodedEvent>()
            SyntheticEncoder.audio(seconds) { synchronized(events) { events.add(it) } }
            events.filterIsInstance<EncodedEvent.AudioConfig>().firstOrNull()?.let { muxer.post(it) }
            val audio = events.filterIsInstance<EncodedEvent.Audio>().iterator()
            SyntheticEncoder.video(w, h, fps, seconds, segSec, sink = { e ->
                if (e is EncodedEvent.Video) while (audio.hasNext()) { val a = audio.next(); muxer.post(a); if (a.ptsUs > e.ptsUs) break }
                muxer.post(e)
            })
            while (audio.hasNext()) muxer.post(audio.next())
            val count = muxer.finish()
            assertTrue("expected ≥3 media segments, got $count", count >= 3)
            app.store.markStopped(id, count, lastPts / 1000, partial = false)

            assertTrue("upload did not complete", app.uploader.drain(180_000))
            val rec = app.store.recording(id)!!
            assertEquals("uploaded", rec.status)
            assertTrue(app.store.segments(id).all { it.state == "verified" })
            assertTrue("local files deleted", !dir.exists())
            InstrumentationRegistry.getInstrumentation().sendStatus(0, android.os.Bundle().apply {
                putString("stream", "CC_E2E recording=${created.recording.id} segments=$count\n")
            })
            println("CC_E2E recording=${created.recording.id} segments=$count")
        } finally {
            app.auth.clear()
            app.settings.apiBaseUrl = oldBase
        }
    }
}
