package com.ronganminh.cameracloud.ui

import java.util.Locale

/** Byte sizes in decimal units (like iOS and the web: 1 GB = 10^9 B). */
object Format {
    fun bytes(n: Long, locale: Locale = Locale.getDefault()): String {
        if (n < 1000) return "$n B"
        val units = listOf("KB", "MB", "GB", "TB")
        var v = n.toDouble() / 1000
        var i = 0
        while (v >= 1000 && i < units.lastIndex) { v /= 1000; i++ }
        val pattern = if (v >= 100) "%.0f %s" else "%.1f %s"
        return String.format(locale, pattern, v, units[i])
    }
}
