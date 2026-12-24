package io.github.zero020.drop

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import android.widget.Toast
import org.json.JSONObject
import kotlin.concurrent.thread

/** Keeps DROP going while it downloads and converts, shows how far it is, and puts what is done into the Downloads folder. */
class DownloadService : Service() {
    private var watching = false
    private var newest = 0
    private val notes by lazy { getSystemService(NotificationManager::class.java) }

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, id: Int): Int {
        newest = id
        notes.createNotificationChannel(NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_LOW))
        startForeground(1, progress("Starting", null), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        if (intent?.action == CANCEL) thread { cancelAll() }
        if (!watching) { watching = true; thread(name = "downloads") { watch() } }
        return START_NOT_STICKY
    }

    /** Android allows this kind of work for six hours a day. */
    override fun onTimeout(id: Int, type: Int) = stopSelf()

    private fun watch() {
        val awake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "drop:downloads").apply { setReferenceCounted(false) }
        val kept = prefs(this)
        var quiet = 0
        var shown = "" to 0L
        var doing = ""
        while (true) {
            awake.acquire(60_000)
            var active = 0
            var percent = 0.0
            var title = ""
            val jobs = runCatching { Engine.json("/api/jobs").getJSONArray("jobs") }.getOrNull()
            for (i in 0 until (jobs?.length() ?: 0)) {
                val job = jobs!!.getJSONObject(i)
                val id = job.getString("id")
                when (job.getString("status")) {
                    "queued", "running" -> { active++; title = job.optString("title"); percent += job.optJSONObject("progress")?.optDouble("percent", 0.0) ?: 0.0 }
                    "done" -> if (kept.getStringSet(WAITING, emptySet())!!.contains(id)) { save(job); forget(this, id) }
                    "failed" -> if (kept.getStringSet(WAITING, emptySet())!!.contains(id)) {
                        forget(this, id)
                        if (!MainActivity.visible) tell("Not done: ${job.optString("title")}", job.optString("error_message"), null) // in DROP itself the queue says so
                    }
                    else -> forget(this, id)
                }
            }
            if (jobs == null && doing.isNotEmpty() && !Engine.alive) tell("DROP was stopped", "Not done: $doing. Open DROP to try again.", null)
            if (jobs != null || !Engine.alive) doing = ""
            if (active > 0) {
                quiet = 0
                val what = if (active > 1) "$active downloads" else title
                doing = what
                val now = "$what ${(percent / active).toInt()}"
                // Android makes the Cancel button anew every time, and a press right then does nothing or opens DROP. So only now and then.
                if (now != shown.first && SystemClock.elapsedRealtime() - shown.second > 5000) {
                    shown = now to SystemClock.elapsedRealtime()
                    notes.notify(1, progress(what, percent / active))
                }
            } else if (++quiet > (if (jobs == null && Engine.alive) 90 else 2) && stopSelfResult(newest)) break // an engine that starts again has news in a moment
            SystemClock.sleep(700)
        }
        if (awake.isHeld) awake.release()
        watching = false
    }

    private fun save(job: JSONObject) {
        val files = job.getJSONArray("files")
        val saved = (0 until files.length()).mapNotNull { i ->
            val file = files.getJSONObject(i)
            val name = file.getString("name")
            runCatching { name to Downloads.save(this, "/api/jobs/${job.getString("id")}/files/${file.getInt("position")}", name) }
                .onSuccess { Log.i("drop", "saved $name to ${it.second}") }.onFailure { Log.e("drop", "save", it) }.getOrNull()
        }
        if (saved.isEmpty()) return tell("DROP could not save ${job.optString("title")}", "Is there enough free space?", null)
        tell(if (saved.size > 1) "${saved.size} files saved to Downloads" else "Saved to Downloads", if (saved.size > 1) job.optString("title") else saved[0].first, saved[0].second)
    }

    /** In DROP itself a short word is enough, elsewhere a notification. */
    private fun tell(what: String, about: String, open: Uri?) {
        if (MainActivity.visible) { Handler(Looper.getMainLooper()).post { Toast.makeText(this, what, Toast.LENGTH_SHORT).show() }; return }
        val show = if (open == null) back() else PendingIntent.getActivity(this, about.hashCode(), Intent(Intent.ACTION_VIEW).setDataAndType(open, contentResolver.getType(open)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), PendingIntent.FLAG_IMMUTABLE)
        notes.notify((what + about).hashCode(), Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_note).setContentTitle(what).setContentText(about).setStyle(Notification.BigTextStyle().bigText(about))
            .setContentIntent(show).setAutoCancel(true).build())
    }

    private fun back() = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)

    private fun progress(title: String, percent: Double?): Notification =
        Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_note).setContentTitle(title).setContentIntent(back()).setOngoing(true).setOnlyAlertOnce(true).setProgress(100, percent?.toInt() ?: 0, percent == null)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(Notification.Action.Builder(null, "Cancel", PendingIntent.getForegroundService(this, 1, Intent(this, DownloadService::class.java).setAction(CANCEL), PendingIntent.FLAG_IMMUTABLE)).build()).build()

    private fun cancelAll() {
        val jobs = runCatching { Engine.json("/api/jobs").getJSONArray("jobs") }.onFailure { Log.e("drop", "cancel", it) }.getOrNull() ?: return
        val busy = (0 until jobs.length()).map { jobs.getJSONObject(it) }.filter { it.getString("status") in setOf("queued", "running") }.map { it.getString("id") }
        Log.i("drop", "cancel ${busy.size}")
        for (id in busy) runCatching { Engine.json("/api/jobs/$id/cancel", "POST") }.onFailure { Log.e("drop", "cancel", it) }
    }

    companion object {
        private const val CHANNEL = "downloads"
        private const val CANCEL = "cancel"
        private const val WAITING = "waiting"
        private fun prefs(context: Context) = context.getSharedPreferences("downloads", MODE_PRIVATE)

        @Synchronized private fun forget(context: Context, id: String) {
            val now = prefs(context).getStringSet(WAITING, emptySet())!!
            if (id in now) prefs(context).edit().putStringSet(WAITING, now - id).commit()
        }

        @Synchronized fun follow(context: Context, ids: List<String>, save: Boolean) {
            if (save) prefs(context).edit().putStringSet(WAITING, prefs(context).getStringSet(WAITING, emptySet())!! + ids).commit()
            context.startForegroundService(Intent(context, DownloadService::class.java))
        }
    }
}
