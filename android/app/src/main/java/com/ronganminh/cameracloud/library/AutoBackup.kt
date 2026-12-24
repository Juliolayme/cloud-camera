package com.ronganminh.cameracloud.library

import android.content.Context
import com.ronganminh.cameracloud.api.ApiException
import com.ronganminh.cameracloud.auth.KeyValue
import com.ronganminh.cameracloud.store.LocalStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import java.io.File

/**
 * Opt-in automatic backup of the phone's photo/video library (Settings › Auto backup). Off by default; turning
 * it on asks for the media permission. Each pass lists MediaStore, skips what this phone already added for the
 * signed-in user, and feeds the rest to [FileUploads] a few at a time, so the server never holds hundreds of
 * open uploads. The originals are never changed or deleted. Runs from [AutoBackupWorker] (WorkManager).
 */
class AutoBackup(
    private val context: Context,
    private val kv: KeyValue,
    private val store: LocalStore,
    private val files: FileUploads,
    private val userId: () -> String?,
) {
    data class Status(val total: Int = 0, val added: Int = 0, val running: Boolean = false, val error: String? = null)

    enum class Pass { Done, More, Stopped }

    private val mutex = Mutex()
    private val _status = MutableStateFlow(Status())
    val status: StateFlow<Status> = _status

    /** Always on once the photo permission is granted; there is no user switch (the admin can disable it per
     *  account, and tests set this false). */
    // Off until the user agrees on the first-run consent screen (store policy: disclose and get consent before
    // collecting photos). The admin can still disable it per account.
    var enabled: Boolean
        get() = kv.getString(ENABLED) == "1"
        set(v) = kv.putString(ENABLED, if (v) "1" else "0")
    // Whether the consent screen has been shown (so it is not shown again).
    var asked: Boolean
        get() = kv.getString(ASKED) == "1"
        set(v) = kv.putString(ASKED, if (v) "1" else "0")
    var wifiOnly: Boolean
        get() = kv.getString(WIFI_ONLY) != "0"
        set(v) = kv.putString(WIFI_ONLY, if (v) null else "0")
    var chargingOnly: Boolean
        get() = kv.getString(CHARGING_ONLY) != "0"
        set(v) = kv.putString(CHARGING_ONLY, if (v) null else "0")
    var lastError: String?
        get() = kv.getString(LAST_ERROR)
        private set(v) = kv.putString(LAST_ERROR, v)

    private fun doneFile(user: String) = File(context.filesDir, "autobackup/$user.txt")

    private fun loadDone(user: String): MutableSet<String> {
        val f = doneFile(user)
        val set = if (f.exists()) f.readLines().filter { it.isNotBlank() }.toHashSet() else HashSet()
        store.recordings(user).filter { it.kind != "recording" }.mapNotNullTo(set) { it.sourceUri }
        return set
    }

    private fun markDone(user: String, uri: String) {
        val f = doneFile(user)
        f.parentFile?.mkdirs()
        f.appendText(uri + "\n")
    }

    /** Recomputes the counters shown in Settings (lists MediaStore: call off the main thread). */
    fun refresh() {
        val user = userId() ?: return
        if (DeviceMedia.access(context) == DeviceMedia.Access.None) {
            _status.value = _status.value.copy(total = 0, added = 0, error = lastError)
            return
        }
        val items = DeviceMedia.query(context, limit = MAX_ITEMS)
        val done = loadDone(user)
        _status.value = _status.value.copy(total = items.size, added = items.count { it.uri.toString() in done }, error = lastError)
    }

    /**
     * One pass of at most [maxMillis]. [Pass.More] when items remain (network dropped or time ran out),
     * [Pass.Stopped] when it must not continue (off, signed out, no permission, quota full).
     */
    suspend fun runOnce(maxMillis: Long): Pass {
        mutex.lock()
        try { return pass(maxMillis) } finally { mutex.unlock() }
    }

    private suspend fun pass(maxMillis: Long): Pass {
        val user = userId() ?: return Pass.Stopped
        if (!enabled) return Pass.Stopped
        if (DeviceMedia.access(context) == DeviceMedia.Access.None) { lastError = ERR_PERMISSION; refresh(); return Pass.Stopped }
        val deadline = System.currentTimeMillis() + maxMillis
        _status.value = _status.value.copy(running = true)
        try {
            val items = DeviceMedia.query(context, limit = MAX_ITEMS)
            val done = loadDone(user)
            val queue = ArrayDeque(items.filter { it.uri.toString() !in done })
            lastError = null
            _status.value = Status(total = items.size, added = items.size - queue.size, running = true)
            while (queue.isNotEmpty()) {
                if (!enabled || userId() != user) return Pass.Stopped
                if (System.currentTimeMillis() > deadline) return Pass.More
                val inFlight = store.recordings(user).count { it.kind != "recording" && it.status == "finishing" }
                if (inFlight >= MAX_IN_FLIGHT) { delay(3_000); continue }
                val item = queue.removeFirst()
                val key = item.uri.toString()
                try {
                    files.add(item.uri, source = "auto")
                    markDone(user, key)
                } catch (e: ApiException.Http) {
                    // Quota full, or the admin switched Auto backup off for this account: stop until things change.
                    if (e.code == "QUOTA_EXCEEDED" || e.status == 403) { lastError = e.message ?: e.code; queue.addFirst(item); return Pass.Stopped }
                    if (e.status in 400..499 && e.status != 401 && e.status != 429) markDone(user, key) // refused for good (type, size): skip
                    else return Pass.More
                } catch (_: ApiException.Unauthenticated) {
                    return Pass.Stopped
                } catch (_: ApiException) {
                    return Pass.More // network/decoding: try again on the next pass
                } catch (e: CancellationException) {
                    throw e // worker stopped: leave the item for the next pass
                } catch (_: Exception) {
                    markDone(user, key) // unreadable item (deleted meanwhile, cloud-only): skip
                }
                _status.value = _status.value.copy(added = _status.value.added + 1)
            }
            return Pass.Done
        } finally {
            _status.value = _status.value.copy(running = false, error = lastError)
        }
    }

    companion object {
        private const val ENABLED = "autoBackup.enabled"
        private const val ASKED = "autoBackup.asked"
        const val ERR_PERMISSION = "permission"
        private const val MAX_ITEMS = 100_000
        private const val MAX_IN_FLIGHT = 4
        private const val WIFI_ONLY = "autoBackup.wifiOnly"
        private const val CHARGING_ONLY = "autoBackup.chargingOnly"
        private const val LAST_ERROR = "autoBackup.lastError"
    }
}
