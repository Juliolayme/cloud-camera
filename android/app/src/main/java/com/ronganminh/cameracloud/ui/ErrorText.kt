package com.ronganminh.cameracloud.ui

import android.content.Context
import androidx.annotation.StringRes
import com.ronganminh.cameracloud.R
import com.ronganminh.cameracloud.api.ApiException

/** Localized text for a failed API call. Unknown server codes show the server's own message plus the code. */
object ErrorText {
    @StringRes
    fun resFor(code: String): Int? = when (code) {
        "BAD_CREDENTIALS" -> R.string.err_bad_credentials
        "USERNAME_TAKEN" -> R.string.err_username_taken
        "BAD_USERNAME" -> R.string.err_bad_username
        "WEAK_PASSWORD" -> R.string.err_weak_password
        "RATE_LIMITED" -> R.string.err_rate_limited
        "REGISTRATION_CLOSED" -> R.string.err_registration_closed
        "DEVICE_REVOKED" -> R.string.err_device_revoked
        "DEVICE_OWNED" -> R.string.err_device_owned
        "STORAGE_FULL" -> R.string.err_storage_full
        "QUOTA_EXCEEDED" -> R.string.err_quota_exceeded
        "TOO_MANY_ACTIVE" -> R.string.err_too_many_active
        "LAST_ADMIN" -> R.string.err_last_admin
        "NETWORK" -> R.string.err_network
        "BAD_RESPONSE" -> R.string.err_bad_response
        "UNAUTHENTICATED" -> R.string.err_unauthenticated
        else -> null
    }

    fun of(context: Context, error: Throwable): String {
        val code = (error as? ApiException)?.code ?: return error.message ?: error.javaClass.simpleName
        return resFor(code)?.let(context::getString)
            ?: context.getString(R.string.err_generic, error.message ?: code, code)
    }
}
