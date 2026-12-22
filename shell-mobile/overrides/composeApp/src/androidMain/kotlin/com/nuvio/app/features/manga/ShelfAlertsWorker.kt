package com.nuvio.app.features.manga

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

/**
 * The periodic new-chapter check for the phone's manga shelf.
 *
 * The check itself lives in the shell (`ShelfAlerts.java`), because the shelf,
 * the chapter list and the notification all belong to the in-process server;
 * this worker only asks it, over the same loopback address the app's addon
 * uses. Every six hours, and only with a network (the check is a no-op
 * offline anyway). WorkManager keeps one request under [NAME], so calling
 * [schedule] on every launch neither stacks nor resets the interval.
 */
class ShelfAlertsWorker(appContext: Context, params: WorkerParameters) :
    CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        return try {
            val conn = URL("$LOOPBACK/manga/alerts.json?check=1").openConnection() as HttpURLConnection
            try {
                conn.connectTimeout = 10_000
                conn.readTimeout = 15_000
                conn.responseCode
            } finally {
                conn.disconnect()
            }
            Result.success()
        } catch (e: Exception) {
            // The server may not be listening yet on a cold start: try later.
            Result.retry()
        }
    }

    companion object {
        private const val NAME = "sekai-shelf-alerts"
        private const val LOOPBACK = "http://127.0.0.1:8787"
        private const val EVERY_HOURS = 6L

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<ShelfAlertsWorker>(EVERY_HOURS, TimeUnit.HOURS)
                .setConstraints(
                    Constraints.Builder()
                        .setRequiredNetworkType(NetworkType.CONNECTED)
                        .build(),
                )
                .build()
            WorkManager.getInstance(context.applicationContext)
                .enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, request)
        }
    }
}
