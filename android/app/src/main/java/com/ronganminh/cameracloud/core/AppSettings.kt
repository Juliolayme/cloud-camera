package com.ronganminh.cameracloud.core

import com.ronganminh.cameracloud.BuildConfig
import com.ronganminh.cameracloud.auth.KeyValue

/** User-adjustable settings (non-secret). */
class AppSettings(private val kv: KeyValue) {
    var apiBaseUrl: String
        get() = kv.getString(API_BASE_URL)?.takeIf { it.isNotBlank() } ?: BuildConfig.DEFAULT_API_BASE_URL
        set(value) = kv.putString(API_BASE_URL, value.trim().trimEnd('/').ifBlank { null })

    private companion object {
        const val API_BASE_URL = "api.baseUrl"
    }
}
