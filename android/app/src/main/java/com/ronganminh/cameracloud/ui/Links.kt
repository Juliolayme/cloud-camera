package com.ronganminh.cameracloud.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.core.net.toUri

/** Public pages of the server (/privacy, /terms, /support), opened in the browser. */
fun openServerPage(context: Context, baseUrl: String, path: String) {
    val uri = (baseUrl.trimEnd('/') + path).toUri()
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: ActivityNotFoundException) {
        // No browser installed: nothing sensible to do.
    }
}
