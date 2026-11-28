package com.hours.app.reminders

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.hours.app.MainActivity
import com.hours.app.R
import org.json.JSONObject

/** Fires when a reminder's alarm goes off and posts the notification with its action buttons. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Reminders.ACTION_FIRE) return
        val raw = intent.getStringExtra(Reminders.EXTRA_REMINDER) ?: return Unit.also { Log.w(TAG, "fire without reminder extra") }
        val reminder = try { JSONObject(raw) } catch (e: Exception) { Log.w(TAG, "bad reminder json"); return }
        Reminders.markFired(context, reminder.optString("id"))
        // Notifications paused on this device (another device does the reminding).
        if (BackgroundReminders.isPaused(context)) { Log.i(TAG, "paused on this device; skipping ${reminder.optString("id")}"); return }
        post(context, reminder)
    }

    companion object {
        private const val TAG = "HoursAlarm"
        private val LABELS = mapOf(
            "plus_one" to "+1",
            "took_it" to "Took it",
            "done" to "Done",
            "snooze" to "Snooze 30 min",
        )

        fun post(context: Context, reminder: JSONObject) {
            Reminders.ensureChannel(context)
            val nm = NotificationManagerCompat.from(context)
            if (!nm.areNotificationsEnabled()) { Log.w(TAG, "notifications are turned off for Hours"); return }
            val id = reminder.optString("id")

            // A reminder may name a screen to open (the daily review: data.open = "/close?date=…").
            // MainActivity turns hours://close?date=… into a location hash the web app follows.
            val openIntent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            val data = reminder.optJSONObject("data")
            if (data != null && data.optString("open").startsWith("/close")) {
                val date = data.optString("date")
                openIntent.setAction(Intent.ACTION_VIEW)
                openIntent.setData(Uri.parse("hours://close" + if (date.isNotEmpty()) "?date=" + Uri.encode(date) else ""))
            }
            val open = PendingIntent.getActivity(
                context, Reminders.notificationId(id),
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val builder = NotificationCompat.Builder(context, Reminders.CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_hours)
                .setColor(ContextCompat.getColor(context, R.color.hours_accent))
                .setContentTitle(reminder.optString("title", "Hours"))
                .setContentIntent(open)
                .setAutoCancel(true)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setWhen(reminder.optLong("at", System.currentTimeMillis()))
                .setShowWhen(true)
            reminder.optString("body").takeIf { it.isNotEmpty() }?.let { builder.setContentText(it) }

            // Android shows at most three buttons; the web layer picks the ones that fit.
            val actions = reminder.optJSONArray("actions")
            // An explicit empty list means no buttons (the daily review); only a missing list gets the default.
            val names = if (actions != null) {
                (0 until actions.length()).map { actions.optString(it) }
            } else {
                listOf("done", "snooze")
            }
            for (name in names.filter { it in LABELS }.take(3)) {
                val pi = PendingIntent.getBroadcast(
                    context, 0,
                    Intent(context, ActionReceiver::class.java)
                        .setAction(ActionReceiver.ACTION)
                        .setData(Uri.parse("hours-action://" + name + "/" + Uri.encode(id)))
                        .putExtra(ActionReceiver.EXTRA_ACTION, name)
                        .putExtra(Reminders.EXTRA_REMINDER, reminder.toString()),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                builder.addAction(0, LABELS.getValue(name), pi)
            }
            try {
                nm.notify(Reminders.notificationId(id), builder.build())
                Log.i(TAG, "posted $id")
            } catch (e: Exception) {
                // POST_NOTIFICATIONS revoked between the check and the post, or a bad resource.
                Log.e(TAG, "could not post $id", e)
            }
        }
    }
}
