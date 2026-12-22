package com.ronganminh.cameracloud.recording

import android.util.Log
import com.ronganminh.cameracloud.store.LocalStore

/**
 * Runs once when the app process starts. A recording still marked `recording` belongs to a process that died
 * (killed, crashed, phone rebooted) — the live recorder of this process has not started yet. Every segment it
 * closed is on disk and in the store; the one being written is incomplete and dropped. The recording is marked
 * stopped with the closed segments, so the Uploader sends them and calls finish (iOS RecoveryService).
 */
object Recovery {
    fun run(store: LocalStore): Int {
        var recovered = 0
        for (rec in store.recordings().filter { it.status == "recording" && it.kind == "recording" }) {
            rec.dir.listFiles()?.filter { it.name.endsWith(".tmp") }?.forEach { it.delete() }
            val media = store.segments(rec.localId).filter { !it.isInit }
            val count = media.maxOfOrNull { it.seq } ?: 0
            val duration = media.sumOf { it.durationMs ?: 0 }
            store.markStopped(rec.localId, count, duration, partial = false)
            Log.i("Recovery", "recording ${rec.localId}: $count segments recovered")
            recovered++
        }
        return recovered
    }
}
