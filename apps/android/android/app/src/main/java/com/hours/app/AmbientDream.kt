package com.hours.app

import android.annotation.SuppressLint
import android.service.dreams.DreamService
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.IOException

/**
 * "Hours ambient" screen saver. When a tablet is docked or charging and the person picked Hours as
 * the screen saver, this shows the app's /ambient route.
 *
 * The bundled web app is served from https://localhost, the same origin the Capacitor activity
 * uses, so the screen saver sees the same signed-in session and local database. There is no
 * Capacitor bridge here; the page can read the session token through window.HoursDream instead.
 */
class AmbientDream : DreamService() {
    private var webView: WebView? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        isInteractive = false
        isFullscreen = true
        isScreenBright = true

        val view = WebView(this)
        view.settings.javaScriptEnabled = true
        view.settings.domStorageEnabled = true
        view.setBackgroundColor(getColor(R.color.hours_ground))
        view.addJavascriptInterface(DreamBridge(), "HoursDream")
        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val url = request.url
                if (url.scheme != "https" || url.host != HOST) return null
                return serveAsset(url.path ?: "/")
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.url.host != HOST
        }
        webView = view
        setContentView(view)
    }

    override fun onDreamingStarted() {
        super.onDreamingStarted()
        webView?.loadUrl("https://$HOST/ambient")
    }

    override fun onDreamingStopped() {
        webView?.loadUrl("about:blank")
        super.onDreamingStopped()
    }

    override fun onDetachedFromWindow() {
        webView?.destroy()
        webView = null
        super.onDetachedFromWindow()
    }

    /** Serves a file from the bundled web app; unknown paths get index.html so client routes work. */
    private fun serveAsset(path: String): WebResourceResponse? {
        val clean = path.trimStart('/').ifEmpty { "index.html" }
        val candidates = listOf(clean, "index.html")
        for (name in candidates) {
            try {
                val stream = assets.open("public/$name")
                val ext = MimeTypeMap.getFileExtensionFromUrl(name).lowercase()
                return WebResourceResponse(mimeFor(ext), if (ext in TEXT_TYPES) "utf-8" else null, stream)
            } catch (e: IOException) {
                // Try the next candidate.
            }
        }
        return null
    }

    private fun mimeFor(ext: String): String = when (ext) {
        "js", "mjs" -> "application/javascript"
        "css" -> "text/css"
        "html" -> "text/html"
        "json", "webmanifest" -> "application/json"
        "svg" -> "image/svg+xml"
        "woff2" -> "font/woff2"
        "woff" -> "font/woff"
        else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
    }

    private inner class DreamBridge {
        @JavascriptInterface
        fun secureGet(key: String): String? = SecureStore.get(this@AmbientDream, key)

        @JavascriptInterface
        fun isDream(): Boolean = true
    }

    companion object {
        private const val HOST = "localhost"
        private val TEXT_TYPES = setOf("js", "mjs", "css", "html", "json", "webmanifest", "svg")
    }
}
