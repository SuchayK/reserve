package com.repsinreserve.reserve

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.util.Log
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONObject
import java.util.Locale

const val TAG = "Reserve"

class MainActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    @Volatile private var pageReady = false
    private lateinit var band: BandClient
    private val pendingMsgs = ArrayList<JSONObject>()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        band = BandClient(applicationContext) { post(it) }
        web = WebView(this)
        setContentView(web)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.mediaPlaybackRequiresUserGesture = false
        web.setBackgroundColor(0xFF0F1115.toInt())
        web.addJavascriptInterface(Bridge(), "ReserveNative")
        web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                Log.d(TAG, "js: ${m.message()} (${m.sourceId()}:${m.lineNumber()})"); return true
            }
        }
        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                view.evaluateJavascript(SHIM, null)
                pageReady = true
                synchronized(pendingMsgs) { pendingMsgs.forEach { post(it) }; pendingMsgs.clear() }
                Log.i(TAG, "dashboard loaded: $url")
            }
        }
        web.loadUrl("file:///android_asset/web/ui.html")

        tts = TextToSpeech(this) { st ->
            ttsReady = st == TextToSpeech.SUCCESS
            if (ttsReady) tts?.language = Locale.US
        }

        if (BuildConfig.DEBUG) Thread { DecoderCheck.run(this) }.start()
    }

    /** Send one message to the dashboard, same JSON the laptop server broadcasts over its WebSocket. */
    fun post(msg: JSONObject) {
        if (!pageReady) {   // keep the latest status/battery so the page shows them once loaded
            if (msg.optString("k") in setOf("status", "battery")) synchronized(pendingMsgs) { pendingMsgs.add(msg) }
            return
        }
        val js = "window.onReserveMessage && window.onReserveMessage(${msg})"
        web.post { web.evaluateJavascript(js, null) }
    }

    fun onCommand(m: JSONObject) {
        when (m.optString("cmd")) {
            "say" -> say(m.optString("text"))
            "buzz", "led" -> band.command(m)
            else -> {}
        }
    }

    fun say(text: String) {
        if (text.isBlank() || !ttsReady) return
        tts?.speak(text, TextToSpeech.QUEUE_ADD, null, "say-${System.nanoTime()}")
    }

    inner class Bridge {
        @JavascriptInterface
        fun send(json: String) {
            val m = try { JSONObject(json) } catch (e: Exception) { return }
            runOnUiThread { onCommand(m) }
        }
    }

    private fun perms(): Array<String> =
        if (Build.VERSION.SDK_INT >= 31) arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)

    private fun hasPerms() = perms().all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }

    override fun onStart() {
        super.onStart()
        if (hasPerms()) band.start() else requestPermissions(perms(), 1)
    }

    override fun onRequestPermissionsResult(code: Int, p: Array<out String>, r: IntArray) {
        super.onRequestPermissionsResult(code, p, r)
        if (hasPerms()) band.start()
        else post(JSONObject().put("k", "status").put("s", "Bluetooth permission needed"))
    }

    override fun onStop() {
        // leaving the app: finish the current transfer, restore the band's logging flags, disconnect
        band.stop()
        super.onStop()
    }

    override fun onDestroy() {
        tts?.shutdown()
        web.destroy()
        super.onDestroy()
    }

    companion object {
        /**
         * Fallback transport for a ui.html that predates the native switch: route messages into handle()
         * and commands into the bridge. A ui.html with its own window.onReserveMessage is left alone.
         */
        const val SHIM = """
(function(){
  if (window.onReserveMessage) return;
  try { if (typeof ws !== 'undefined' && ws) { ws.onclose = null; ws.close(); } } catch (e) {}
  window.connect = function(){};
  window.send = function(o){ ReserveNative.send(JSON.stringify(o)); };
  window.onReserveMessage = function(m){ handle(m); };
  if (typeof setStatus === 'function') setStatus('phone app', '');
})();
"""
    }
}
