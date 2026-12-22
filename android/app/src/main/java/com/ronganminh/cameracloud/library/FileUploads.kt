package com.ronganminh.cameracloud.library

import com.ronganminh.cameracloud.core.ignoreErrors
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.net.toUri
import android.provider.OpenableColumns
import com.ronganminh.cameracloud.api.ApiClient
import com.ronganminh.cameracloud.api.CreateFileRequest
import com.ronganminh.cameracloud.media.FileChunkPlan
import com.ronganminh.cameracloud.store.LocalStore
import com.ronganminh.cameracloud.upload.UploadWorker
import com.ronganminh.cameracloud.upload.Uploader
import java.io.File
import java.util.UUID

/**
 * Queues photos/videos picked with the system Photo Picker: POST /api/v1/files, then one store row per chunk
 * (read straight from the picked Uri, no copy). The read grant is made persistable when Android allows it, so
 * WorkManager can continue after the app is closed.
 */
class FileUploads(
    private val context: Context,
    private val store: LocalStore,
    private val uploader: Uploader,
    private val api: () -> ApiClient,
    private val userId: () -> String?,
) {
    data class Picked(val name: String, val mime: String, val size: Long)

    fun describe(uri: Uri): Picked? {
        val resolver = context.contentResolver
        var name: String? = null
        var size = -1L
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                name = c.getString(0)
                if (!c.isNull(1)) size = c.getLong(1)
            }
        }
        if (size <= 0) size = resolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1
        if (size <= 0) return null
        val mime = resolver.getType(uri) ?: return null
        return Picked(name ?: "file", mime, size)
    }

    /** Throws ApiException when the server refuses (quota, size). */
    suspend fun add(uri: Uri, source: String = "manual") {
        val user = userId() ?: return
        val p = describe(uri) ?: error("unreadable")
        ignoreErrors { context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        val created = api().createFile(
            CreateFileRequest(name = p.name.take(255), contentType = p.mime.take(200), size = p.size,
                mediaType = if (p.mime.startsWith("video/")) "video" else "photo", source = source),
        )
        val chunks = FileChunkPlan.plan(p.size, created.chunkSize)
        val id = UUID.randomUUID().toString()
        val dir = File(context.filesDir, "files/$id").apply { mkdirs() }
        store.insertFile(
            LocalStore.Recording(id, if (source == "auto") "autofile" else "file", created.recording.id, user, "finishing", dir, System.currentTimeMillis(),
                null, null, null, null, null, chunks.size, null, false, false, p.name, p.mime, p.size, uri.toString(), null),
            chunks.map { c -> LocalStore.Segment(id, c.seq, null, c.length.toLong(), null, null, null, null, c.offset, "pending", 0, 0) },
        )
        uploader.kick()
        UploadWorker.schedule(context)
    }

    /** Cancels on the server (best effort) and forgets the local row; the original photo is not touched. */
    suspend fun cancel(rec: LocalStore.Recording) {
        rec.serverId?.let { id -> ignoreErrors { api().abort(id) } }
        rec.sourceUri?.let { s -> ignoreErrors { context.contentResolver.releasePersistableUriPermission(s.toUri(), Intent.FLAG_GRANT_READ_URI_PERMISSION) } }
        store.deleteRecording(rec.localId)
    }
}
