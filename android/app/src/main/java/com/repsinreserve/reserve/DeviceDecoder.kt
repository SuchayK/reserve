package com.repsinreserve.reserve

import com.sensorbio.sensorbiosdk.devicepackets.SB_DeviceDataParserJni as Jni
import java.io.Closeable
import java.nio.ByteBuffer

/**
 * Sensor Bio's raw-packet decoder, called the same way their SDK's SB_DeviceDataParser does.
 * Feed whole f4 packets (0x0E header and CRC included). Output records are CSV rows: "ts_ns,v1,v2,...".
 * Record types: 0 ppg, 1 imu, 2 gyro, ... (same as app/sbddp.py TYPE_NAMES).
 */
class DeviceDecoder : Closeable {
    private var handle = Jni.nativeAllocate()
    private val cap = maxOf(1 shl 17, Jni.nativeMinOutputCapacity())
    private val input = ByteBuffer.allocateDirect(1 shl 17)
    private val output = ByteBuffer.allocateDirect(cap)
    private val copy = ByteArray(cap)
    private val result = IntArray(2)

    init {
        check(handle != 0L) { "device_data_parser state allocation failed" }
        Jni.nativeInit(handle)
        Jni.nativeClearWarnings(handle)
    }

    fun feed(bytes: ByteArray): List<Pair<Int, String>> {
        val out = ArrayList<Pair<Int, String>>()
        var pos = 0
        while (pos < bytes.size) {
            val n = minOf(input.capacity(), bytes.size - pos)
            input.clear(); input.put(bytes, pos, n)
            var used = 0
            while (true) {
                val rc = Jni.nativeFeed(handle, input, used, n - used, output, result)
                if (rc < 0) return out
                deliver(result[1], out)
                used += result[0]
                if (rc == 0) break
            }
            pos += n
        }
        return out
    }

    fun flush(): List<Pair<Int, String>> {
        val out = ArrayList<Pair<Int, String>>()
        while (true) {
            val rc = Jni.nativeFlush(handle, output, result)
            if (rc < 0) break
            deliver(result[1], out)
            if (rc == 0) break
        }
        return out
    }

    /** Output framing: [type u8][len u16 LE][csv bytes] repeated. */
    private fun deliver(n: Int, out: MutableList<Pair<Int, String>>) {
        if (n <= 0) return
        output.position(0); output.get(copy, 0, n)
        var i = 0
        while (i + 3 <= n) {
            val type = copy[i].toInt() and 0xFF
            val len = (copy[i + 1].toInt() and 0xFF) or ((copy[i + 2].toInt() and 0xFF) shl 8)
            val start = i + 3
            if (len == 0 || start + len > n) return
            out.add(type to String(copy, start, len, Charsets.UTF_8).trimEnd('\n'))
            i = start + len
        }
    }

    override fun close() {
        if (handle != 0L) { Jni.nativeFree(handle); handle = 0L }
    }
}
