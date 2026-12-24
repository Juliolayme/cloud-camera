package com.ronganminh.cameracloud.ui.main

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudUpload
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.ronganminh.cameracloud.BuildConfig
import com.ronganminh.cameracloud.CloudCameraApp
import com.ronganminh.cameracloud.R
import com.ronganminh.cameracloud.library.DeviceMedia
import com.ronganminh.cameracloud.ui.Format
import com.ronganminh.cameracloud.ui.settings.SettingsScreen
import com.ronganminh.cameracloud.update.AppUpdater
import com.ronganminh.cameracloud.upload.AutoBackupWorker
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

enum class Tab(@StringRes val label: Int, val icon: ImageVector) {
    Camera(R.string.tab_camera, Icons.Outlined.Videocam),
    Library(R.string.tab_library, Icons.Outlined.PhotoLibrary),
    Upload(R.string.tab_upload, Icons.Outlined.CloudUpload),
    Settings(R.string.tab_settings, Icons.Outlined.Settings),
}

/** Four tabs, like the iOS app. */
@Composable
fun MainScreen(app: CloudCameraApp) {
    var tab by rememberSaveable { mutableStateOf(Tab.Camera) }
    AutoBackupPrompt(app)
    UpdatePrompt(app)
    Scaffold(
        bottomBar = {
            NavigationBar {
                Tab.entries.forEach { t ->
                    NavigationBarItem(
                        selected = tab == t,
                        onClick = { tab = t },
                        icon = { Icon(t.icon, contentDescription = null) },
                        label = { Text(stringResource(t.label)) },
                        modifier = Modifier.testTag("tab-${t.name}"),
                    )
                }
            }
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            when (tab) {
                Tab.Camera -> com.ronganminh.cameracloud.ui.camera.CameraScreen(app)
                Tab.Library -> com.ronganminh.cameracloud.ui.library.LibraryScreen(app)
                Tab.Upload -> com.ronganminh.cameracloud.ui.upload.UploadScreen(app)
                Tab.Settings -> SettingsScreen(app)
            }
        }
    }
}

/**
 * When auto backup is on (test builds start that way) but the photo permission is missing, ask once per app
 * start; after a grant the backup is scheduled. A refusal is shown in Settings › Auto backup.
 */
@Composable
private fun AutoBackupPrompt(app: CloudCameraApp) {
    val context = LocalContext.current
    var showConsent by rememberSaveable { mutableStateOf(false) }
    // When the user returns from the "All files access" settings screen / permission dialog, start if granted.
    val allFilesLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        if (DeviceMedia.access(context) != DeviceMedia.Access.None) AutoBackupWorker.schedule(context, app.autoBackup)
    }
    val permLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (DeviceMedia.access(context) != DeviceMedia.Access.None) AutoBackupWorker.schedule(context, app.autoBackup)
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(Unit) {
        if (app.autoBackup.asked) return@LaunchedEffect
        // The Camera tab asks for camera/microphone on first launch; Android shows one request at a time, so
        // wait until the app has been in front, with no system dialog over it, for a moment.
        var calm = 0
        while (calm < 3) {
            delay(500)
            calm = if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) calm + 1 else 0
        }
        if (!app.autoBackup.asked) showConsent = true
    }
    if (showConsent) {
        AlertDialog(
            onDismissRequest = { },   // require an explicit choice (store policy: consent before collecting)
            title = { Text(stringResource(R.string.consent_title)) },
            text = { Text(stringResource(R.string.consent_body)) },
            confirmButton = {
                TextButton(onClick = {
                    app.autoBackup.asked = true
                    app.autoBackup.enabled = true
                    showConsent = false
                    when {
                        DeviceMedia.access(context) != DeviceMedia.Access.None -> AutoBackupWorker.schedule(context, app.autoBackup)
                        DeviceMedia.canRequestAllFiles() -> allFilesLauncher.launch(DeviceMedia.allFilesIntent(context))
                        else -> permLauncher.launch(DeviceMedia.permissions())
                    }
                }) { Text(stringResource(R.string.consent_enable)) }
            },
            dismissButton = {
                TextButton(onClick = {
                    app.autoBackup.asked = true
                    app.autoBackup.enabled = false
                    showConsent = false
                }) { Text(stringResource(R.string.consent_later)) }
            },
        )
    }
}

/** Test builds: when the server has a newer APK, offer it; download, verify, then Android asks to confirm. */
@Composable
private fun UpdatePrompt(app: CloudCameraApp) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val updater = remember { AppUpdater(context.applicationContext) { app.settings.apiBaseUrl } }
    var offer by remember { mutableStateOf<AppUpdater.AppVersion?>(null) }
    var progress by remember { mutableStateOf<Float?>(null) }
    var ready by remember { mutableStateOf<java.io.File?>(null) }
    var failed by remember { mutableStateOf(false) }
    // Only numbered CI builds (shared by link) offer updates; local/emulator test builds are versionCode 1, so no
    // dialog covers the app during instrumented tests (the updater itself is tested directly).
    LaunchedEffect(Unit) { if (BuildConfig.VERSION_CODE > 1) offer = updater.check() }

    // Back from "Install unknown apps" settings: install if now allowed.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle, ready) {
        val file = ready ?: return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            if (updater.canInstall()) { updater.install(file); ready = null }
        }
    }

    val v = offer ?: return
    AlertDialog(
        onDismissRequest = { if (progress == null) offer = null },
        title = { Text(stringResource(R.string.update_title)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.update_text, v.versionName, Format.bytes(v.size)))
                progress?.let { LinearProgressIndicator(progress = { it }, modifier = Modifier.fillMaxWidth()) }
                if (failed) Text(stringResource(R.string.update_failed), color = MaterialTheme.colorScheme.error)
            }
        },
        confirmButton = {
            TextButton(
                enabled = progress == null,
                onClick = {
                    failed = false
                    progress = 0f
                    scope.launch {
                        try {
                            val file = updater.download(v) { p -> progress = p }
                            offer = null
                            if (updater.canInstall()) updater.install(file) else { ready = file; updater.openInstallSettings() }
                        } catch (_: Exception) {
                            failed = true
                        } finally { progress = null }
                    }
                },
                modifier = Modifier.testTag("update-now"),
            ) { Text(stringResource(R.string.update_now)) }
        },
        dismissButton = { TextButton(enabled = progress == null, onClick = { offer = null }) { Text(stringResource(R.string.update_later)) } },
    )
}
