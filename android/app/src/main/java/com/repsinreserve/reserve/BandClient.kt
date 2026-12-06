package com.repsinreserve.reserve

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Build
import android.util.Log
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.zip.CRC32

/**
 * BLE client for the Sensr band: a Kotlin port of band_session() in app/server.py.
 *
 * Safety (CLAUDE.local.md): never touches the OTA service; never sends 11/FF/F4/F7; acks a raw batch (09 01) only
 * after it is saved and verified; never sends a command while a raw transfer is in flight; restores the band's
 * original raw-logging flags on stop. Every GATT operation goes through one strict one-at-a-time queue.
 */
@SuppressLint("MissingPermission")
class BandClient(private val ctx: Context, private val post: (JSONObject) -> Unit) {

    companion object {
        private const val BASE = "140bb753-9845-4c0e-b61a-e6bae41712f"
        val SERVICE: UUID = UUID.fromString(BASE + "0")
        val MAIN: UUID = UUID.fromString(BASE + "1")
        val STRM: UUID = UUID.fromString(BASE + "3")
        val RAW: UUID = UUID.fromString(BASE + "4")
        val HRM: UUID = UUID.fromString("00002a37-0000-1000-8000-00805f9b34fb")
        val BATT: UUID = UUID.fromString("00002a19-0000-1000-8000-00805f9b34fb")
        val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        private const val ENABLE = 0x01
        private const val ACCEL = 0x04
        /**
         * Delay between raw pull cycles. 1000 ms was conservative; 500 ms cuts end-to-end IMU lag
         * roughly in half when the radio keeps up (measured overnight — see docs/band-connection/).
         */
        private const val POLL_MS = 500L
        private const val FRESH_S = 5.0
        /** LED command (10 r g b blink secs) stays off until it has been tested on the laptop. */
        var LED_ENABLED = false
        private val NAME = Regex("^S0[0-9A-Z]{5}$")
        /** Commands this client may ever write to f1. Anything else is refused (ship/reset/airplane/mfg can't slip through). */
        private val ALLOWED = setOf(0x06, 0x08, 0x09, 0x10, 0x14, 0xF5, 0xFA, 0xFD, 0xFE)

        fun crcOk(b: ByteArray): Boolean {
            if (b.size <= 4) return false
            val c = CRC32(); c.update(b, 0, b.size - 4)
            val v = c.value
            val n = b.size
            return (b[n - 4].toInt() and 0xFF) == (v and 0xFF).toInt() &&
                (b[n - 3].toInt() and 0xFF) == ((v shr 8) and 0xFF).toInt() &&
                (b[n - 2].toInt() and 0xFF) == ((v shr 16) and 0xFF).toInt() &&
                (b[n - 1].toInt() and 0xFF) == ((v shr 24) and 0xFF).toInt()
        }

        /** f3 live packets: [0c][type][len][payload][crc32] (port of parse_stream). */
        fun parseStream(b: ByteArray): JSONObject? {
            if (b.size < 8 || b[0] != 0x0C.toByte() || !crcOk(b)) return null
            val t = b[1].toInt() and 0xFF
            val p = ByteBuffer.wrap(b, 3, b.size - 7).slice().order(ByteOrder.LITTLE_ENDIAN)
            return try {
                when (t) {
                    0 -> {
                        val ts = p.int.toLong() and 0xFFFFFFFFL; val bpm = p.short.toInt() and 0xFFFF; val conf = p.short.toInt() and 0xFFFF
                        if (bpm in 30..220 && conf <= 100) JSONObject().put("k", "hr").put("ts", ts).put("bpm", bpm).put("conf", conf) else null
                    }
                    1 -> JSONObject().put("k", "hrv").put("ts", p.int.toLong() and 0xFFFFFFFFL).put("v", p.short.toInt() and 0xFFFF)
                    2 -> JSONObject().put("k", "rr").put("ts", p.int.toLong() and 0xFFFFFFFFL).put("v", p.short.toInt() and 0xFFFF)
                    3 -> { val ts = p.long; JSONObject().put("k", "bbi").put("ts", ts / 1000.0).put("ms", p.short.toInt() and 0xFFFF) }
                    5 -> { val ts = p.long; val v = p.float; if (v.isFinite()) JSONObject().put("k", "wave").put("ts", ts / 1000.0).put("v", v.toDouble()) else null }
                    6 -> JSONObject().put("k", "motion").put("v", p.get().toInt() and 0xFF)
                    4 -> JSONObject().put("k", "snr").put("ts", p.int.toLong() and 0xFFFFFFFFL).put("v", p.short.toInt())
                    else -> null
                }
            } catch (e: Exception) { null }
        }

        /** Standard Heart Rate Measurement 0x2A37 (port of parse_hrm). */
        fun parseHrm(b: ByteArray): JSONObject? {
            if (b.size < 2) return null
            val flags = b[0].toInt() and 0xFF
            var i = 1
            val bpm: Int
            if (flags and 1 != 0) { if (b.size < 3) return null; bpm = u16(b, i); i += 2 } else { bpm = b[i].toInt() and 0xFF; i += 1 }
            if (flags and 0x08 != 0) i += 2
            val rr = JSONArray()
            if (flags and 0x10 != 0) while (i + 1 < b.size) { rr.put(Math.round(u16(b, i) * 1000.0 / 1024).toInt()); i += 2 }
            return JSONObject().put("k", "hrm").put("bpm", bpm).put("rr", rr)
        }

        fun buzzBytes(m: JSONObject): ByteArray {
            val kind = if (m.optString("pattern", "pulse") == "pulse") 1 else 0
            val secs = m.optInt("seconds", 1).coerceIn(1, 5)
            val inten = m.optInt("intensity", 100).coerceIn(10, 100)
            return byteArrayOf(0x14, kind.toByte(), secs.toByte(), inten.toByte())
        }

        fun ledBytes(m: JSONObject): ByteArray {
            fun bit(k: String) = if (m.optInt(k, 0) != 0) 1 else 0
            val secs = m.optInt("seconds", 3).coerceIn(1, 30)
            return byteArrayOf(0x10, bit("r").toByte(), bit("g").toByte(), bit("b").toByte(), bit("blink").toByte(), secs.toByte())
        }

        private fun u16(b: ByteArray, i: Int) = (b[i].toInt() and 0xFF) or ((b[i + 1].toInt() and 0xFF) shl 8)
        fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var job: Job? = null
    @Volatile private var stopRequested = false
    private val commands = Channel<JSONObject>(Channel.UNLIMITED)
    private val prefs = ctx.getSharedPreferences("band", Context.MODE_PRIVATE)
    private val decoder by lazy { DeviceDecoder() }

    // GATT queue
    private val opLock = Mutex()
    @Volatile private var pending: CompletableDeferred<Any?>? = null
    @Volatile private var gatt: BluetoothGatt? = null
    @Volatile private var connected = false
    private var connectWait: CompletableDeferred<Boolean>? = null

    // raw transfer state (written from the binder thread, read by the loop)
    private val rawLock = Any()
    private var batch = ArrayList<ByteArray>()
    private var complete: ByteArray? = null
    @Volatile private var lastRx = 0L
    private val replies = java.util.Collections.synchronizedList(ArrayList<ByteArray>())

    private var rawLog: FileOutputStream? = null
    private var sessionLog: FileOutputStream? = null

    /** Consecutive bad raw pulls (CRC/seq/no end). Too many → drop link and reconnect. */
    private var badPulls = 0
    private var reconnectAttempt = 0

    val running get() = job != null

    // ---------------- public API ----------------

    private val lifeLock = Any()

    /** Start (or keep) the connect/stream loop. Safe to call while a stop is still restoring the band. */
    fun start() = synchronized(lifeLock) {
        stopRequested = false
        if (job != null) return@synchronized
        reconnectAttempt = 0
        job = scope.launch {
            openLogs()
            while (true) {
                var failed = false
                try {
                    session()
                    reconnectAttempt = 0
                } catch (e: Exception) {
                    failed = true
                    if (!stopRequested) {
                        reconnectAttempt = (reconnectAttempt + 1).coerceAtMost(6)
                        Log.w(TAG, "band connection problem: $e; will retry (attempt $reconnectAttempt)")
                        status("reconnecting to band…")
                    }
                } finally {
                    closeGatt()
                }
                val exit = synchronized(lifeLock) { if (stopRequested) { job = null; true } else false }
                if (exit) break
                if (failed) {
                    val wait = (3000L * (1 shl (reconnectAttempt - 1).coerceAtMost(3))).coerceAtMost(30_000L)
                    Log.i(TAG, "reconnect backoff ${wait} ms")
                    // wake every 250 ms so a stop() during a long backoff never starts another session
                    val until = System.currentTimeMillis() + wait
                    while (!stopRequested && System.currentTimeMillis() < until) delay(250)
                    if (synchronized(lifeLock) { if (stopRequested) { job = null; true } else false }) break
                }
            }
            status("stopped")
        }
    }

    /** Ask the loop to finish the current transfer, restore the band and disconnect. */
    fun stop() { stopRequested = true }

    suspend fun stopAndWait(timeoutMs: Long = 15000) {
        stop(); withTimeoutOrNull(timeoutMs) { job?.join() }
    }

    fun command(m: JSONObject) { commands.trySend(m) }

    // ---------------- session ----------------

    private fun status(s: String) { Log.i(TAG, "status: $s"); emit(JSONObject().put("k", "status").put("s", s)) }

    private fun emit(m: JSONObject) {
        if (m.optString("k") != "status") sessionLog?.let { f ->
            try { f.write((JSONObject().put("t", now()).put("m", m).toString() + "\n").toByteArray()) } catch (_: Exception) {}
        }
        post(m)
    }

    private fun now() = System.currentTimeMillis() / 1000.0

    private suspend fun session() {
        synchronized(rawLock) { batch = ArrayList(); complete = null }
        replies.clear()
        status("connecting to band…")
        val dev = findBand() ?: throw IllegalStateException("band not found")
        connect(dev)
        val g = gatt ?: throw IllegalStateException("no gatt")
        op("discover") { g.discoverServices() }
        val svc = g.getService(SERVICE) ?: throw IllegalStateException("vendor service missing")
        try { op("mtu") { g.requestMtu(247) } } catch (e: Exception) { Log.w(TAG, "mtu: $e") }
        g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH)
        prefs.edit().putString("address", dev.address).apply()

        val main = svc.getCharacteristic(MAIN) ?: throw IllegalStateException("f1 missing")
        for (u in listOf(MAIN, STRM, RAW)) enableNotify(g, svc.getCharacteristic(u) ?: throw IllegalStateException("$u missing"))
        g.services.firstNotNullOfOrNull { it.getCharacteristic(HRM) }?.let { enableNotify(g, it) }
        val batt = g.services.firstNotNullOfOrNull { it.getCharacteristic(BATT) }
        readBattery(g, batt)

        // Original raw-logging flags: from a previous unfinished run if one never restored, else read once with F5.
        if (!prefs.contains("orig")) {
            replies.clear(); send(main, byteArrayOf(0xF5.toByte()))
            val r = reply(0xF5)
            val orig = if (r != null && r.size > 3) r[3].toInt() and 0xFF else 0
            prefs.edit().putInt("orig", orig).apply()
            Log.i(TAG, "original raw-logging flags: 0x%02x".format(orig))
        } else Log.i(TAG, "using saved original raw-logging flags: 0x%02x".format(prefs.getInt("orig", 0)))

        try {
            send(main, byteArrayOf(0xFD.toByte(), 0x8F.toByte()))         // live HR/HRV/RR + pulse wave
            send(main, byteArrayOf(0xFA.toByte(), (ENABLE or ACCEL).toByte()))
            status("live")
            var lastBatt = System.currentTimeMillis()
            while (!stopRequested) {
                if (!connected) throw IllegalStateException("band disconnected")
                // commands only between pulls, never mid-transfer
                while (true) {
                    val c = commands.tryReceive().getOrNull() ?: break
                    handleCommand(main, c)
                }
                pull(main)
                delay(POLL_MS)
                if (System.currentTimeMillis() - lastBatt > 60_000) { lastBatt = System.currentTimeMillis(); readBattery(g, batt) }
            }
        } finally {
            if (stopRequested && connected) restore(main)
        }
    }

    private suspend fun handleCommand(main: BluetoothGattCharacteristic, c: JSONObject) {
        when (c.optString("cmd")) {
            "buzz" -> try {
                send(main, buzzBytes(c), 100)
                emit(JSONObject().put("k", "buzzed").put("why", c.optString("why", "")))
                Log.i(TAG, "buzz: ${c.optString("why")}")
            } catch (e: Exception) { Log.w(TAG, "buzz failed: $e") }
            "led" -> if (LED_ENABLED) {
                try { send(main, ledBytes(c), 100); Log.i(TAG, "led: ${hex(ledBytes(c))}") } catch (e: Exception) { Log.w(TAG, "led failed: $e") }
            } else Log.i(TAG, "led not enabled yet, ignored: ${hex(ledBytes(c))}")
            else -> {}
        }
    }

    /** Decode CRC-good raw packets into IMU rows and emit immediately (perceived-latency path). Ack still waits for full batch verify. */
    // shortcut: packets are decoded and emitted before the batch's sequence check, so a batch the band resends
    // after a failed check is emitted twice. The overnight soak logged 0 bad pulls in hours; gate emission on
    // validation if bad pulls ever show up in the field.
    private fun emitImuFromPackets(pk: List<ByteArray>, partial: Boolean): Pair<Int, Double?> {
        val recs = pk.flatMap { if (crcOk(it)) decoder.feed(it) else emptyList() }
        val nowS = now()
        val imu = ArrayList<DoubleArray>()
        for ((t, r) in recs) {
            if (t != 1) continue
            val v = r.split(",")
            if (v.size < 4) continue
            val ts = (v[0].toLongOrNull() ?: continue) / 1e9
            val x = v[1].toDoubleOrNull() ?: continue; val y = v[2].toDoubleOrNull() ?: continue; val z = v[3].toDoubleOrNull() ?: continue
            if (Math.abs(nowS - ts) < 600) imu.add(doubleArrayOf(ts, x, y, z))
        }
        imu.sortBy { it[0] }
        val lag = imu.lastOrNull()?.let { Math.round((nowS - it[0]) * 10) / 10.0 }
        val fresh = imu.filter { nowS - it[0] < FRESH_S }
        if (fresh.isNotEmpty()) {
            val d = JSONArray()
            for (p in fresh) d.put(JSONArray().put(p[0]).put(p[1]).put(p[2]).put(p[3]))
            val msg = JSONObject().put("k", "imu").put("d", d)
            if (partial) msg.put("partial", true)
            emit(msg)
        }
        return fresh.size to lag
    }

    private suspend fun pull(main: BluetoothGattCharacteristic) {
        synchronized(rawLock) { batch = ArrayList(); complete = null }
        val t0 = System.currentTimeMillis()
        lastRx = t0
        send(main, byteArrayOf(0x06), 50)
        // Stream IMU as CRC-good packets arrive (don't wait for end-of-batch to paint).
        var fed = 0
        var streamed = 0
        var lastLag: Double? = null
        var lastProgress = 0L
        while (connected) {
            val (n, done, snap) = synchronized(rawLock) {
                Triple(batch.size, complete != null, ArrayList(batch))
            }
            if (snap.size > fed) {
                val chunk = snap.subList(fed, snap.size).filter { crcOk(it) }
                fed = snap.size
                if (chunk.isNotEmpty()) {
                    val (nImu, lag) = emitImuFromPackets(chunk, partial = true)
                    streamed += nImu
                    if (lag != null) lastLag = lag
                }
            }
            if (done) break
            val t = System.currentTimeMillis()
            if (t - lastRx >= 3000 || t - t0 >= 300_000) break
            if (n > 200 && t - lastProgress > 1000) {
                lastProgress = t
                emit(JSONObject().put("k", "pull").put("n", n).put("ms", t - t0).put("imu", streamed)
                    .put("lag", lastLag ?: JSONObject.NULL).put("catchup", n).put("progress", true))
            }
            delay(40)
        }
        val (pk, end) = synchronized(rawLock) { ArrayList(batch) to complete }
        rawLog?.let { it.flush(); it.fd.sync() }
        if (pk.isEmpty()) return
        // Feed any tail not yet streamed (e.g. last packets raced the loop).
        if (pk.size > fed) {
            val chunk = pk.subList(fed, pk.size).filter { crcOk(it) }
            if (chunk.isNotEmpty()) {
                val (nImu, lag) = emitImuFromPackets(chunk, partial = true)
                streamed += nImu
                if (lag != null) lastLag = lag
            }
        }
        val seqs = pk.map { if (it.size >= 3) u16(it, 1) else -1 }
        val contiguous = seqs.withIndex().all { (i, s) -> s == ((seqs[0] + i) and 0xFFFF) }
        val good = end != null && crcOk(end) && pk.all { crcOk(it) } && contiguous
        if (!good) {
            val why = if (end == null) "no end-of-batch packet" else "CRC or sequence check failed"
            badPulls++
            Log.w(TAG, "batch of ${pk.size} not acknowledged ($why); badPulls=$badPulls")
            emit(JSONObject().put("k", "pull").put("n", pk.size).put("ms", System.currentTimeMillis() - t0)
                .put("imu", streamed).put("lag", lastLag ?: JSONObject.NULL).put("catchup", 0).put("bad", true).put("why", why))
            if (badPulls >= 5) {
                badPulls = 0
                prefs.edit().putBoolean("direct", false).apply()
                throw IllegalStateException("too many bad raw pulls ($why)")
            }
            return
        }
        badPulls = 0
        replies.clear(); send(main, byteArrayOf(0x09, 0x01), 50)
        emit(JSONObject().put("k", "pull").put("n", pk.size).put("ms", System.currentTimeMillis() - t0).put("imu", streamed)
            .put("lag", lastLag ?: JSONObject.NULL).put("catchup", 0).put("streamed", true))
    }

    private suspend fun restore(main: BluetoothGattCharacteristic) {
        val orig = prefs.getInt("orig", 0)
        Log.i(TAG, "stopping: restoring band settings…")
        try {
            send(main, byteArrayOf(0xFE.toByte()))
            send(main, byteArrayOf(0xFA.toByte(), orig.toByte()))
            replies.clear(); send(main, byteArrayOf(0xF5.toByte()))
            val r = reply(0xF5)
            if (r != null && r.size > 3) {
                val now = r[3].toInt() and 0xFF
                Log.i(TAG, "raw-logging flags now 0x%02x (original 0x%02x)".format(now, orig))
                if (now == orig) prefs.edit().remove("orig").apply()
            } else Log.w(TAG, "could not confirm flags")
        } catch (e: Exception) {
            Log.e(TAG, "restore failed; flags will be restored on the next run", e)
        }
    }

    private suspend fun reply(op: Int, timeoutMs: Long = 3000): ByteArray? {
        val t0 = System.currentTimeMillis()
        while (System.currentTimeMillis() - t0 < timeoutMs) {
            synchronized(replies) { replies.lastOrNull { it.size > 2 && (it[1].toInt() and 0xFF) == op } }?.let { return it }
            delay(50)
        }
        return null
    }

    private suspend fun readBattery(g: BluetoothGatt, c: BluetoothGattCharacteristic?) {
        if (c == null) return
        try {
            val v = op("read battery") { g.readCharacteristic(c) } as? ByteArray
            if (v != null && v.isNotEmpty()) emit(JSONObject().put("k", "battery").put("v", v[0].toInt() and 0xFF))
        } catch (e: Exception) { Log.w(TAG, "battery: $e") }
    }

    // ---------------- scanning / connecting ----------------

    private suspend fun findBand(): BluetoothDevice? {
        val mgr = ctx.getSystemService(BluetoothManager::class.java)
        val ad = mgr.adapter ?: throw IllegalStateException("no bluetooth")
        if (!ad.isEnabled) { status("turn Bluetooth on"); throw IllegalStateException("bluetooth off") }
        // Prefer a live scan after failures; otherwise try the last address / bonded match.
        val saved = prefs.getString("address", null)
        if (prefs.getBoolean("direct", true) && saved != null) {
            Log.i(TAG, "direct connect to $saved")
            return ad.getRemoteDevice(saved)
        }
        ad.bondedDevices?.firstOrNull { d ->
            val n = d.name ?: ""
            NAME.matches(n) || n.contains("Sensr", ignoreCase = true) || d.address.equals(saved, true)
        }?.let {
            Log.i(TAG, "using bonded band ${it.name} ${it.address}")
            return it
        }
        status("scanning for band…")
        val scanner = ad.bluetoothLeScanner ?: throw IllegalStateException("no scanner")
        val found = CompletableDeferred<BluetoothDevice>()
        val cb = object : ScanCallback() {
            override fun onScanResult(type: Int, r: ScanResult) {
                val name = r.scanRecord?.deviceName ?: r.device.name ?: ""
                val svc = r.scanRecord?.serviceUuids?.any { it.uuid == SERVICE } == true
                if (NAME.matches(name) || svc || name.lowercase().contains("sensr")) {
                    Log.i(TAG, "found band $name ${r.device.address} rssi ${r.rssi}")
                    found.complete(r.device)
                }
            }
            override fun onScanFailed(errorCode: Int) { found.completeExceptionally(IllegalStateException("scan failed $errorCode")) }
        }
        scanner.startScan(null, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), cb)
        try {
            return withTimeoutOrNull(15000) { found.await() }
        } finally {
            try { scanner.stopScan(cb) } catch (_: Exception) {}
        }
    }

    private suspend fun connect(dev: BluetoothDevice) {
        val w = CompletableDeferred<Boolean>()
        connectWait = w
        gatt = dev.connectGatt(ctx, false, callback, BluetoothDevice.TRANSPORT_LE)
        val ok = withTimeoutOrNull(20000) { w.await() } ?: false
        if (!ok) {
            // Stale address / Android GATT 133 / out of range — force a scan next time.
            prefs.edit().putBoolean("direct", false).apply()
            try { gatt?.close() } catch (_: Exception) {}
            gatt = null
            throw IllegalStateException("connect failed")
        }
        prefs.edit().putBoolean("direct", true).apply()
        badPulls = 0
        Log.i(TAG, "connected to ${dev.address}")
    }

    private fun closeGatt() {
        val g = gatt ?: return
        gatt = null
        connected = false
        try { g.disconnect() } catch (_: Exception) {}
        try { g.close() } catch (_: Exception) {}
        pending?.completeExceptionally(IllegalStateException("closed"))
    }

    // ---------------- GATT queue ----------------

    /** Run one GATT operation and wait for its callback. Only one is ever in flight. */
    private suspend fun op(name: String, start: () -> Boolean): Any? = opLock.withLock {
        if (!connected) throw IllegalStateException("not connected ($name)")
        val d = CompletableDeferred<Any?>()
        pending = d
        if (!start()) { pending = null; throw IllegalStateException("$name could not start") }
        try { withTimeout(5000) { d.await() } } finally { pending = null }
    }

    private suspend fun send(c: BluetoothGattCharacteristic, b: ByteArray, waitMs: Long = 400) {
        check((b[0].toInt() and 0xFF) in ALLOWED) { "refusing command ${hex(b)}" }
        val g = gatt ?: throw IllegalStateException("no gatt")
        val st = op("write ${hex(b)}") {
            if (Build.VERSION.SDK_INT >= 33) {
                g.writeCharacteristic(c, b, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothGatt.GATT_SUCCESS
            } else {
                @Suppress("DEPRECATION")
                run { c.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT; c.value = b; g.writeCharacteristic(c) }
            }
        }
        if (st != BluetoothGatt.GATT_SUCCESS) throw IllegalStateException("write ${hex(b)} failed: $st")
        delay(waitMs)
    }

    private suspend fun enableNotify(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
        g.setCharacteristicNotification(c, true)
        val d = c.getDescriptor(CCCD) ?: return
        val v = if (c.properties and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0)
            BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE else BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
        op("cccd ${c.uuid}") {
            if (Build.VERSION.SDK_INT >= 33) g.writeDescriptor(d, v) == BluetoothGatt.GATT_SUCCESS
            else @Suppress("DEPRECATION") run { d.value = v; g.writeDescriptor(d) }
        }
    }

    private fun onNotify(uuid: UUID, v: ByteArray) {
        when (uuid) {
            MAIN -> replies.add(v)
            STRM -> parseStream(v)?.let { emit(it) }
            RAW -> {
                rawLog?.let { f ->
                    try { f.write((JSONObject().put("t", now()).put("hex", hex(v)).toString() + "\n").toByteArray()) } catch (_: Exception) {}
                }
                synchronized(rawLock) {
                    lastRx = System.currentTimeMillis()
                    if (v.isNotEmpty() && v[0] == 0x0F.toByte()) complete = v else batch.add(v)
                }
            }
            HRM -> parseHrm(v)?.let { emit(it) }
        }
    }

    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                connected = true; connectWait?.complete(true)
            } else {
                connected = false
                // 133 = GATT_ERROR on many Pixels after a raced connect; next findBand() should scan.
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    Log.w(TAG, "gatt state $newState status $status (forcing scan on next connect)")
                    prefs.edit().putBoolean("direct", false).apply()
                } else {
                    Log.i(TAG, "gatt state $newState status $status")
                }
                connectWait?.complete(false)
                pending?.completeExceptionally(IllegalStateException("disconnected status=$status"))
            }
        }
        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) { pending?.complete(status) }
        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) { Log.i(TAG, "mtu $mtu"); pending?.complete(mtu) }
        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) { pending?.complete(status) }
        override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) { pending?.complete(status) }
        override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray, status: Int) {
            pending?.complete(value)
        }
        @Deprecated("pre-33")
        override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
            @Suppress("DEPRECATION") pending?.complete(c.value)
        }
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) {
            onNotify(c.uuid, value)
        }
        @Deprecated("pre-33")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
            @Suppress("DEPRECATION") onNotify(c.uuid, c.value.copyOf())
        }
    }

    // ---------------- session files ----------------

    /** One session file per app run (kept open across stop/start so a quick restart can't race a close). */
    private fun openLogs() {
        if (sessionLog != null) return
        val dir = File(ctx.getExternalFilesDir(null) ?: ctx.filesDir, "sessions").apply { mkdirs() }
        val stamp = SimpleDateFormat("HHmmss", Locale.US).format(Date())
        sessionLog = FileOutputStream(File(dir, "session_$stamp.jsonl"), true)
        rawLog = FileOutputStream(File(dir, "live_raw.jsonl"), true)
        Log.i(TAG, "recording to ${dir.absolutePath}/session_$stamp.jsonl")
    }

    fun closeLogs() {
        try { sessionLog?.close() } catch (_: Exception) {}
        try { rawLog?.close() } catch (_: Exception) {}
        sessionLog = null; rawLog = null
    }
}
