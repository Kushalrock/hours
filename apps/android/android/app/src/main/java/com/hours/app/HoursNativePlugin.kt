package com.hours.app

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.hours.app.reminders.BackgroundReminders
import com.hours.app.reminders.Reminders
import com.hours.app.widget.WidgetStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONArray

/**
 * The native side of apps/web/src/native/bridge.ts. Every method is called from the web layer as
 * HoursNative.<method>(options). Event "actionsPending" tells the web layer to call
 * takePendingActions(), which returns notification and widget actions taken while it was away.
 */
@CapacitorPlugin(
    name = "HoursNative",
    permissions = [
        Permission(alias = HoursNativePlugin.NOTIFICATIONS, strings = [Manifest.permission.POST_NOTIFICATIONS]),
        Permission(alias = HoursNativePlugin.MICROPHONE, strings = [Manifest.permission.RECORD_AUDIO]),
    ],
)
class HoursNativePlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var speech: Speech? = null

    override fun load() {
        instance = this
        Reminders.ensureChannel(context)
        // Make sure the background worker is scheduled for a session stored earlier (for example
        // after an app update). Keystore access is kept off the main thread.
        val appContext = context.applicationContext
        scope.launch { BackgroundReminders.schedulePeriodic(appContext) }
    }

    override fun handleOnDestroy() {
        if (instance === this) instance = null
        speech?.cancel()
        super.handleOnDestroy()
    }

    // Reminders ---------------------------------------------------------------------------

    @PluginMethod
    fun schedule(call: PluginCall) {
        val list: JSONArray = call.getArray("reminders") ?: JSArray()
        val count = Reminders.replaceAll(context, list)
        call.resolve(JSObject().put("scheduled", count).put("exact", Reminders.canScheduleExact(context)))
    }

    @PluginMethod
    fun cancelAll(call: PluginCall) {
        Reminders.cancelAll(context)
        call.resolve()
    }

    /**
     * Mirrors the web session so the background worker can fetch upcoming reminders while the app
     * is closed. { server, token } stores it (encrypted) and starts the periodic worker; no server
     * or token clears it and stops the worker.
     */
    @PluginMethod
    fun setBackgroundSession(call: PluginCall) {
        val server = call.getString("server")?.trim()?.trimEnd('/')
        val token = call.getString("token")
        try {
            BackgroundReminders.setSession(
                context,
                if (server.isNullOrEmpty() || token.isNullOrEmpty()) null else BackgroundReminders.Session(server, token)
            )
            call.resolve()
        } catch (e: Exception) {
            call.reject("Could not store the session for background reminders", e)
        }
    }

    /** This device's notification pause: "forever", an ISO time it ends, or null/absent when not paused. */
    @PluginMethod
    fun setNotificationsPaused(call: PluginCall) {
        BackgroundReminders.setPausedUntil(context, call.getString("until"))
        call.resolve()
    }

    @PluginMethod
    fun exactAlarmStatus(call: PluginCall) {
        call.resolve(JSObject().put("granted", Reminders.canScheduleExact(context)))
    }

    /** Opens the system page where the person allows exact alarms (Android 12 and later). */
    @PluginMethod
    fun openExactAlarmSettings(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + context.packageName))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
        }
        call.resolve()
    }

    @PluginMethod
    fun requestNotificationPermission(call: PluginCall) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || getPermissionState(NOTIFICATIONS) == PermissionState.GRANTED) {
            resolveNotificationState(call)
        } else {
            requestPermissionForAlias(NOTIFICATIONS, call, "notificationPermissionCallback")
        }
    }

    @PermissionCallback
    private fun notificationPermissionCallback(call: PluginCall) = resolveNotificationState(call)

    private fun resolveNotificationState(call: PluginCall) {
        call.resolve(JSObject().put("granted", NotificationManagerCompat.from(context).areNotificationsEnabled()))
    }

    @PluginMethod
    fun takePendingActions(call: PluginCall) {
        call.resolve(JSObject().put("actions", ActionQueue.drain(context)))
    }

    // Widgets -----------------------------------------------------------------------------

    @PluginMethod
    fun updateWidgets(call: PluginCall) {
        val snapshot = call.getObject("snapshot")
        if (snapshot == null) {
            call.reject("snapshot is required")
            return
        }
        WidgetStore.save(context, snapshot.toString())
        val appContext = context.applicationContext
        scope.launch { WidgetStore.refreshAll(appContext) }
        call.resolve()
    }

    // Secure storage ----------------------------------------------------------------------

    @PluginMethod
    fun secureSet(call: PluginCall) {
        val key = call.getString("key")
        val value = call.getString("value")
        if (key.isNullOrEmpty() || value == null) {
            call.reject("key and value are required")
            return
        }
        try {
            SecureStore.set(context, key, value)
            call.resolve()
        } catch (e: Exception) {
            call.reject("Could not store the value securely", e)
        }
    }

    @PluginMethod
    fun secureGet(call: PluginCall) {
        val key = call.getString("key")
        if (key.isNullOrEmpty()) {
            call.reject("key is required")
            return
        }
        val value = SecureStore.get(context, key)
        call.resolve(JSObject().put("value", value ?: JSONObject_NULL))
    }

    @PluginMethod
    fun secureRemove(call: PluginCall) {
        call.getString("key")?.let { SecureStore.remove(context, it) }
        call.resolve()
    }

    // Speech ------------------------------------------------------------------------------

    @PluginMethod
    fun speechAvailable(call: PluginCall) {
        call.resolve(JSObject().put("available", Speech.available(context)))
    }

    @PluginMethod
    fun listen(call: PluginCall) {
        if (getPermissionState(MICROPHONE) != PermissionState.GRANTED) {
            requestPermissionForAlias(MICROPHONE, call, "microphonePermissionCallback")
            return
        }
        startListening(call)
    }

    @PermissionCallback
    private fun microphonePermissionCallback(call: PluginCall) {
        if (getPermissionState(MICROPHONE) == PermissionState.GRANTED) startListening(call)
        else call.reject("Microphone permission was not given.", "permission")
    }

    @PluginMethod
    fun stopListening(call: PluginCall) {
        activity.runOnUiThread { speech?.stop() }
        call.resolve()
    }

    private fun startListening(call: PluginCall) {
        val language = call.getString("language")
        activity.runOnUiThread {
            speech?.cancel()
            speech = Speech(
                context, language,
                onResult = { text, alternatives ->
                    speech = null
                    call.resolve(JSObject().put("text", text).put("alternatives", JSArray(alternatives)))
                },
                onError = { message ->
                    speech = null
                    call.reject(message)
                },
            ).also { it.start() }
        }
    }

    // Ambient display ---------------------------------------------------------------------

    @PluginMethod
    fun setImmersive(call: PluginCall) {
        val on = call.getBoolean("on", false) ?: false
        activity.runOnUiThread { Ambient.setImmersive(activity, on); call.resolve() }
    }

    @PluginMethod
    fun setKeepAwake(call: PluginCall) {
        val on = call.getBoolean("on", false) ?: false
        activity.runOnUiThread { Ambient.setKeepAwake(activity, on); call.resolve() }
    }

    /** level 0..1, or -1 to hand brightness back to the system. */
    @PluginMethod
    fun setBrightness(call: PluginCall) {
        val level = call.getFloat("level", -1f) ?: -1f
        activity.runOnUiThread { Ambient.setBrightness(activity, level); call.resolve() }
    }

    @PluginMethod
    fun setAmbientPrefs(call: PluginCall) {
        Ambient.savePrefs(context, call.getBoolean("startOnLaunch"), call.getBoolean("startOnCharge"))
        call.resolve()
    }

    @PluginMethod
    fun getAmbientPrefs(call: PluginCall) {
        val p = Ambient.prefs(context)
        call.resolve(JSObject().put("startOnLaunch", p.startOnLaunch).put("startOnCharge", p.startOnCharge))
    }

    companion object {
        const val NOTIFICATIONS = "notifications"
        const val MICROPHONE = "microphone"
        private val JSONObject_NULL: Any = org.json.JSONObject.NULL

        @Volatile
        private var instance: HoursNativePlugin? = null

        /** Tells a running web layer that actions are waiting in the queue. */
        fun nudge() {
            instance?.notifyListeners("actionsPending", JSObject(), true)
        }
    }
}
