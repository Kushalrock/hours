package com.hours.app

import android.app.Activity
import android.content.Context
import android.view.WindowManager
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * Window controls for the tablet ambient display: immersive mode, keep the screen on and a dimmer
 * screen at night. All calls must run on the UI thread.
 */
object Ambient {
    private const val PREFS = "hours_ambient"

    data class Prefs(val startOnLaunch: Boolean, val startOnCharge: Boolean)

    fun prefs(context: Context): Prefs {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return Prefs(p.getBoolean("startOnLaunch", false), p.getBoolean("startOnCharge", false))
    }

    fun savePrefs(context: Context, startOnLaunch: Boolean?, startOnCharge: Boolean?) {
        val e = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        startOnLaunch?.let { e.putBoolean("startOnLaunch", it) }
        startOnCharge?.let { e.putBoolean("startOnCharge", it) }
        e.apply()
    }

    /** Hides the status and navigation bars; a swipe from the edge shows them briefly. */
    fun setImmersive(activity: Activity, on: Boolean) {
        val window = activity.window
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        if (on) {
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    fun setKeepAwake(activity: Activity, on: Boolean) {
        if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    /** level 0..1 sets this window's brightness; a negative level returns to the system setting. */
    fun setBrightness(activity: Activity, level: Float) {
        val attrs = activity.window.attributes
        attrs.screenBrightness = if (level < 0f) {
            WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        } else {
            // A floor of 0.01 keeps the screen readable; 0 can switch some panels fully dark.
            level.coerceIn(0.01f, 1f)
        }
        activity.window.attributes = attrs
    }
}
