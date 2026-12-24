package com.ronganminh.cameracloud.library

import android.content.Context
import com.ronganminh.cameracloud.api.ApiClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import java.io.File

/**
 * "Restore": download every finished file/recording of the signed-in account back onto this phone. Photos and
 * videos go to the gallery (Pictures/Movies › Cloud Camera); other files go to Download › Cloud Camera. Items
 * already restored on this phone (by server id, per user) are skipped so re-running is cheap. Foreground only:
 * it runs while the user watches the progress in Settings and can cancel.
 */
class Restore(
    private val context: Context,
    private val api: () -> ApiClient,
    private val userId: () -> String?,
) {
    data class Progress(val done: Int = 0, val total: Int = 0, val running: Boolean = false, val error: String? = null)

    private val mutex = Mutex()
    private val _progress = MutableStateFlow(Progress())
    val progress: StateFlow<Progress> = _progress

    private val downloadable = setOf("completed", "validating", "validated")

    private fun doneFile(user: String) = File(context.filesDir, "restore/$user.txt")
    private fun loadDone(user: String): MutableSet<String> {
        val f = doneFile(user)
        return if (f.exists()) f.readLines().filter { it.isNotBlank() }.toHashSet() else HashSet()
    }
    private fun markDone(user: String, id: String) {
        val f = doneFile(user); f.parentFile?.mkdirs(); f.appendText(id + "\n")
    }

    suspend fun run() {
        if (!mutex.tryLock()) return
        val user = userId() ?: run { mutex.unlock(); return }
        try {
            _progress.value = Progress(running = true)
            val recs = try {
                api().recordings().recordings.filter { it.status in downloadable && (it.fileSize ?: 0L) > 0L }
            } catch (e: CancellationException) { throw e
            } catch (e: Exception) { _progress.value = Progress(error = e.message ?: "error"); return }

            val done = loadDone(user)
            val todo = recs.filter { it.id !in done }
            _progress.value = Progress(done = recs.size - todo.size, total = recs.size, running = true)

            for (r in todo) {
                if (userId() != user) return
                val name = MediaExport.fileName(r.originalName, r.createdAt, r.mimeType)
                val mime = r.mimeType
                try {
                    val isMedia = mime == null || mime.startsWith("image/") || mime.startsWith("video/")
                    if (isMedia) MediaExport.saveToGallery(context, api(), r.id, mime, name) {}
                    else MediaExport.saveToDownloads(context, api(), r.id, mime, name) {}
                    markDone(user, r.id)
                } catch (e: CancellationException) { throw e
                } catch (_: Exception) { /* skip this one; a later run retries it */ }
                _progress.value = _progress.value.copy(done = _progress.value.done + 1)
            }
        } finally {
            _progress.value = _progress.value.copy(running = false)
            mutex.unlock()
        }
    }
}
