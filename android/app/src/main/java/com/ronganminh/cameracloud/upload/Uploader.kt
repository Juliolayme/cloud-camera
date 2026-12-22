package com.ronganminh.cameracloud.upload

import com.ronganminh.cameracloud.core.ignoreErrors
import android.content.Context
import androidx.core.net.toUri
import android.util.Log
import com.ronganminh.cameracloud.api.ApiClient
import com.ronganminh.cameracloud.api.ApiException
import com.ronganminh.cameracloud.api.FinishRequest
import com.ronganminh.cameracloud.api.RegisterSegmentRequest
import com.ronganminh.cameracloud.media.Backoff
import com.ronganminh.cameracloud.media.Throughput
import com.ronganminh.cameracloud.store.LocalStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.io.FileInputStream
import java.io.InputStream

/** What the HUD and the Library show about uploads. */
data class UploadState(
    val pendingSegments: Int = 0,
    val pendingBytes: Long = 0,
    val uploadedBytes: Long = 0,
    val mbps: Double? = null,
    val lastError: String? = null,
    /** Server said the storage quota is used up (413 QUOTA_EXCEEDED); its message, shown as is. */
    val quotaMessage: String? = null,
    val signedOut: Boolean = false,
)

/**
 * Uploads segments (recordings) and chunks (library files) from [LocalStore]:
 *   register (POST …/segments) → PUT bytes → confirm → verified (local copy deleted) → finish when stopped.
 * Runs as a loop in the app process while it is alive ([start]/[kick]) and as bounded passes from
 * WorkManager ([drain]) after the app left the foreground or was killed. One pass at a time (mutex).
 */
class Uploader(
    private val context: Context,
    private val store: LocalStore,
    private val api: () -> ApiClient,
    private val currentUser: () -> String?,
    private val parallel: Int = 2,
) {
    private val _state = MutableStateFlow(UploadState())
    val state: StateFlow<UploadState> = _state.asStateFlow()
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private val passLock = Mutex()
    private val throughput = Throughput()
    private var loop: Job? = null

    /** Called when the quota is exceeded (the recorder stops, like iOS). */
    var onQuotaExceeded: ((String) -> Unit)? = null

    fun start(scope: CoroutineScope) {
        if (loop?.isActive == true) return
        loop = scope.launch {
            while (true) {
                val more = runCatching { pass(deadline = Long.MAX_VALUE) }.getOrElse { e ->
                    Log.w(TAG, "upload pass failed: ${e.javaClass.simpleName}")
                    false
                }
                refreshCounts()
                // Wait for new work, or poll for retries that become due.
                withTimeoutOrNull(if (more) 500 else 5_000) { wake.receive() }
            }
        }
    }

    fun kick() {
        wake.trySend(Unit)
    }

    /** One bounded run for WorkManager. Returns true when nothing is left to do. */
    suspend fun drain(maxMillis: Long): Boolean {
        val deadline = System.currentTimeMillis() + maxMillis
        while (System.currentTimeMillis() < deadline) {
            val more = pass(deadline)
            refreshCounts()
            val user = currentUser() ?: return true
            if (!store.hasWork(user)) return true
            if (_state.value.signedOut) return false
            if (!more) delay(2_000)
        }
        return currentUser()?.let { !store.hasWork(it) } ?: true
    }

    fun refreshCounts() {
        val (n, bytes) = store.pendingStats()
        _state.update { it.copy(pendingSegments = n, pendingBytes = bytes, mbps = throughput.mbps(System.nanoTime())) }
    }

    fun clearQuotaMessage() = _state.update { it.copy(quotaMessage = null) }

    /** Uploads what is due and sends pending finishes. Returns true if it did something (more may follow). */
    private suspend fun pass(deadline: Long): Boolean = passLock.withLock {
        val user = currentUser() ?: return@withLock false
        _state.update { it.copy(signedOut = false) }
        var worked = false
        val due = store.dueSegments(user, System.currentTimeMillis(), 32)
        // Init segments first, then up to `parallel` at a time.
        coroutineScope {
            for (batch in due.chunked(parallel)) {
                if (System.currentTimeMillis() > deadline) break
                batch.map { seg -> launch { if (uploadSegment(seg)) worked = true } }.forEach { it.join() }
            }
        }
        for (rec in store.recordings(user).filter { it.status == "finishing" }) {
            if (finishIfReady(rec)) worked = true
        }
        worked || due.isNotEmpty()
    }

    private fun source(rec: LocalStore.Recording, seg: LocalStore.Segment): Pair<Long, () -> InputStream>? {
        if (rec.kind != "recording") {
            val uri = (rec.sourceUri ?: return null).toUri()
            val offset = seg.offset ?: 0L
            return seg.size to {
                val input = context.contentResolver.openInputStream(uri) ?: throw java.io.FileNotFoundException("source unavailable")
                var skip = offset
                while (skip > 0) {
                    val n = input.skip(skip)
                    if (n <= 0) throw java.io.EOFException("cannot seek in source")
                    skip -= n
                }
                input
            }
        }
        val f = File(seg.path ?: return null)
        if (!f.exists()) return null
        return f.length() to { FileInputStream(f) }
    }

    /** Returns true when the segment reached `verified`. */
    private suspend fun uploadSegment(seg: LocalStore.Segment): Boolean {
        val rec = store.recording(seg.localId) ?: return false
        val serverId = rec.serverId ?: return false
        val client = api()
        val src = source(rec, seg)
        if (src == null) {
            // The local file is gone (deleted by the system or the user): the recording becomes partial.
            Log.w(TAG, "segment ${seg.seq} of ${rec.localId} missing locally")
            store.markSegmentVerified(seg.localId, seg.seq) // nothing left to send for it
            store.updateRecording(rec.localId, android.content.ContentValues().apply { put("partial", 1) })
            return false
        }
        val (length, open) = src
        try {
            val reg = client.registerSegment(
                serverId,
                RegisterSegmentRequest(
                    seq = seg.seq,
                    kind = if (rec.kind == "recording" && seg.isInit) "init" else "media",
                    size = length,
                    durationMs = seg.durationMs?.takeIf { rec.kind == "recording" && !seg.isInit },
                    ptsStartMs = seg.ptsStartMs?.takeIf { rec.kind == "recording" && !seg.isInit },
                    ptsEndMs = seg.ptsEndMs?.takeIf { rec.kind == "recording" && !seg.isInit },
                    sha256 = seg.sha256,
                ),
            )
            if (reg.alreadyVerified != true) {
                val target = reg.upload ?: throw ApiException.Decoding(IllegalStateException("no upload target"))
                var last = 0L
                val etag = client.putBytes(target, length, open) { sent ->
                    throughput.add(System.nanoTime(), sent - last); last = sent
                }
                client.confirmSegment(serverId, seg.seq, etag)
            }
            seg.path?.let { File(it).delete() }
            store.markSegmentVerified(seg.localId, seg.seq)
            _state.update { it.copy(uploadedBytes = it.uploadedBytes + length, lastError = null, quotaMessage = null) }
            return true
        } catch (e: ApiException.Unauthenticated) {
            _state.update { it.copy(signedOut = true, lastError = e.code) }
            retryLater(seg, 60_000)
        } catch (e: ApiException.Http) {
            when {
                e.code == "QUOTA_EXCEEDED" -> {
                    _state.update { it.copy(quotaMessage = e.message, lastError = e.code) }
                    onQuotaExceeded?.invoke(e.message ?: e.code)
                    retryLater(seg, 60_000)
                }
                e.status == 404 || e.code == "BAD_STATE" || e.code == "DEVICE_MISMATCH" -> {
                    // The recording no longer accepts segments (deleted/aborted on the server, or another device).
                    store.setStatus(rec.localId, "failed", "${e.code}: ${e.message}")
                    _state.update { it.copy(lastError = e.code) }
                }
                e.status in 500..599 || e.status == 429 || e.code == "NOT_UPLOADED" || e.code == "SIZE_MISMATCH" || e.code == "STORAGE_FULL" ->
                    retryLater(seg)
                else -> {
                    store.setStatus(rec.localId, "failed", "${e.code}: ${e.message}")
                    _state.update { it.copy(lastError = e.code) }
                }
            }
        } catch (e: ApiException) {
            _state.update { it.copy(lastError = e.code) }
            retryLater(seg)
        } catch (e: java.io.IOException) {
            _state.update { it.copy(lastError = "NETWORK") }
            retryLater(seg)
        } catch (e: SecurityException) {
            // Library file whose read permission is gone.
            store.setStatus(rec.localId, "failed", "SOURCE_UNAVAILABLE")
        }
        return false
    }

    private fun retryLater(seg: LocalStore.Segment, minDelayMs: Long = 0) {
        val attempts = seg.attempts + 1
        store.markSegmentRetry(seg.localId, seg.seq, attempts, System.currentTimeMillis() + maxOf(minDelayMs, Backoff.delayMs(attempts)))
    }

    /** Stopped recording/file: send finish once; mark uploaded when the server has everything. */
    private suspend fun finishIfReady(rec: LocalStore.Recording): Boolean {
        val serverId = rec.serverId ?: return false
        val count = rec.segmentCount ?: return false
        val segs = store.segments(rec.localId)
        val pending = segs.count { it.state == "pending" }
        val client = api()
        try {
            if (count < 1) {
                // Nothing was recorded (killed before the first segment closed): drop it everywhere.
                ignoreErrors { client.abort(serverId) }
                store.deleteRecording(rec.localId)
                return true
            }
            if (!rec.finishSent) {
                // Partial only once everything that still exists locally is on the server (otherwise the server
                // would assemble immediately and miss segments that are still uploading). A file is finished only
                // after all its chunks are up: before its first chunk the server still has it as "created" and
                // refuses the finish.
                if ((rec.partial || rec.kind != "recording") && pending > 0) return false
                client.finish(serverId, FinishRequest(count, rec.durationMs?.takeIf { rec.kind == "recording" }, rec.partial.takeIf { it }))
                store.markFinishSent(rec.localId)
            }
            if (pending == 0) {
                store.setStatus(rec.localId, "uploaded")
                rec.dir.deleteRecursively()
                return true
            }
        } catch (e: ApiException.Http) {
            if (e.code == "BAD_STATE" && pending > 0) {
                // Not "already done": chunks are still waiting. Keep going; the next pass sends them first.
                _state.update { it.copy(lastError = e.code) }
            } else if (e.status == 404 || e.code == "BAD_STATE") {
                store.setStatus(rec.localId, if (e.code == "BAD_STATE") "uploaded" else "failed", "${e.code}: ${e.message}")
            } else {
                _state.update { it.copy(lastError = e.code) }
            }
        } catch (e: ApiException) {
            _state.update { it.copy(lastError = e.code) }
        }
        return false
    }

    private companion object {
        const val TAG = "Uploader"
    }
}
