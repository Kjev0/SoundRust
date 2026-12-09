package dev.soundrust

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.util.Base64
import android.view.Gravity
import android.view.KeyEvent
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowInsets
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.Toast
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.ByteArrayInputStream

/** SoundCloud's own mobile site with SoundRust's page script (../src/inject.js) and ad blocking. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var adHosts: List<String>

    @Volatile private var adblock = true // toggled by the settings panel; read on WebView network threads

    private fun isAd(host: String?) = host != null && adHosts.any { host == it || host.endsWith(".$it") }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true) // CI smoke test drives debug builds
        adHosts = assets.open("hosts.txt").bufferedReader().readLines().filter { it.isNotBlank() }

        web = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            // Without "; wv" sites treat this as Chrome for Android (Google sign-in refuses WebViews).
            settings.userAgentString = settings.userAgentString.replace("; wv", "")
            webViewClient = Client()
        }
        CookieManager.getInstance().setAcceptCookie(true)

        val soundcloud = setOf("https://soundcloud.com", "https://*.soundcloud.com")
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        ) {
            WebViewCompat.addDocumentStartJavaScript(web, assets.open("inject.js").bufferedReader().readText(), soundcloud)
            // Same `ipc.postMessage` the desktop builds get from wry; only a bool flips here.
            WebViewCompat.addWebMessageListener(web, "ipc", soundcloud) { _, msg, _, _, _ ->
                when (msg.data) {
                    "adblock:on" -> adblock = true
                    "adblock:off" -> adblock = false
                }
            }
            WebViewCompat.addWebMessageListener(web, "soundrustFiles", soundcloud) { _, msg, _, _, _ ->
                msg.data?.let(::saveDownload)
            }
        } else {
            Toast.makeText(this, "Update Android System WebView for SoundRust's extras", Toast.LENGTH_LONG).show()
        }

        // Phones have no F1 key: this button opens the same settings panel.
        val settingsButton = ImageButton(this).apply {
            setImageResource(R.drawable.ic_tune)
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(0xB3000000.toInt()) }
            contentDescription = "SoundRust settings"
            setOnClickListener {
                web.evaluateJavascript("dispatchEvent(new KeyboardEvent('keydown', { key: 'F1' }))", null)
            }
        }
        val size = (40 * resources.displayMetrics.density).toInt()
        val margin = (12 * resources.displayMetrics.density).toInt()
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(web, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(settingsButton, FrameLayout.LayoutParams(size, size, Gravity.BOTTOM or Gravity.START).apply {
                setMargins(margin, margin, margin, margin * 10)
            })
            // Android 15 draws apps edge to edge: keep the page clear of the status and navigation bars.
            setOnApplyWindowInsetsListener { v, insets ->
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                WindowInsets.CONSUMED
            }
        }
        setContentView(root)

        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 0)
        startForegroundService(Intent(this, PlaybackService::class.java))
        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) web.loadUrl("https://soundcloud.com")
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            if (adblock && isAd(request.url.host)) {
                WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            } else null

        // SoundCloud stays in the app; other links open in the browser (or the app that handles them).
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            val host = url.host ?: ""
            if (url.scheme == "https" && (host == "soundcloud.com" || host.endsWith(".soundcloud.com"))) return false
            if (adblock && isAd(host)) return true
            openOutside(url)
            return true
        }
    }

    private fun openOutside(url: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url))
        } catch (e: Exception) {
            Toast.makeText(this, "No app can open $url", Toast.LENGTH_SHORT).show()
        }
    }

    /** Writes a track the page script downloaded (JSON: name, mime, base64 data) to Downloads. */
    private fun saveDownload(json: String) = Thread {
        try {
            val o = JSONObject(json)
            val mime = o.getString("mime")
            require(mime == "audio/mpeg" || mime == "audio/mp4") { "unexpected type $mime" }
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, o.getString("name"))
                put(MediaStore.Downloads.MIME_TYPE, mime)
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: error("Downloads is not available")
            contentResolver.openOutputStream(uri)!!.use { it.write(Base64.decode(o.getString("data"), Base64.DEFAULT)) }
        } catch (e: Exception) {
            runOnUiThread { Toast.makeText(this, "Download failed: ${e.message}", Toast.LENGTH_LONG).show() }
        }
    }.start()

    // Back goes back in SoundCloud; at the start it leaves the app running (music keeps playing).
    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (web.canGoBack()) web.goBack() else moveTaskToBack(true)
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush() // keep the login if Android kills the app
    }

    override fun onDestroy() {
        stopService(Intent(this, PlaybackService::class.java))
        web.destroy()
        super.onDestroy()
    }
}
