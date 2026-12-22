package com.ronganminh.cameracloud

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.ronganminh.cameracloud.ui.AppRoot
import com.ronganminh.cameracloud.ui.theme.CloudCameraTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val app = application as CloudCameraApp
        setContent {
            CloudCameraTheme { AppRoot(app) }
        }
    }

    override fun onStop() {
        super.onStop()
        (application as CloudCameraApp).onBackground()
    }
}
