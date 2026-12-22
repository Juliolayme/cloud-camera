package com.ronganminh.cameracloud.core

import android.os.Build
import com.ronganminh.cameracloud.BuildConfig
import com.ronganminh.cameracloud.api.DeviceInfoDto
import com.ronganminh.cameracloud.auth.KeyValue
import java.util.UUID

/**
 * Opaque per-install device id (random UUID), never a hardware identifier. Reinstalling the app makes a new
 * device on the server, like a new phone.
 */
class DeviceIdentity(private val kv: KeyValue) {
    val deviceId: String
        get() = kv.getString(KEY) ?: UUID.randomUUID().toString().also { kv.putString(KEY, it) }

    fun info(): DeviceInfoDto = DeviceInfoDto(
        deviceId = deviceId,
        model = modelName().take(80),
        osVersion = "Android ${Build.VERSION.RELEASE.orEmpty()}".trim().take(40),
        appVersion = "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})".take(40),
        name = Build.MODEL.orEmpty().take(80).ifEmpty { null },
    )

    private companion object {
        const val KEY = "device.id"

        fun modelName(): String {
            val model = Build.MODEL.orEmpty()
            val maker = Build.MANUFACTURER.orEmpty().replaceFirstChar { it.uppercase() }
            return when {
                maker.isEmpty() || model.startsWith(maker, ignoreCase = true) -> model.ifEmpty { "Android" }
                else -> "$maker $model"
            }
        }
    }
}
