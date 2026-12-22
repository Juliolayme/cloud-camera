package com.ronganminh.cameracloud.upload

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.ronganminh.cameracloud.CloudCameraApp
import java.util.concurrent.TimeUnit

/**
 * Continues uploads when the app is in the background or was killed: a plain (not foreground) worker that runs
 * up to ~9 minutes per pass and asks to be retried while work remains. No foreground service, no notification.
 */
class UploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as CloudCameraApp
        if (app.auth.session.value == null) return Result.success() // signed out: nothing may be sent
        val done = app.uploader.drain(maxMillis = 9 * 60_000L)
        return if (done) Result.success() else Result.retry()
    }

    companion object {
        private const val NAME = "uploads"

        fun schedule(context: Context) {
            val req = OneTimeWorkRequestBuilder<UploadWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.LINEAR, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(NAME, ExistingWorkPolicy.KEEP, req)
        }

        fun cancel(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(NAME)
        }
    }
}
