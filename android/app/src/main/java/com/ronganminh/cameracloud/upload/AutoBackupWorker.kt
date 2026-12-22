package com.ronganminh.cameracloud.upload

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.ronganminh.cameracloud.CloudCameraApp
import com.ronganminh.cameracloud.library.AutoBackup
import java.util.concurrent.TimeUnit

/**
 * Runs [AutoBackup] passes: every ~15 minutes (Android's minimum, timing decided by the system) and right after
 * the user turns it on, only under the chosen constraints (Wi‑Fi / charging). Plain worker, no notification.
 */
class AutoBackupWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as CloudCameraApp
        if (app.auth.session.value == null) return Result.success()
        return when (app.autoBackup.runOnce(maxMillis = 8 * 60_000L)) {
            AutoBackup.Pass.More -> Result.retry()
            AutoBackup.Pass.Done, AutoBackup.Pass.Stopped -> Result.success()
        }
    }

    companion object {
        private const val PERIODIC = "auto-backup"
        private const val NOW = "auto-backup-now"

        private fun constraints(backup: AutoBackup) = Constraints.Builder()
            .setRequiredNetworkType(if (backup.wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
            .setRequiresCharging(backup.chargingOnly)
            .build()

        /** (Re)schedules with the current options; also starts one pass as soon as the constraints allow. */
        fun schedule(context: Context, backup: AutoBackup) {
            val wm = WorkManager.getInstance(context)
            if (!backup.enabled) { cancel(context); return }
            val periodic = PeriodicWorkRequestBuilder<AutoBackupWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints(backup))
                .build()
            wm.enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.UPDATE, periodic)
            val now = OneTimeWorkRequestBuilder<AutoBackupWorker>()
                .setConstraints(constraints(backup))
                .setBackoffCriteria(BackoffPolicy.LINEAR, 30, TimeUnit.SECONDS)
                .build()
            wm.enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, now)
        }

        fun cancel(context: Context) {
            val wm = WorkManager.getInstance(context)
            wm.cancelUniqueWork(PERIODIC)
            wm.cancelUniqueWork(NOW)
        }
    }
}
