package com.hours.app.widget

import android.content.Context
import androidx.glance.appwidget.updateAll
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONArray
import org.json.JSONObject

/**
 * Holds the JSON snapshot the web app pushes with HoursNative.updateWidgets(). It is kept in
 * SharedPreferences so widgets can draw while the app is closed, and mirrored in a StateFlow so
 * widgets with a live Glance session redraw as soon as it changes. The shape is WidgetSnapshot in
 * apps/web/src/native/types.ts.
 */
object WidgetStore {
    private const val PREFS = "hours_widgets"
    private const val KEY = "snapshot"

    /** The snapshot plus the time it was published, so a re-publish always triggers a redraw. */
    data class Published(val json: String, val at: Long)

    private val state = MutableStateFlow<Published?>(null)

    fun flow(context: Context): StateFlow<Published?> {
        if (state.value == null) {
            state.value = Published(raw(context), System.currentTimeMillis())
        }
        return state
    }

    fun raw(context: Context): String =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: "{}"

    fun save(context: Context, json: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply()
        state.value = Published(json, System.currentTimeMillis())
    }

    /** Redraws every Hours widget on the home screen. */
    suspend fun refreshAll(context: Context) {
        state.value = Published(raw(context), System.currentTimeMillis())
        AgendaWidget().updateAll(context)
        NextUpWidget().updateAll(context)
        HabitsWidget().updateAll(context)
        AddBarWidget().updateAll(context)
        TodayWidget().updateAll(context)
    }

    /** Marks a task done in the stored snapshot so the widget reflects a tap before the app syncs. */
    @Synchronized
    fun markTaskDone(context: Context, taskId: String) {
        val snap = JSONObject(raw(context))
        val agenda = snap.optJSONArray("agenda") ?: JSONArray()
        for (i in 0 until agenda.length()) {
            val item = agenda.optJSONObject(i) ?: continue
            if (item.optString("id") == taskId && !item.optBoolean("done")) {
                item.put("done", true)
                snap.put("done", snap.optInt("done") + 1)
            }
        }
        save(context, snap.toString())
    }

    /** Adds one log to a habit in the stored snapshot. */
    @Synchronized
    fun logHabit(context: Context, habitId: String) {
        val snap = JSONObject(raw(context))
        val habits = snap.optJSONArray("habits") ?: JSONArray()
        for (i in 0 until habits.length()) {
            val h = habits.optJSONObject(i) ?: continue
            if (h.optString("id") == habitId) {
                h.put("done", minOf(h.optInt("done") + 1, maxOf(h.optInt("target"), h.optInt("done") + 1)))
            }
        }
        save(context, snap.toString())
    }
}
