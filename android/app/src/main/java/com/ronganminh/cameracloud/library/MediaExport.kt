package com.ronganminh.cameracloud.library

import com.ronganminh.cameracloud.core.ignoreErrors
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import com.ronganminh.cameracloud.api.ApiClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import kotlin.coroutines.coroutineContext

/**
 * "Save to gallery" and "Share…" for a recording or uploaded file: downloads it from the server (the token
 * never leaves the API host) and writes it to MediaStore (Movies/Pictures › Cloud Camera) or to a temporary
 * file shared through a FileProvider. Android 10+ needs no permission; 8–9 need WRITE_EXTERNAL_STORAGE.
 */
object MediaExport {
    const val ALBUM = "Cloud Camera"

    fun needsLegacyPermission(): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q

    suspend fun saveToGallery(context: Context, api: ApiClient, recordingId: String, mime: String?, name: String, onProgress: (Float) -> Unit): Uri =
        withContext(Dispatchers.IO) {
            val type = mime?.takeIf { it.isNotBlank() } ?: "video/mp4"
            val isImage = type.startsWith("image/")
            val resolver = context.contentResolver
            val collection = if (isImage) {
                if (Build.VERSION.SDK_INT >= 29) MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY) else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            } else {
                if (Build.VERSION.SDK_INT >= 29) MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY) else MediaStore.Video.Media.EXTERNAL_CONTENT_URI
            }
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, type)
                if (Build.VERSION.SDK_INT >= 29) {
                    put(MediaStore.MediaColumns.RELATIVE_PATH, (if (isImage) Environment.DIRECTORY_PICTURES else Environment.DIRECTORY_MOVIES) + "/" + ALBUM)
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                } else {
                    @Suppress("DEPRECATION")
                    val dir = File(Environment.getExternalStoragePublicDirectory(if (isImage) Environment.DIRECTORY_PICTURES else Environment.DIRECTORY_MOVIES), ALBUM)
                    dir.mkdirs()
                    @Suppress("DEPRECATION")
                    put(MediaStore.MediaColumns.DATA, File(dir, name).absolutePath)
                }
            }
            val uri = resolver.insert(collection, values) ?: error("gallery unavailable")
            try {
                resolver.openOutputStream(uri)!!.use { out -> fetch(api, recordingId, out, onProgress) }
                if (Build.VERSION.SDK_INT >= 29) resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
                uri
            } catch (t: Throwable) {
                ignoreErrors { resolver.delete(uri, null, null) }
                throw t
            }
        }

    /** Saves any non-media file (documents, zips, …) to Download › Cloud Camera. No permission on Android 10+. */
    suspend fun saveToDownloads(context: Context, api: ApiClient, recordingId: String, mime: String?, name: String, onProgress: (Float) -> Unit): Uri =
        withContext(Dispatchers.IO) {
            val type = mime?.takeIf { it.isNotBlank() } ?: "application/octet-stream"
            val resolver = context.contentResolver
            if (Build.VERSION.SDK_INT >= 29) {
                val collection = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                    put(MediaStore.MediaColumns.MIME_TYPE, type)
                    put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + ALBUM)
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val uri = resolver.insert(collection, values) ?: error("downloads unavailable")
                try {
                    resolver.openOutputStream(uri)!!.use { out -> fetch(api, recordingId, out, onProgress) }
                    resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
                    uri
                } catch (t: Throwable) { ignoreErrors { resolver.delete(uri, null, null) }; throw t }
            } else {
                @Suppress("DEPRECATION")
                val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), ALBUM).apply { mkdirs() }
                val file = File(dir, name)
                try { FileOutputStream(file).use { out -> fetch(api, recordingId, out, onProgress) } }
                catch (t: Throwable) { file.delete(); throw t }
                Uri.fromFile(file)
            }
        }

    /** Downloads to cache/share and returns a chooser intent; the file is removed at the next [cleanShared]. */
    suspend fun shareIntent(context: Context, api: ApiClient, recordingId: String, mime: String?, name: String, onProgress: (Float) -> Unit): Intent =
        withContext(Dispatchers.IO) {
            cleanShared(context)
            val dir = File(context.cacheDir, "share").apply { mkdirs() }
            val file = File(dir, name.replace(Regex("[^A-Za-z0-9._-]"), "_"))
            try {
                FileOutputStream(file).use { out -> fetch(api, recordingId, out, onProgress) }
            } catch (t: Throwable) {
                file.delete(); throw t
            }
            val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
            val send = Intent(Intent.ACTION_SEND).apply {
                type = mime ?: "video/mp4"
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            Intent.createChooser(send, null).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }

    fun cleanShared(context: Context) {
        File(context.cacheDir, "share").listFiles()?.forEach { it.delete() }
    }

    private suspend fun fetch(api: ApiClient, recordingId: String, out: OutputStream, onProgress: (Float) -> Unit) {
        val ctx = coroutineContext
        api.download("/api/recordings/$recordingId/download") { input, length, _ -> copy(input, out, length, onProgress) { ctx.ensureActive() } }
    }

    private fun copy(input: InputStream, out: OutputStream, length: Long, onProgress: (Float) -> Unit, check: () -> Unit) {
        val buf = ByteArray(256 * 1024)
        var done = 0L
        while (true) {
            check()
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            done += n
            if (length > 0) onProgress((done.toFloat() / length).coerceIn(0f, 1f))
        }
    }

    /** File name for a recording: "CloudCamera-2026-12-22-1530.mp4" or the original name of an uploaded file. */
    fun fileName(originalName: String?, createdAt: String, mime: String?): String {
        if (!originalName.isNullOrBlank()) return originalName
        val stamp = createdAt.take(16).replace("T", "-").replace(" ", "-").replace(":", "")
        val ext = when {
            mime == null || mime.contains("mp4") -> "mp4"
            mime.contains("quicktime") -> "mov"
            else -> mime.substringAfter('/').substringBefore(';')
        }
        return "CloudCamera-$stamp.$ext"
    }
}
