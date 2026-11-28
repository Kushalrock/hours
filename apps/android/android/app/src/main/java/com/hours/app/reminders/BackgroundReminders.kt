package com.hours.app.reminders

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.PeriodicWorkRequest
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.hours.app.ActionQueue
import com.hours.app.SecureStore
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit

/**
 * Keeps reminders up to date while the app is closed.
 *
 * The open app plans reminders from its local data and hands them over with HoursNative.schedule().
 * A closed app cannot sync, so a reminder added on another device would never reach this one.
 * This worker asks the server for the reminders due in the next hours
 * (GET /api/reminders/upcoming) and schedules them as exact alarms instead. It runs every
 * 15 minutes (the platform minimum) with a network connection, after a reboot, and shortly after
 * the app goes to the background.
 *
 * The web layer mirrors its session ({server, token}) and this device's notification pause here
 * through HoursNative.setBackgroundSession() and HoursNative.setNotificationsPaused().
 */
object BackgroundReminders {
    private const val TAG = "HoursReminders"
    private const val SESSION_KEY = "background_session"
    private const val PREFS = "hours_background"
    private const val PAUSED_KEY = "paused_until"
    private const val PERIODIC_WORK = "hours-reminders-periodic"
    private const val ONE_TIME_WORK = "hours-reminders-now"
    private const val FOREVER = "forever"

    /** How far ahead each refresh plans. The server allows at most 48 hours. */
    private const val HORIZON_MS = 36 * 60 * 60 * 1000L

    /** True while the app is on screen; then the app itself schedules from its local data. */
    @Volatile
    var appVisible = false

    // Session and pause, mirrored from the web layer ---------------------------------------

    data class Session(val server: String, val token: String)

    fun setSession(context: Context, session: Session?) {
        if (session == null) {
            SecureStore.remove(context, SESSION_KEY)
            WorkManager.getInstance(context).cancelUniqueWork(PERIODIC_WORK)
            WorkManager.getInstance(context).cancelUniqueWork(ONE_TIME_WORK)
            return
        }
        val json = JSONObject().put("server", session.server).put("token", session.token).toString()
        if (SecureStore.get(context, SESSION_KEY) != json) SecureStore.set(context, SESSION_KEY, json)
        schedulePeriodic(context)
    }

    fun session(context: Context): Session? {
        val raw = SecureStore.get(context, SESSION_KEY) ?: return null
        return try {
            val o = JSONObject(raw)
            val server = o.optString("server").trimEnd('/')
            val token = o.optString("token")
            if (server.isEmpty() || token.isEmpty()) null else Session(server, token)
        } catch (e: Exception) {
            null
        }
    }

    /** "forever", an ISO time the pause ends, or null when not paused. */
    fun setPausedUntil(context: Context, until: String?) {
        prefs(context).edit().apply {
            if (until.isNullOrEmpty()) remove(PAUSED_KEY) else putString(PAUSED_KEY, until)
        }.apply()
    }

    /**
     * Epoch ms until which notifications are paused on this device: Long.MAX_VALUE for "until
     * turned back on", 0 when not paused (or the pause has ended).
     */
    fun pausedUntilMs(context: Context): Long {
        val v = prefs(context).getString(PAUSED_KEY, null) ?: return 0
        if (v == FOREVER) return Long.MAX_VALUE
        val ms = parseIso(v) ?: return 0
        return if (ms > System.currentTimeMillis()) ms else 0
    }

    fun isPaused(context: Context): Boolean = pausedUntilMs(context) > 0

    // Scheduling the worker ----------------------------------------------------------------

    private fun constraints() = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    /** Every 15 minutes while signed in. Keeps an existing schedule so its timing is not reset. */
    fun schedulePeriodic(context: Context) {
        if (session(context) == null) return
        val request = PeriodicWorkRequest.Builder(ReminderWorker::class.java, 15, TimeUnit.MINUTES)
            .setConstraints(constraints())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(PERIODIC_WORK, ExistingPeriodicWorkPolicy.KEEP, request)
    }

    /**
     * One refresh as soon as there is a network connection, after an optional delay. Cheap to call
     * on the main thread: the worker itself checks for a session.
     */
    fun runSoon(context: Context, delaySeconds: Long = 0) {
        val request = OneTimeWorkRequest.Builder(ReminderWorker::class.java)
            .setConstraints(constraints())
            .setInitialDelay(delaySeconds, TimeUnit.SECONDS)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(ONE_TIME_WORK, ExistingWorkPolicy.REPLACE, request)
    }

    // The refresh itself -------------------------------------------------------------------

    enum class Outcome { DONE, RETRY }

    /** Fetches upcoming reminders from the server and schedules them. Runs on a worker thread. */
    fun refresh(context: Context): Outcome {
        // While the app is open it schedules from its own data, which may hold changes not yet synced.
        if (appVisible) return Outcome.DONE
        val session = session(context) ?: return Outcome.DONE
        val pausedUntil = pausedUntilMs(context)
        if (pausedUntil == Long.MAX_VALUE) {
            Reminders.cancelAll(context)
            return Outcome.DONE
        }
        val now = System.currentTimeMillis()
        val url = session.server + "/api/reminders/upcoming" +
            "?from=" + Uri.encode(iso(now)) +
            "&to=" + Uri.encode(iso(now + HORIZON_MS)) +
            "&tz=" + Uri.encode(TimeZone.getDefault().id)

        val body: String
        val conn = try {
            URL(url).openConnection() as HttpURLConnection
        } catch (e: Exception) {
            Log.w(TAG, "Bad server address", e)
            return Outcome.DONE
        }
        try {
            conn.connectTimeout = 15_000
            conn.readTimeout = 20_000
            conn.setRequestProperty("Authorization", "Bearer " + session.token)
            conn.setRequestProperty("Accept", "application/json")
            when (val status = conn.responseCode) {
                in 200..299 -> body = conn.inputStream.bufferedReader().use { it.readText() }
                401 -> {
                    // The session ended (signed out elsewhere). Stop until the app signs in again.
                    if (session(context) == session) setSession(context, null)
                    return Outcome.DONE
                }
                403 -> return Outcome.DONE // must choose a new password first
                in 400..499 -> {
                    Log.w(TAG, "Server refused the reminders request ($status)")
                    return Outcome.DONE
                }
                else -> return Outcome.RETRY
            }
        } catch (e: IOException) {
            return Outcome.RETRY
        } catch (e: SecurityException) {
            // For example plain http to a server the network security config does not allow.
            Log.w(TAG, "Could not reach the server", e)
            return Outcome.DONE
        } finally {
            conn.disconnect()
        }

        val fetched = try {
            JSONObject(body).optJSONArray("reminders") ?: JSONArray()
        } catch (e: Exception) {
            Log.w(TAG, "Unreadable reminders response", e)
            return Outcome.RETRY
        }
        val list = withoutHandled(context, fetched, pausedUntil)
        // The app may have opened, or the person signed out, while the request was running.
        if (appVisible || session(context) != session) return Outcome.DONE
        Reminders.replaceAll(context, list, keepSnoozed = true)
        return Outcome.DONE
    }

    /**
     * Drops fires that should not ring: those inside a timed pause, and those already answered
     * from a notification while the app was closed (the answer waits in the action queue and has
     * not reached the server yet): "Done" on a task, "Took it" on a habit slot that day.
     */
    private fun withoutHandled(context: Context, fetched: JSONArray, pausedUntil: Long): JSONArray {
        val doneTasks = HashSet<String>()
        val tookSlots = ArrayList<Triple<String, String, Long>>() // habit, slot, when
        val actions = ActionQueue.peek(context)
        for (i in 0 until actions.length()) {
            val a = actions.optJSONObject(i) ?: continue
            val data = a.optJSONObject("data") ?: JSONObject()
            when (a.optString("type")) {
                "done" -> (a.optString("taskId").ifEmpty { data.optString("taskId") }).takeIf { it.isNotEmpty() }?.let { doneTasks.add(it) }
                "took_it" -> {
                    val habit = a.optString("habitId").ifEmpty { data.optString("habitId") }
                    val slot = data.optString("slot")
                    if (habit.isNotEmpty() && slot.isNotEmpty()) tookSlots.add(Triple(habit, slot, a.optLong("at")))
                }
            }
        }
        val out = JSONArray()
        for (i in 0 until fetched.length()) {
            val r = fetched.optJSONObject(i) ?: continue
            val at = r.optLong("at")
            if (at <= pausedUntil) continue
            val data = r.optJSONObject("data") ?: JSONObject()
            val taskId = data.optString("taskId")
            if (taskId.isNotEmpty() && taskId in doneTasks) continue
            val habitId = data.optString("habitId")
            val slot = data.optString("slot")
            if (habitId.isNotEmpty() && tookSlots.any { (h, s, t) -> h == habitId && s == slot && sameLocalDay(t, at) }) continue
            out.put(r)
        }
        return out
    }

    private fun sameLocalDay(a: Long, b: Long): Boolean {
        val f = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        return f.format(Date(a)) == f.format(Date(b))
    }

    private fun iso(ms: Long): String =
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))

    /** Parses the ISO times the web layer writes (Date.toISOString()). */
    private fun parseIso(s: String): Long? {
        val patterns = listOf("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'")
        for (p in patterns) {
            try {
                val f = SimpleDateFormat(p, Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC"); isLenient = false }
                return f.parse(s)?.time
            } catch (e: Exception) {
                // try the next pattern
            }
        }
        return null
    }

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}

/** WorkManager entry point for BackgroundReminders.refresh(). */
class ReminderWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result = when (BackgroundReminders.refresh(applicationContext)) {
        BackgroundReminders.Outcome.DONE -> Result.success()
        BackgroundReminders.Outcome.RETRY -> Result.retry()
    }
}
