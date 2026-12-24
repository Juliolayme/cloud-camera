package com.ronganminh.cameracloud

import android.app.Application
import android.os.Build
import com.ronganminh.cameracloud.api.ApiClient
import com.ronganminh.cameracloud.auth.AuthRepository
import com.ronganminh.cameracloud.auth.KeystoreCipher
import com.ronganminh.cameracloud.auth.SessionStore
import com.ronganminh.cameracloud.core.AppSettings
import com.ronganminh.cameracloud.core.DeviceIdentity
import com.ronganminh.cameracloud.core.PrefsKeyValue
import com.ronganminh.cameracloud.library.AutoBackup
import com.ronganminh.cameracloud.library.FileUploads
import com.ronganminh.cameracloud.library.MediaExport
import com.ronganminh.cameracloud.library.Restore
import com.ronganminh.cameracloud.recording.DeviceStats
import com.ronganminh.cameracloud.recording.RecordingController
import com.ronganminh.cameracloud.recording.Recovery
import com.ronganminh.cameracloud.store.LocalStore
import com.ronganminh.cameracloud.upload.AutoBackupWorker
import com.ronganminh.cameracloud.upload.UploadWorker
import com.ronganminh.cameracloud.upload.Uploader
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Manual dependency container (no DI framework). */
class CloudCameraApp : Application() {
    lateinit var settings: AppSettings
        private set
    lateinit var device: DeviceIdentity
        private set
    lateinit var auth: AuthRepository
        private set
    lateinit var store: LocalStore
        private set
    lateinit var uploader: Uploader
        private set
    lateinit var recorder: RecordingController
        private set
    lateinit var stats: DeviceStats
        private set
    lateinit var files: FileUploads
        private set
    lateinit var autoBackup: AutoBackup
    lateinit var restore: Restore
        private set

    /** Lives as long as the process; uploads and heartbeats run here. */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onCreate() {
        super.onCreate()
        val prefs = PrefsKeyValue(this, "cloud-camera")
        settings = AppSettings(prefs)
        device = DeviceIdentity(prefs)
        val userAgent = "CloudCamera-Android/${BuildConfig.VERSION_NAME} (Android ${Build.VERSION.RELEASE})"
        auth = AuthRepository(SessionStore(PrefsKeyValue(this, "cloud-camera-session"), KeystoreCipher()), device) { tokens ->
            ApiClient(baseUrl = { settings.apiBaseUrl }, tokens = tokens, userAgent = userAgent)
        }
        store = LocalStore(this)
        stats = DeviceStats(this)
        val currentUser = { auth.session.value?.user?.id }
        uploader = Uploader(this, store, { auth.api }, currentUser)
        recorder = RecordingController(filesDir, store, uploader, stats, { auth.api }, currentUser, scope)
        files = FileUploads(this, store, uploader, { auth.api }, currentUser)
        autoBackup = AutoBackup(this, prefs, store, files, currentUser)
        restore = Restore(this, { auth.api }, currentUser)
        uploader.onQuotaExceeded = { scope.launch { recorder.stop(RecordingController.MSG_QUOTA) } }
        scope.launch {
            MediaExport.cleanShared(this@CloudCameraApp)
            // Anything left by a process that died while recording is finished from its closed segments.
            Recovery.run(store)
            uploader.refreshCounts()
            uploader.start(scope)
            if (currentUser()?.let(store::hasWork) == true) UploadWorker.schedule(this@CloudCameraApp)
            if (autoBackup.enabled) AutoBackupWorker.schedule(this@CloudCameraApp, autoBackup)
        }
    }

    /** App left the foreground: let WorkManager continue the uploads if the process is stopped. */
    fun onBackground() {
        val user = auth.session.value?.user?.id ?: return
        scope.launch { if (store.hasWork(user)) UploadWorker.schedule(this@CloudCameraApp) }
    }
}
