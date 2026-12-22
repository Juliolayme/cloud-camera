package com.ronganminh.cameracloud.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ronganminh.cameracloud.CloudCameraApp
import com.ronganminh.cameracloud.ui.login.LoginScreen
import com.ronganminh.cameracloud.ui.main.MainScreen

/** Signed out → login; signed in → tabs. A refused refresh token clears the session and lands here again. */
@Composable
fun AppRoot(app: CloudCameraApp) {
    val session by app.auth.session.collectAsStateWithLifecycle()
    if (session == null) LoginScreen(app) else MainScreen(app)
}
