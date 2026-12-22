package com.ronganminh.cameracloud.ui.main

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudUpload
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.ui.res.stringResource
import com.ronganminh.cameracloud.CloudCameraApp
import com.ronganminh.cameracloud.R
import com.ronganminh.cameracloud.library.DeviceMedia
import com.ronganminh.cameracloud.upload.AutoBackupWorker
import kotlinx.coroutines.delay
import com.ronganminh.cameracloud.ui.settings.SettingsScreen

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
    var asked by rememberSaveable { mutableStateOf(false) }
    val launcher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        if (DeviceMedia.access(context) != DeviceMedia.Access.None) {
            AutoBackupWorker.schedule(context, app.autoBackup)
        }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(Unit) {
        if (asked || !app.autoBackup.enabled || DeviceMedia.access(context) != DeviceMedia.Access.None) return@LaunchedEffect
        // The Camera tab asks for camera/microphone on first launch; Android shows one request at a time, so
        // wait until the app has been in front, with no system dialog over it, for a moment.
        var calm = 0
        while (calm < 3) {
            delay(500)
            calm = if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) calm + 1 else 0
        }
        if (!app.autoBackup.enabled || DeviceMedia.access(context) != DeviceMedia.Access.None) return@LaunchedEffect
        asked = true
        launcher.launch(DeviceMedia.permissions())
    }
}
