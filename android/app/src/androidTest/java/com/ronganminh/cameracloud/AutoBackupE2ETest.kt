package com.ronganminh.cameracloud

import android.Manifest
import android.content.ContentValues
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.provider.MediaStore
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import com.ronganminh.cameracloud.api.ApiException
import com.ronganminh.cameracloud.api.BackupSwitchRequest
import com.ronganminh.cameracloud.library.AutoBackup
import com.ronganminh.cameracloud.library.DeviceMedia
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Auto backup against the CI test server, on the emulator: photos put into the phone's MediaStore are found,
 * uploaded and tagged "auto" on the server; a second pass sends nothing twice; when the admin switches Auto backup
 * (and manual upload) off for the account, the app stops and the server refuses. The Upload tab has the single
 * "Choose photos and videos" button (no in-app library browser).
 */
@RunWith(AndroidJUnit4::class)
@SdkSuppress(minSdkVersion = 33)
class AutoBackupE2ETest {
    @get:Rule
    val rule = createAndroidComposeRule<MainActivity>()

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val args = InstrumentationRegistry.getArguments()
    private val app = instrumentation.targetContext.applicationContext as CloudCameraApp
    private val resolver = instrumentation.targetContext.contentResolver
    private val inserted = mutableListOf<Uri>()

    @Before
    fun grantPermissions() {
        val pkg = instrumentation.targetContext.packageName
        for (p in listOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO, Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO)) {
            instrumentation.uiAutomation.grantRuntimePermission(pkg, p)
        }
        app.autoBackup.enabled = false // the test drives the passes itself
        app.autoBackup.asked = true // don't show the first-run consent dialog
    }

    private fun insertImage(name: String, color: Int): Uri {
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, name)
            put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
            put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/CloudCameraE2E")
        }
        val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)!!
        val bmp = Bitmap.createBitmap(320, 240, Bitmap.Config.ARGB_8888).apply { eraseColor(color) }
        resolver.openOutputStream(uri)!!.use { bmp.compress(Bitmap.CompressFormat.JPEG, 90, it) }
        inserted += uri
        return uri
    }

    /** MediaStore fills in the size a moment after the write; Auto backup lists only complete items. */
    private fun waitForLibrary(names: List<String>) {
        val deadline = System.currentTimeMillis() + 20_000
        while (true) {
            val listed = DeviceMedia.query(app).map { it.name }.toSet()
            if (listed.containsAll(names)) return
            if (System.currentTimeMillis() > deadline) fail("MediaStore did not list $names (has ${listed.size} items)")
            Thread.sleep(250)
        }
    }

    @Test
    fun autoBackupUploadsTheLibraryAndAdminCanSwitchItOff() {
        val base = args.getString("ccBaseUrl")
        val adminUser = args.getString("ccUser")
        val adminPass = args.getString("ccPass")
        assumeTrue("no test server", !base.isNullOrBlank() && !adminUser.isNullOrBlank() && !adminPass.isNullOrBlank())
        val oldBase = app.settings.apiBaseUrl
        app.settings.apiBaseUrl = base!!
        val stamp = System.currentTimeMillis().toString(36)
        val username = "ab$stamp"
        val password = "pw-e2e-1234"
        try {
            runBlocking { app.auth.register(username, password) }
            val userId = app.auth.session.value!!.user.id
            assertEquals(DeviceMedia.Access.Full, DeviceMedia.access(app))

            val names = (1..3).map { "cc-auto-$stamp-$it.jpg" }
            names.forEachIndexed { i, n -> insertImage(n, Color.rgb(40 * i, 120, 200)) }
            waitForLibrary(names)

            // Pass 1: everything in the library goes up, tagged "auto".
            app.autoBackup.enabled = true
            assertEquals(AutoBackup.Pass.Done, runBlocking { app.autoBackup.runOnce(180_000) })
            assertTrue("uploads did not finish", runBlocking { app.uploader.drain(180_000) })
            // The server joins each file right after its finish (asynchronously): give it a moment.
            var mine = emptyList<com.ronganminh.cameracloud.api.RecordingDto>()
            val until = System.currentTimeMillis() + 60_000
            while (System.currentTimeMillis() < until) {
                mine = runBlocking { app.auth.api.recordings().recordings }.filter { it.originalName in names }
                if (mine.size == 3 && mine.all { it.status == "completed" }) break
                Thread.sleep(500)
            }
            assertEquals("3 photos on the server", 3, mine.size)
            val local = app.store.recordings(userId).joinToString("; ") { r ->
                "${r.displayName}=${r.status}/${r.error}/finishSent=${r.finishSent}/segs=" +
                    app.store.segments(r.localId).joinToString(",") { "${it.seq}:${it.state}:${it.attempts}" }
            }
            val diag = "local[$local] uploader=${app.uploader.state.value} server=" +
                mine.joinToString { "${it.originalName}:${it.status}:${it.segmentsVerified}/${it.segmentCount}" }
            mine.forEach {
                assertEquals("tagged auto: ${it.originalName} $diag", "auto", it.backupSource)
                assertEquals("completed: ${it.originalName} $diag", "completed", it.status)
            }

            // Pass 2: nothing is sent twice.
            assertEquals(AutoBackup.Pass.Done, runBlocking { app.autoBackup.runOnce(60_000) })
            val again = runBlocking { app.auth.api.recordings().recordings }.count { it.originalName in names }
            assertEquals("no duplicates", 3, again)

            // Upload tab: one button that asks for access then opens the picker; no in-app library browser.
            rule.onNodeWithTag("tab-Upload").performClick()
            rule.waitUntil(15_000) { rule.onAllNodesWithTag("pick").fetchSemanticsNodes().isNotEmpty() }
            assertTrue(rule.onAllNodesWithTag("browse").fetchSemanticsNodes().isEmpty())

            // The admin switches Auto backup and manual upload off for this account.
            runBlocking {
                app.auth.login(adminUser!!, adminPass!!)
                app.auth.api.setBackupSwitches(userId, BackupSwitchRequest(manualBackup = false, autoBackup = false))
                app.auth.clear()
                app.auth.login(username, password)
            }
            val me = runBlocking { app.auth.api.me() }
            assertFalse(me.backup.auto)
            assertFalse(me.backup.manual)
            val extra = insertImage("cc-auto-$stamp-4.jpg", Color.RED)
            waitForLibrary(listOf("cc-auto-$stamp-4.jpg"))
            assertEquals(AutoBackup.Pass.Stopped, runBlocking { app.autoBackup.runOnce(60_000) })
            assertTrue("reason shown: ${app.autoBackup.lastError}", app.autoBackup.lastError.orEmpty().contains("sao lưu tự động"))
            runBlocking {
                try {
                    app.files.add(extra)
                    fail("manual upload must be refused when switched off")
                } catch (e: ApiException.Http) {
                    assertEquals("BACKUP_DISABLED", e.code)
                }
            }
            val after = runBlocking { app.auth.api.recordings().recordings }.count { it.originalName?.startsWith("cc-auto-$stamp") == true }
            assertEquals("nothing new while switched off", 3, after)

            runBlocking { app.auth.deleteAccount() }
            app.store.deleteUser(userId)
        } finally {
            app.autoBackup.enabled = false
            for (u in inserted) {
                try { resolver.delete(u, null, null) } catch (_: Exception) { }
            }
            app.auth.clear()
            app.settings.apiBaseUrl = oldBase
        }
    }
}
