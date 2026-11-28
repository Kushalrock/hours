package com.hours.app.reminders

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Alarms are cleared on reboot and app update; this puts the stored reminders back, then asks the
 * server for anything added on other devices in the meantime (BackgroundReminders).
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED -> {
                Reminders.restore(context)
                BackgroundReminders.schedulePeriodic(context)
                BackgroundReminders.runSoon(context)
            }
            "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED" -> Reminders.restore(context)
        }
    }
}
