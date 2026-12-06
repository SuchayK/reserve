package com.repsinreserve.reserve

import android.content.Context
import android.util.Log
import org.json.JSONObject

/** Debug-only: decode the recorded packets in assets and log the first IMU rows (compare with tests/test_protocol.py). */
object DecoderCheck {
    private val EXPECTED = listOf(
        "1796542222144000000,-0.270352,-0.40016,-0.894016",
        "1796542222164000000,-0.28304,-0.35624,-0.877424",
        "1796542222184000000,-0.24790399999999999,-0.389424,-1.008208",
    )

    fun run(ctx: Context) {
        try {
            val lines = ctx.assets.open("raw_packets.jsonl").bufferedReader().readLines()
            val imu = ArrayList<String>()
            var total = 0
            DeviceDecoder().use { d ->
                for (l in lines) {
                    if (l.isBlank()) continue
                    val recs = d.feed(hex(JSONObject(l).getString("hex")))
                    total += recs.size
                    recs.filter { it.first == 1 }.forEach { imu.add(it.second) }
                }
                total += d.flush().size
            }
            imu.take(3).forEach { Log.i(TAG, "decoder imu: $it") }
            val ok = imu.take(3) == EXPECTED
            Log.i(TAG, "decoder check ${if (ok) "PASS" else "FAIL"}: ${lines.size} packets, $total records, ${imu.size} imu rows")
        } catch (e: Exception) {
            Log.e(TAG, "decoder check error", e)
        }
    }

    fun hex(s: String) = ByteArray(s.length / 2) { i -> s.substring(2 * i, 2 * i + 2).toInt(16).toByte() }
}
