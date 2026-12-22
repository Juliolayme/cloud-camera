package com.ronganminh.cameracloud.ui.main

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
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import com.ronganminh.cameracloud.CloudCameraApp
import com.ronganminh.cameracloud.R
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
                Tab.Settings -> SettingsScreen(app)
                else -> Placeholder()
            }
        }
    }
}

@Composable
private fun Placeholder() {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Text(stringResource(R.string.coming_soon), color = MaterialTheme.colorScheme.secondary)
    }
}
