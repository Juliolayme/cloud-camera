package com.ronganminh.cameracloud.library

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.provider.MediaStore
import android.util.LruCache
import android.util.Size
import androidx.core.content.ContextCompat
import com.ronganminh.cameracloud.core.ignoreErrors

/**
 * Reads the phone's own photo/video library through MediaStore, for the in-app "phone library" browser.
 * Needs READ_MEDIA_IMAGES/VIDEO (Android 13+), READ_MEDIA_VISUAL_USER_SELECTED (Android 14+ "selected
 * photos only") or READ_EXTERNAL_STORAGE (Android 8–12). The app asks only when the user opens the browser;
 * the system Photo Picker remains the permission-free way to upload.
 */
object DeviceMedia {
    data class Item(val uri: Uri, val isVideo: Boolean, val name: String, val size: Long, val addedSec: Long)

    enum class Access { None, Partial, Full }

    /** What to request: on Android 14+ also the "selected photos" permission, so the user can choose either. */
    fun permissions(): Array<String> = when {
        Build.VERSION.SDK_INT >= 34 -> arrayOf(
            Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO,
            Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED,
        )
        Build.VERSION.SDK_INT >= 33 -> arrayOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO)
        else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    }

    /** Android 11+ "All files access" (MANAGE_EXTERNAL_STORAGE). Test builds use it to back up the whole
     *  library without the Android 14 "selected photos" cap. */
    fun isManager(): Boolean = Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager()

    /** True where All-files access can be requested (Android 11+). */
    fun canRequestAllFiles(): Boolean = Build.VERSION.SDK_INT >= 30

    /** Opens Settings › "Allow access to manage all files" for this app. */
    fun allFilesIntent(context: Context): Intent =
        Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + context.packageName))

    fun access(context: Context): Access {
        fun has(p: String) = ContextCompat.checkSelfPermission(context, p) == PackageManager.PERMISSION_GRANTED
        if (isManager()) return Access.Full   // All files access exposes the whole library
        return when {
            Build.VERSION.SDK_INT >= 33 && (has(Manifest.permission.READ_MEDIA_IMAGES) || has(Manifest.permission.READ_MEDIA_VIDEO)) -> Access.Full
            Build.VERSION.SDK_INT < 33 && has(Manifest.permission.READ_EXTERNAL_STORAGE) -> Access.Full
            Build.VERSION.SDK_INT >= 34 && has(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) -> Access.Partial
            else -> Access.None
        }
    }

    /** Newest first. With "all files access" this lists every file type (documents, downloads, …), not just
     *  the photo/video library; otherwise only what the media permission exposes. */
    fun query(context: Context, limit: Int = 5000): List<Item> {
        if (isManager()) return queryAllFiles(context, limit)
        val out = ArrayList<Item>()
        fun read(collection: Uri, isVideo: Boolean) {
            val cols = arrayOf(
                MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.DATE_ADDED,
            )
            ignoreErrors {
                context.contentResolver.query(collection, cols, "${MediaStore.MediaColumns.SIZE} > 0", null,
                    "${MediaStore.MediaColumns.DATE_ADDED} DESC")?.use { c ->
                    while (c.moveToNext() && out.size < limit * 2) {
                        val id = c.getLong(0)
                        out += Item(ContentUris.withAppendedId(collection, id), isVideo, c.getString(1) ?: "file",
                            c.getLong(2), c.getLong(3))
                    }
                }
            }
        }
        read(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, false)
        read(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true)
        return out.sortedByDescending { it.addedSec }.take(limit)
    }

    /** Every user file via MediaStore.Files (all types). Skips app-internal "Android/" paths and empty files. */
    private fun queryAllFiles(context: Context, limit: Int): List<Item> {
        val out = ArrayList<Item>()
        val collection = MediaStore.Files.getContentUri("external")
        val cols = arrayOf(
            MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.DATE_ADDED, MediaStore.MediaColumns.MIME_TYPE, MediaStore.MediaColumns.RELATIVE_PATH,
        )
        val sel = "${MediaStore.MediaColumns.SIZE} > 0" +
            if (Build.VERSION.SDK_INT >= 29) " AND ${MediaStore.MediaColumns.RELATIVE_PATH} NOT LIKE 'Android/%'" else ""
        ignoreErrors {
            context.contentResolver.query(collection, cols, sel, null, "${MediaStore.MediaColumns.DATE_ADDED} DESC")?.use { c ->
                val iName = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)
                val iSize = c.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
                val iDate = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_ADDED)
                val iMime = c.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE)
                while (c.moveToNext() && out.size < limit) {
                    val id = c.getLong(0)
                    val mime = c.getString(iMime) ?: ""
                    out += Item(ContentUris.withAppendedId(collection, id), mime.startsWith("video/"),
                        c.getString(iName) ?: "file", c.getLong(iSize), c.getLong(iDate))
                }
            }
        }
        return out
    }

    private val cache = object : LruCache<String, Bitmap>(24 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }

    /** Small square-ish thumbnail; call off the main thread. */
    fun thumbnail(context: Context, item: Item, px: Int = 256): Bitmap? {
        val key = item.uri.toString()
        cache.get(key)?.let { return it }
        val bmp = try {
            if (Build.VERSION.SDK_INT >= 29) {
                context.contentResolver.loadThumbnail(item.uri, Size(px, px), null)
            } else {
                legacyThumbnail(context, item)
            }
        } catch (_: Exception) { null }
        bmp?.let { cache.put(key, it) }
        return bmp
    }

    @Suppress("DEPRECATION")
    private fun legacyThumbnail(context: Context, item: Item): Bitmap? {
        val id = ContentUris.parseId(item.uri)
        return if (item.isVideo) {
            MediaStore.Video.Thumbnails.getThumbnail(context.contentResolver, id, MediaStore.Video.Thumbnails.MINI_KIND, null)
        } else {
            MediaStore.Images.Thumbnails.getThumbnail(context.contentResolver, id, MediaStore.Images.Thumbnails.MINI_KIND, null)
        }
    }
}
