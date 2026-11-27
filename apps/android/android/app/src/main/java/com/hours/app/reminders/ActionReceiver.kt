package com.hours.app.reminders

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import com.hours.app.ActionQueue
import org.json.JSONObject

/**
 * Handles a tap on a notification button. Snooze is handled here directly; every action is also
 * queued so the web layer can apply it (log the habit, complete the task) and sync it.
 */
class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION) return
        val name = intent.getStringExtra(EXTRA_ACTION) ?: return
        val raw = intent.getStringExtra(Reminders.EXTRA_REMINDER) ?: return
        val reminder = try { JSONObject(raw) } catch (e: Exception) { return }
        val id = reminder.optString("id")
        NotificationManagerCompat.from(context).cancel(Reminders.notificationId(id))
        if (name == "snooze") Reminders.snooze(context, reminder)
        ActionQueue.add(
            context,
            JSONObject()
                .put("type", name)
                .put("source", "notification")
                .put("reminderId", id)
                .put("data", reminder.optJSONObject("data") ?: JSONObject())
        )
    }

    companion object {
        const val ACTION = "com.hours.app.REMINDER_ACTION"
        const val EXTRA_ACTION = "action"
    }
}
