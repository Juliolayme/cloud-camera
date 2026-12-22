package com.ronganminh.cameracloud

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.ronganminh.cameracloud.recording.Recovery
import com.ronganminh.cameracloud.store.LocalStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** A recording left in `recording` by a killed process is stopped from its closed segments; the open one is dropped. */
@RunWith(AndroidJUnit4::class)
class RecoveryTest {
    @Test
    fun killedRecordingIsFinishedFromClosedSegments() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        ctx.deleteDatabase("recovery-test.db")
        val store = LocalStore(ctx, "recovery-test.db")
        val dir = File(ctx.cacheDir, "rec-test").apply { deleteRecursively(); mkdirs() }
        File(dir, "seg-00003.m4s.tmp").writeText("partial")
        store.insertRecording(LocalStore.Recording("r1", "recording", "srv1", "u1", "recording", dir, 1, 1920, 1080, 60, 90, "back",
            null, null, false, false, null, "video/mp4", null, null, null))
        for (seq in 0..2) store.insertSegment(LocalStore.Segment("r1", seq, File(dir, "s$seq").path, 10, null, if (seq == 0) null else 2000, null, null, null, "pending", 0, 0))
        store.insertRecording(LocalStore.Recording("r2", "recording", "srv2", "u1", "uploaded", dir, 2, null, null, null, null, null,
            1, 1, false, true, null, null, null, null, null))

        assertEquals(1, Recovery.run(store))
        val r = store.recording("r1")!!
        assertEquals("finishing", r.status)
        assertEquals(2, r.segmentCount)
        assertEquals(4000L, r.durationMs)
        assertFalse(r.partial)
        assertFalse(File(dir, "seg-00003.m4s.tmp").exists())
        assertEquals("uploaded", store.recording("r2")!!.status)
        assertTrue(store.hasWork("u1"))
        assertEquals(3, store.dueSegments("u1", Long.MAX_VALUE, 10).size)
        assertEquals(0, store.dueSegments("someone-else", Long.MAX_VALUE, 10).size)
        store.deleteRecording("r1")
        assertNull(store.recording("r1"))
        ctx.deleteDatabase("recovery-test.db")
    }
}
