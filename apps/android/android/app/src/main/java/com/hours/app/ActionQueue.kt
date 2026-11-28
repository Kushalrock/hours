package com.hours.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Actions taken outside the web app (notification buttons, widget taps) are queued here until the
 * web layer takes them with HoursNative.takePendingActions(). The queue survives process death.
 */
object ActionQueue {
    private const val PREFS = "hours_actions"
    private const val KEY = "queue"
    private const val MAX = 500

    @Synchronized
    fun add(context: Context, action: JSONObject) {
        if (!action.has("id")) action.put("id", UUID.randomUUID().toString())
        if (!action.has("at")) action.put("at", System.currentTimeMillis())
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val list = JSONArray(prefs.getString(KEY, "[]"))
        list.put(action)
        // Keep the queue bounded in case the app is not opened for a very long time.
        val trimmed = JSONArray()
        val start = maxOf(0, list.length() - MAX)
        for (i in start until list.length()) trimmed.put(list.get(i))
        prefs.edit().putString(KEY, trimmed.toString()).apply()
        HoursNativePlugin.nudge()
    }

    /** Returns every queued action and leaves the queue as it is. */
    @Synchronized
    fun peek(context: Context): JSONArray {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return try { JSONArray(prefs.getString(KEY, "[]")) } catch (e: Exception) { JSONArray() }
    }

    /** Returns every queued action and empties the queue. */
    @Synchronized
    fun drain(context: Context): JSONArray {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val list = JSONArray(prefs.getString(KEY, "[]"))
        prefs.edit().remove(KEY).commit()
        return list
    }
}
