package com.ronganminh.cameracloud

import android.app.Application
import android.os.Build
import com.ronganminh.cameracloud.api.ApiClient
import com.ronganminh.cameracloud.auth.AuthRepository
import com.ronganminh.cameracloud.auth.KeystoreCipher
import com.ronganminh.cameracloud.auth.SessionStore
import com.ronganminh.cameracloud.core.AppSettings
import com.ronganminh.cameracloud.core.DeviceIdentity
import com.ronganminh.cameracloud.core.PrefsKeyValue

/** Manual dependency container (no DI framework). */
class CloudCameraApp : Application() {
    lateinit var settings: AppSettings
        private set
    lateinit var device: DeviceIdentity
        private set
    lateinit var auth: AuthRepository
        private set

    override fun onCreate() {
        super.onCreate()
        val prefs = PrefsKeyValue(this, "cloud-camera")
        settings = AppSettings(prefs)
        device = DeviceIdentity(prefs)
        val userAgent = "CloudCamera-Android/${BuildConfig.VERSION_NAME} (Android ${Build.VERSION.RELEASE})"
        auth = AuthRepository(SessionStore(PrefsKeyValue(this, "cloud-camera-session"), KeystoreCipher()), device) { tokens ->
            ApiClient(baseUrl = { settings.apiBaseUrl }, tokens = tokens, userAgent = userAgent)
        }
    }
}
