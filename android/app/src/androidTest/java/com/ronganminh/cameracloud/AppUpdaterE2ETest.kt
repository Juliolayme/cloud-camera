package com.ronganminh.cameracloud

import androidx.core.content.FileProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.ronganminh.cameracloud.update.AppUpdater
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.security.MessageDigest

/**
 * Self-update against the CI test server, which publishes a fake build 999999 (run-android-e2e.mjs): the app sees
 * it as newer, downloads it, checks size + SHA-256 and can hand it to the installer (FileProvider URI); a manifest
 * whose checksum does not match is refused. (Installing itself needs a human tap, so it is not run here.)
 */
@RunWith(AndroidJUnit4::class)
class AppUpdaterE2ETest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val base = InstrumentationRegistry.getArguments().getString("ccBaseUrl")

    @Test
    fun findsDownloadsAndVerifiesANewerBuild() {
        assumeTrue("no test server", !base.isNullOrBlank())
        val updater = AppUpdater(context) { base!! }
        val v = runBlocking { updater.check() }
        assertNotNull("newer build offered", v)
        assertEquals(999999, v!!.versionCode)
        assertEquals("9.9.9-e2e", v.versionName)
        var last = 0f
        val file = runBlocking { updater.download(v) { last = it } }
        assertEquals(v.size, file.length())
        assertEquals(1f, last)
        val sha = MessageDigest.getInstance("SHA-256").digest(file.readBytes()).joinToString("") { "%02x".format(it) }
        assertEquals(v.sha256, sha)
        val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
        assertTrue(uri.toString().startsWith("content://"))

        // A tampered manifest (wrong checksum) is refused and nothing is kept.
        try {
            runBlocking { updater.download(v.copy(sha256 = "0".repeat(64))) {} }
            fail("checksum mismatch must be refused")
        } catch (_: java.io.IOException) { }
        assertTrue(file.parentFile!!.listFiles().isNullOrEmpty())

        // Same or older than the installed build: nothing offered.
        val none = AppUpdater(context) { "http://127.0.0.1:9" }
        assertNull(runBlocking { none.check() })
    }
}
