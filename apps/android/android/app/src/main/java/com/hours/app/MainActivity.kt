package com.hours.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Bundle
import android.webkit.WebView
import androidx.core.content.ContextCompat
import com.getcapacitor.BridgeActivity
import com.getcapacitor.WebViewListener
import com.hours.app.reminders.BackgroundReminders
import org.json.JSONObject

/**
 * The Capacitor activity that hosts the web app. It registers the HoursNative plugin, turns
 * hours:// deep links (from widgets and the launcher shortcut) into a location hash the web app
 * reacts to (hours://add becomes #add), and opens the ambient screen on launch or when the
 * tablet starts charging, if the person turned that on.
 */
class MainActivity : BridgeActivity() {
    private var pendingHash: String? = null
    private var pageLoaded = false

    private val powerReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == Intent.ACTION_POWER_CONNECTED && Ambient.prefs(context).startOnCharge) {
                showAmbient()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(HoursNativePlugin::class.java)
        super.onCreate(savedInstanceState)
        // Reopened from recents (or recreated after the process was killed), Android hands back the
        // intent that first launched the activity: a review notification would open the review again.
        val relaunched = savedInstanceState != null ||
            (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
        pendingHash = if (relaunched) null else hashFor(intent)
        // Consume the link so a later recreation does not see it either.
        intent?.data = null
        val ambientOnLaunch = savedInstanceState == null && pendingHash == null && Ambient.prefs(this).startOnLaunch
        bridge.addWebViewListener(object : WebViewListener() {
            override fun onPageLoaded(webView: WebView?) {
                if (pageLoaded) return
                pageLoaded = true
                pendingHash?.let { applyHash(it) }
                pendingHash = null
                if (ambientOnLaunch) showAmbient()
            }
        })
        // ACTION_POWER_CONNECTED only reaches receivers registered at runtime, so this works while
        // Hours is open. When it is closed, the "Hours ambient" screen saver covers the docked case.
        ContextCompat.registerReceiver(
            this, powerReceiver, IntentFilter(Intent.ACTION_POWER_CONNECTED), ContextCompat.RECEIVER_NOT_EXPORTED
        )
    }

    override fun onStart() {
        super.onStart()
        BackgroundReminders.appVisible = true
    }

    /**
     * Leaving the screen: from now on the background worker keeps reminders up to date. The short
     * delay lets the web layer push its last changes first, so the server plans from them.
     */
    override fun onStop() {
        BackgroundReminders.appVisible = false
        BackgroundReminders.runSoon(applicationContext, delaySeconds = 30)
        super.onStop()
    }

    override fun onDestroy() {
        try { unregisterReceiver(powerReceiver) } catch (e: IllegalArgumentException) { /* not registered */ }
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        hashFor(intent)?.let { if (pageLoaded) applyHash(it) else pendingHash = it }
        intent.data = null
        setIntent(intent)
    }

    /**
     * hours://add -> "#add", hours://add?voice=1 -> "#add-voice", hours://close?date=2026-11-28 ->
     * "#close-2026-11-28" (the daily review). Anything else is ignored.
     */
    private fun hashFor(intent: Intent?): String? {
        val data = intent?.data ?: return null
        if (data.scheme != "hours") return null
        return when (data.host) {
            "add" -> if (data.getQueryParameter("voice") == "1") "#add-voice" else "#add"
            "close" -> data.getQueryParameter("date")?.takeIf { Regex("""\d{4}-\d{2}-\d{2}""").matches(it) }?.let { "#close-$it" } ?: "#close"
            else -> null
        }
    }

    private fun applyHash(hash: String) {
        val quoted = JSONObject.quote(hash)
        // Clear the hash first so the same link opened twice still fires hashchange.
        eval("(function(){var h=$quoted;if(location.hash===h){history.replaceState(null,'',location.pathname+location.search);}location.hash=h;})()")
    }

    /** Opens the /ambient route and keeps the screen on. wouter follows history.pushState. */
    fun showAmbient() {
        Ambient.setKeepAwake(this, true)
        eval("(function(){if(location.pathname!=='/ambient'){history.pushState(null,'','/ambient');dispatchEvent(new PopStateEvent('popstate'));}})()")
    }

    private fun eval(js: String) {
        val webView = bridge?.webView ?: return
        webView.post { webView.evaluateJavascript(js, null) }
    }
}
