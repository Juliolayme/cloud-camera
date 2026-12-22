package com.ronganminh.cameracloud.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val Background = Color(0xFF0B1020)
val BackgroundTop = Color(0xFF121A33)
val RecordRed = Color(0xFFE5484D)

private val Scheme = darkColorScheme(
    primary = Color(0xFF6EA8FE),
    onPrimary = Color(0xFF0B1020),
    secondary = Color(0xFF9AA4BF),
    error = RecordRed,
    background = Background,
    surface = Color(0xFF121829),
    surfaceVariant = Color(0xFF1B2338),
    surfaceContainer = Color(0xFF151C30),
    onBackground = Color(0xFFE8ECF5),
    onSurface = Color(0xFFE8ECF5),
)

/** Dark theme only, like the iOS app (a camera app; the viewfinder reads best on dark UI). */
@Composable
fun CloudCameraTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = Scheme, content = content)
}
