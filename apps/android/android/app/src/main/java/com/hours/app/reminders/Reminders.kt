package com.hours.app.reminders

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

/**
 * Schedules reminders as exact alarms. The web layer computes reminders from synced data and
 * hands the whole list over with HoursNative.schedule(); the list is stored so alarms can be
 * restored after a reboot or app update.
 *
 * A reminder is a JSON object:
 *   { id: string, at: epoch ms, title: string, body?: string,
 *     actions?: ["plus_one" | "took_it" | "done" | "snooze"], data?: object }
 */
object Reminders {
    const val CHANNEL_ID = "reminders"
    const val ACTION_FIRE = "com.hours.app.REMINDER_FIRE"
    const val EXTRA_REMINDER = "reminder"
    const val SNOOZE_MS = 30 * 60 * 1000L

    private const val PREFS = "hours_reminders"
    private const val KEY = "list"

    fun canScheduleExact(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        return alarmManager(context).canScheduleExactAlarms()
    }

    /**
     * Replaces every scheduled reminder with this list. Returns how many were scheduled. Both the
     * open app and the background worker call this; reminder ids are stable per fire, so the same
     * fire planned by both is one alarm, never two.
     *
     * With keepSnoozed, reminders snoozed from a notification that are still ahead and not in the
     * new list are kept. The background worker uses it: a snooze is native only, so the server's
     * list never contains it.
     */
    @Synchronized
    fun replaceAll(context: Context, reminders: JSONArray, keepSnoozed: Boolean = false): Int {
        val now = System.currentTimeMillis()
        val old = load(context)
        val oldList = (0 until old.length()).mapNotNull { old.optJSONObject(it) }
        val snoozed = if (keepSnoozed) oldList.filter { it.optBoolean("snoozed") && it.optLong("at") > now } else emptyList()
        val fired = firedIds(context)
        // Alarms due right about now stay armed: whoever is replacing the list (the app re-planning at
        // the due moment, or the background job) may already have dropped them as "past".
        val imminent = oldList.filter {
            val at = it.optLong("at")
            at in (now - IMMINENT_BEFORE_MS)..(now + IMMINENT_AFTER_MS) && it.optString("id") !in fired
        }
        val keepIds = imminent.map { it.optString("id") }.toSet()
        cancelStored(context, except = keepIds)
        val kept = JSONArray()
        val ids = HashSet<String>(keepIds)
        for (r in imminent) kept.put(r)
        for (i in 0 until reminders.length()) {
            val r = reminders.optJSONObject(i) ?: continue
            val id = r.optString("id")
            if (id.isEmpty() || id in fired || r.optLong("at") <= now || !ids.add(id)) continue
            kept.put(r)
            setAlarm(context, r)
        }
        for (r in snoozed) {
            if (!ids.add(r.optString("id"))) continue
            kept.put(r)
            setAlarm(context, r)
        }
        store(context, kept)
        return kept.length()
    }

    @Synchronized
    fun cancelAll(context: Context) {
        cancelStored(context)
        store(context, JSONArray())
    }

    /** Re-arms every stored reminder that is still in the future (after boot or a permission change). */
    @Synchronized
    fun restore(context: Context) {
        val now = System.currentTimeMillis()
        val kept = JSONArray()
        val list = load(context)
        for (i in 0 until list.length()) {
            val r = list.optJSONObject(i) ?: continue
            if (r.optLong("at") <= now) continue
            kept.put(r)
            setAlarm(context, r)
        }
        store(context, kept)
    }

    /** Moves one reminder to 30 minutes from now. */
    @Synchronized
    fun snooze(context: Context, reminder: JSONObject) {
        val copy = JSONObject(reminder.toString())
        copy.put("at", System.currentTimeMillis() + SNOOZE_MS)
        copy.put("snoozed", true)
        val list = load(context)
        val next = JSONArray()
        for (i in 0 until list.length()) {
            val r = list.optJSONObject(i) ?: continue
            if (r.optString("id") != copy.optString("id")) next.put(r)
        }
        next.put(copy)
        store(context, next)
        setAlarm(context, copy)
    }

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        // Default importance: a sound and a shade entry, but no heads-up pop-over. Nothing shouts.
        val channel = NotificationChannel(CHANNEL_ID, "Reminders", NotificationManager.IMPORTANCE_DEFAULT)
        channel.description = "Task and habit reminders"
        nm.createNotificationChannel(channel)
    }

    private fun setAlarm(context: Context, r: JSONObject) {
        val am = alarmManager(context)
        val at = r.optLong("at")
        val pi = PendingIntent.getBroadcast(
            context, 0, fireIntent(context, r.optString("id")).putExtra(EXTRA_REMINDER, r.toString()),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        try {
            if (canScheduleExact(context)) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            } else {
                // Without the exact-alarm permission the reminder may arrive a few minutes late.
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            }
        } catch (e: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        }
    }

    private fun cancelStored(context: Context, except: Set<String> = emptySet()) {
        val am = alarmManager(context)
        val list = load(context)
        for (i in 0 until list.length()) {
            val id = list.optJSONObject(i)?.optString("id") ?: continue
            if (id in except) continue
            val pi = PendingIntent.getBroadcast(
                context, 0, fireIntent(context, id),
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
            ) ?: continue
            am.cancel(pi)
            pi.cancel()
        }
    }

    /** The data URI makes each reminder's PendingIntent distinct without relying on request codes. */
    private fun fireIntent(context: Context, id: String) =
        Intent(context, AlarmReceiver::class.java)
            .setAction(ACTION_FIRE)
            .setData(Uri.parse("hours-reminder://fire/" + Uri.encode(id)))

    private fun load(context: Context): JSONArray =
        try { JSONArray(prefs(context).getString(KEY, "[]")) } catch (e: Exception) { JSONArray() }

    private fun store(context: Context, list: JSONArray) {
        prefs(context).edit().putString(KEY, list.toString()).apply()
    }

    private const val FIRED_KEY = "fired"
    private const val FIRED_MAX = 300
    private const val IMMINENT_BEFORE_MS = 2 * 60_000L
    private const val IMMINENT_AFTER_MS = 90_000L

    /** Ids of reminders that already went off, so a later replace never arms them again. */
    fun firedIds(context: Context): Set<String> {
        val arr = try { JSONArray(prefs(context).getString(FIRED_KEY, "[]")) } catch (e: Exception) { JSONArray() }
        return (0 until arr.length()).map { arr.optString(it) }.toSet()
    }

    @Synchronized
    fun markFired(context: Context, id: String) {
        val arr = try { JSONArray(prefs(context).getString(FIRED_KEY, "[]")) } catch (e: Exception) { JSONArray() }
        val list = (0 until arr.length()).map { arr.optString(it) }.filter { it != id }.takeLast(FIRED_MAX - 1) + id
        prefs(context).edit().putString(FIRED_KEY, JSONArray(list).toString()).apply()
    }

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun alarmManager(context: Context) = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager

    fun notificationId(reminderId: String) = reminderId.hashCode()
}
