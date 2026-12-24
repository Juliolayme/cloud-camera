package com.ronganminh.cameracloud

import android.Manifest
import android.graphics.Bitmap
import android.graphics.Color
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.core.content.FileProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.ronganminh.cameracloud.api.ApiException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * Against the e2e test server only (see run-android-e2e.mjs): self sign-up → a photo uploaded through the app's
 * FileUploads/Uploader (chunks + finish) and shown on the Upload tab → account deleted through the two-step
 * dialog in Settings → back on the login screen, local rows gone, and the server no longer accepts the login.
 */
@RunWith(AndroidJUnit4::class)
class AccountE2ETest {
    @get:Rule
    val rule = createAndroidComposeRule<MainActivity>()

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val args = InstrumentationRegistry.getArguments()
    private val app = instrumentation.targetContext.applicationContext as CloudCameraApp

    @Before
    fun grantPermissions() {
        // The Camera tab opens first; no permission dialog should cover the app during the test.
        val pkg = instrumentation.targetContext.packageName
        instrumentation.uiAutomation.grantRuntimePermission(pkg, Manifest.permission.CAMERA)
        instrumentation.uiAutomation.grantRuntimePermission(pkg, Manifest.permission.RECORD_AUDIO)
        // Debug builds start with auto backup on, which asks for the photo permission after sign-in.
        app.autoBackup.enabled = false
        app.autoBackup.asked = true
    }

    @Test
    fun signUpUploadAndDeleteAccount() {
        val base = args.getString("ccBaseUrl")
        assumeTrue("no test server", !base.isNullOrBlank())
        val oldBase = app.settings.apiBaseUrl
        app.settings.apiBaseUrl = base!!
        val username = "del" + System.currentTimeMillis().toString(36)
        val password = "pw-e2e-1234"
        try {
            runBlocking { app.auth.register(username, password) }
            val userId = app.auth.session.value!!.user.id

            val ctx = instrumentation.targetContext
            val file = File(ctx.cacheDir, "share/e2e-photo.jpg").apply { parentFile!!.mkdirs() }
            val bmp = Bitmap.createBitmap(640, 480, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.rgb(30, 120, 200)) }
            file.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 90, it) }
            val uri = FileProvider.getUriForFile(ctx, ctx.packageName + ".files", file)
            runBlocking {
                app.files.add(uri)
                assertTrue("upload did not finish", app.uploader.drain(90_000))
            }
            val row = app.store.recordings(userId).single()
            assertEquals("uploaded", row.status)

            rule.onNodeWithTag("tab-Upload").performClick()
            rule.waitUntil(15_000) { rule.onAllNodesWithText("e2e-photo.jpg").fetchSemanticsNodes().isNotEmpty() }

            rule.onNodeWithTag("tab-Settings").performClick()
            rule.onNodeWithTag("delete-account").performScrollTo().performClick()
            rule.onNodeWithTag("delete-continue").performClick()
            rule.onNodeWithTag("delete-username").performTextInput(username)
            rule.onNodeWithTag("delete-forever").performClick()
            rule.waitUntil(60_000) { app.auth.session.value == null }
            rule.waitUntil(15_000) { rule.onAllNodesWithTag("username").fetchSemanticsNodes().isNotEmpty() }
            rule.waitUntil(5_000) { app.store.recordings(userId).isEmpty() }

            runBlocking {
                try {
                    app.auth.login(username, password)
                    fail("login after account deletion must fail")
                } catch (e: ApiException.Http) {
                    assertEquals("BAD_CREDENTIALS", e.code)
                }
            }
        } finally {
            app.auth.clear()
            app.settings.apiBaseUrl = oldBase
        }
    }
}
