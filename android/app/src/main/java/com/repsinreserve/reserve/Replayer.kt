package com.repsinreserve.reserve

import android.content.Context
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * Demo mode: plays a recorded session (assets/demo/demo_curls.jsonl) through the dashboard at real speed,
 * with the same timing as replay() in app/server.py: band timestamps are shifted so the charts scroll in
 * real time, and the recording loops with a 2 s gap. Buzz commands are answered with {k:"buzzed", sim:true}.
 */
class Replayer(private val ctx: Context, private val post: (JSONObject) -> Unit) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var job: Job? = null
    val running get() = job?.isActive == true

    fun start(asset: String = "demo/demo_curls.jsonl") {
        if (running) return
        val rows = ctx.assets.open(asset).bufferedReader().readLines()
            .filter { it.isNotBlank() }
            .map { JSONObject(it) }
            .filter { it.getJSONObject("m").optString("k") != "status" }
        if (rows.isEmpty()) return
        Log.i(TAG, "replaying ${rows.size} messages from $asset (%.1f min), looping".format((rows.last().getDouble("t") - rows[0].getDouble("t")) / 60))
        job = scope.launch {
            while (isActive) {
                post(JSONObject().put("k", "status").put("s", "replay"))
                val t0 = rows[0].getDouble("t")
                val w0 = System.currentTimeMillis() / 1000.0
                val shift = w0 - t0
                for (r in rows) {
                    if (!isActive) return@launch
                    val wait = (r.getDouble("t") - t0) - (System.currentTimeMillis() / 1000.0 - w0)
                    if (wait > 0) delay((wait * 1000).toLong())
                    post(shifted(JSONObject(r.getJSONObject("m").toString()), shift))
                }
                delay(2000)
            }
        }
    }

    fun stop() { job?.cancel(); job = null }

    /** Buzz/LED while replaying: nothing to send, tell the page it would have happened. */
    fun command(m: JSONObject) {
        when (m.optString("cmd")) {
            "buzz" -> {
                Log.i(TAG, "(replay) would buzz the band: ${BandClient.hex(BandClient.buzzBytes(m))} ${m.optString("why")}")
                post(JSONObject().put("k", "buzzed").put("why", m.optString("why", "")).put("sim", true))
            }
            "led" -> Log.i(TAG, "(replay) would set LED: ${BandClient.hex(BandClient.ledBytes(m))}")
        }
    }

    private fun shifted(m: JSONObject, shift: Double): JSONObject {
        when (m.optString("k")) {
            "imu" -> {
                val d = m.getJSONArray("d"); val out = JSONArray()
                for (i in 0 until d.length()) {
                    val p = d.getJSONArray(i); val q = JSONArray().put(p.getDouble(0) + shift)
                    for (j in 1 until p.length()) q.put(p.get(j))
                    out.put(q)
                }
                m.put("d", out)
            }
            "wave", "bbi" -> if (m.has("ts")) m.put("ts", m.getDouble("ts") + shift)
        }
        return m
    }
}
