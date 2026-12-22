package com.ronganminh.cameracloud.ui

import java.text.DateFormat
import java.util.Date
import java.util.Locale

/** Byte sizes in decimal units (like iOS and the web: 1 GB = 10^9 B), durations and dates. */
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

    /** 0:07, 12:34, 1:02:03 */
    fun duration(ms: Long): String {
        val s = (ms + 500) / 1000
        val h = s / 3600
        val m = (s % 3600) / 60
        val sec = s % 60
        return if (h > 0) String.format(Locale.ROOT, "%d:%02d:%02d", h, m, sec) else String.format(Locale.ROOT, "%d:%02d", m, sec)
    }

    fun dateTime(epochMs: Long, locale: Locale = Locale.getDefault()): String =
        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, locale).format(Date(epochMs))

    /** Server timestamps are ISO-8601 (UTC); shown in local time. Unparseable values are shown as given. */
    fun isoDateTime(iso: String, locale: Locale = Locale.getDefault()): String =
        parseIso(iso)?.let { dateTime(it, locale) } ?: iso

    fun parseIso(iso: String): Long? = runCatching { java.time.Instant.parse(iso).toEpochMilli() }.getOrNull()
        ?: runCatching { java.time.OffsetDateTime.parse(iso).toInstant().toEpochMilli() }.getOrNull()
        ?: runCatching { java.time.LocalDateTime.parse(iso.replace(' ', 'T')).toInstant(java.time.ZoneOffset.UTC).toEpochMilli() }.getOrNull()
}
