package com.repsinreserve.reserve

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.util.Locale

const val TAG = "Reserve"

class MainActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private lateinit var modeBtn: TextView
    private lateinit var band: BandClient
    private lateinit var replayer: Replayer
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pageReady = false
    private var started = false
    /** Demo mode plays the bundled recording instead of talking to the band. */
    private var demo = false

    // Messages to the page are batched: at most one evaluateJavascript per FLUSH_MS, whatever the stream rate.
    private val main = Handler(Looper.getMainLooper())
    private val outbox = ArrayList<String>()
    private var flushScheduled = false
    private val flush = Runnable { flushOutbox() }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        demo = intent.getBooleanExtra("demo", false)

        band = BandClient(applicationContext) { post(it) }
        replayer = Replayer(applicationContext) { post(it) }

        val root = FrameLayout(this)
        root.setBackgroundColor(BG)
        web = WebView(this)
        root.addView(web, FrameLayout.LayoutParams(-1, -1))
        modeBtn = TextView(this).apply {
            setTextColor(Color.parseColor("#cfd6e4"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            val p = dp(10); setPadding(dp(14), p, dp(14), p)
            background = GradientDrawable().apply { cornerRadius = dp(18).toFloat(); setColor(Color.parseColor("#cc232833")) }
            alpha = 0.85f
            setOnClickListener { setDemo(!demo) }
        }
        root.addView(modeBtn, FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM or Gravity.END).apply { setMargins(0, 0, dp(12), dp(12)) })
        setContentView(root)
        // targetSdk 35 is edge-to-edge: keep the dashboard clear of the status and navigation bars
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(b.left, b.top, b.right, b.bottom); insets
        }
        updateModeBtn()

        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.mediaPlaybackRequiresUserGesture = false
        web.setBackgroundColor(BG)
        web.addJavascriptInterface(Bridge(), "ReserveNative")
        web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                val line = "js ${m.messageLevel()}: ${m.message()} (${m.sourceId().substringAfterLast('/')}:${m.lineNumber()})"
                if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR) Log.e(TAG, line) else Log.d(TAG, line)
                return true
            }
        }
        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                pageReady = true
                Log.i(TAG, "dashboard loaded: $url")
                scheduleFlush()
            }
        }
        web.loadUrl("file:///android_asset/web/ui.html")

        tts = TextToSpeech(this) { st ->
            ttsReady = st == TextToSpeech.SUCCESS
            if (ttsReady) tts?.language = Locale.US
            Log.i(TAG, "tts ready: $ttsReady")
        }

        if (BuildConfig.DEBUG) Thread { DecoderCheck.run(this) }.start()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.hasExtra("demo")) setDemo(intent.getBooleanExtra("demo", false))
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun updateModeBtn() { modeBtn.text = if (demo) "Use band" else "Demo" }

    private fun setDemo(on: Boolean) {
        if (on == demo) return
        demo = on
        Log.i(TAG, "mode: ${if (demo) "demo replay" else "band"}")
        updateModeBtn()
        if (started) { stopSources(); startSources() }
    }

    private fun startSources() {
        if (demo) replayer.start()
        else if (hasPerms()) band.start() else requestPermissions(perms(), 1)
    }

    private fun stopSources() {
        replayer.stop()
        band.stop()   // finishes the current transfer, restores the band's flags, disconnects
    }

    /** Send one message to the dashboard: the same JSON the laptop server broadcasts over its WebSocket. */
    fun post(msg: JSONObject) {
        val s = msg.toString()
        synchronized(outbox) {
            if (!pageReady && msg.optString("k") !in setOf("status", "battery")) return
            outbox.add(s)
        }
        main.post { scheduleFlush() }
    }

    private fun scheduleFlush() {
        if (flushScheduled || !pageReady) return
        flushScheduled = true
        main.postDelayed(flush, FLUSH_MS)
    }

    private fun flushOutbox() {
        flushScheduled = false
        val batch = synchronized(outbox) { if (outbox.isEmpty()) return; ArrayList(outbox).also { outbox.clear() } }
        val js = StringBuilder("(function(f){if(!f)return;")
        for (m in batch) js.append("f(").append(m).append(");")
        js.append("})(window.onReserveMessage)")
        web.evaluateJavascript(js.toString(), null)
    }

    fun onCommand(m: JSONObject) {
        when (m.optString("cmd")) {
            "say" -> say(m.optString("text"))
            "buzz", "led" -> if (demo) replayer.command(m) else band.command(m)
            else -> {}
        }
    }

    fun say(text: String) {
        Log.i(TAG, "say: $text${if (ttsReady) "" else " (tts not ready)"}")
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
        started = true
        startSources()
    }

    override fun onRequestPermissionsResult(code: Int, p: Array<out String>, r: IntArray) {
        super.onRequestPermissionsResult(code, p, r)
        if (demo) return
        if (hasPerms()) band.start()
        else post(JSONObject().put("k", "status").put("s", "Bluetooth permission needed (or tap Demo)"))
    }

    override fun onStop() {
        started = false
        stopSources()
        super.onStop()
    }

    override fun onDestroy() {
        tts?.shutdown()
        web.destroy()
        super.onDestroy()
    }

    companion object {
        private const val FLUSH_MS = 50L
        private val BG = Color.parseColor("#0f1115")
    }
}
