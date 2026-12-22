package com.ronganminh.cameracloud.update

import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import com.ronganminh.cameracloud.BuildConfig
import com.ronganminh.cameracloud.api.ApiJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.security.MessageDigest

/**
 * Self-update for test builds shared by link (BuildConfig.SELF_UPDATE; release builds update through Play).
 * On start the app asks <server>/download/android/version; when it lists a higher versionCode the APK is
 * downloaded, checked against its size and SHA-256, and handed to Android's installer, which asks the user to
 * confirm once. Android only accepts it when it is signed with the same key (the fixed test key from CI).
 */
class AppUpdater(private val context: Context, private val baseUrl: () -> String) {
    @Serializable
    data class AppVersion(val versionCode: Int, val versionName: String, val sha256: String, val size: Long, val url: String)

    private fun resolve(pathOrUrl: String) = URI(baseUrl().trimEnd('/') + "/").resolve(pathOrUrl).toURL()

    /** The newer build on the server, or null (up to date, none published, offline, or a release build). */
    suspend fun check(): AppVersion? = withContext(Dispatchers.IO) {
        if (!BuildConfig.SELF_UPDATE) return@withContext null
        try {
            val c = resolve("/download/android/version").openConnection() as HttpURLConnection
            c.connectTimeout = 10_000; c.readTimeout = 10_000
            try {
                if (c.responseCode != 200) return@withContext null
                val v = ApiJson.decodeFromString(AppVersion.serializer(), c.inputStream.bufferedReader().readText())
                v.takeIf { it.versionCode > BuildConfig.VERSION_CODE }
            } finally { c.disconnect() }
        } catch (_: Exception) { null }
    }

    /** Downloads into the app cache and verifies size + SHA-256; throws on any mismatch. */
    suspend fun download(v: AppVersion, onProgress: (Float) -> Unit): File = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "update").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        val file = File(dir, "cloud-camera-${v.versionCode}.apk")
        val c = resolve(v.url).openConnection() as HttpURLConnection
        c.connectTimeout = 15_000; c.readTimeout = 30_000
        try {
            if (c.responseCode != 200) throw IOException("HTTP ${c.responseCode}")
            val md = MessageDigest.getInstance("SHA-256")
            var done = 0L
            c.inputStream.use { input ->
                file.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n); md.update(buf, 0, n); done += n
                        onProgress((done.toFloat() / v.size).coerceIn(0f, 1f))
                    }
                }
            }
            val sha = md.digest().joinToString("") { "%02x".format(it) }
            if (done != v.size || !sha.equals(v.sha256, ignoreCase = true)) {
                file.delete()
                throw IOException("download check failed")
            }
            file
        } finally { c.disconnect() }
    }

    /** Android 8+: the user must allow this app to install updates once (Settings › Install unknown apps). */
    fun canInstall(): Boolean = context.packageManager.canRequestPackageInstalls()

    fun openInstallSettings() {
        context.startActivity(
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:${context.packageName}".toUri())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }

    /** Opens Android's installer for the verified APK; Android asks the user to confirm the update. */
    fun install(file: File) {
        val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
        context.startActivity(
            Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }
}
