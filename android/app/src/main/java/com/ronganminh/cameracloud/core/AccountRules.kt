package com.ronganminh.cameracloud.core

/** Same rules as the server (lib/shared/password-policy.ts) and the iOS LoginView. */
object AccountRules {
    const val MIN_PASSWORD = 4
    const val MAX_PASSWORD = 256
    private val USERNAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$")

    fun validUsername(name: String): Boolean = USERNAME.matches(name.trim())
    fun validPassword(password: String): Boolean = password.length in MIN_PASSWORD..MAX_PASSWORD
}
