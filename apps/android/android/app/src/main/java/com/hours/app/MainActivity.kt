package com.hours.app

import android.content.Intent
import android.os.Bundle
import android.webkit.WebView
import com.getcapacitor.BridgeActivity
import com.getcapacitor.WebViewListener
import org.json.JSONObject

/**
 * The Capacitor activity that hosts the web app. It registers the HoursNative plugin and turns
 * hours:// deep links (from widgets and the launcher shortcut) into a location hash the web app
 * reacts to, for example hours://add becomes #add.
 */
class MainActivity : BridgeActivity() {
    private var pendingHash: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(HoursNativePlugin::class.java)
        super.onCreate(savedInstanceState)
        pendingHash = hashFor(intent)
        bridge.addWebViewListener(object : WebViewListener() {
            override fun onPageLoaded(webView: WebView?) {
                pendingHash?.let { applyHash(it) }
                pendingHash = null
            }
        })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        hashFor(intent)?.let { applyHash(it) }
    }

    /** hours://add -> "#add", hours://add?voice=1 -> "#add-voice". Anything else is ignored. */
    private fun hashFor(intent: Intent?): String? {
        val data = intent?.data ?: return null
        if (data.scheme != "hours") return null
        return when (data.host) {
            "add" -> if (data.getQueryParameter("voice") == "1") "#add-voice" else "#add"
            else -> null
        }
    }

    private fun applyHash(hash: String) {
        val quoted = JSONObject.quote(hash)
        // Clear the hash first so the same link opened twice still fires hashchange.
        val js = "(function(){var h=$quoted;if(location.hash===h){history.replaceState(null,'',location.pathname+location.search);}location.hash=h;})()"
        bridge.webView.post { bridge.webView.evaluateJavascript(js, null) }
    }
}
