#!/usr/bin/env python3
"""
Live Sensor Bio dashboard server.

  python app/server.py [--address <BAND-ADDRESS>]      # live from the band
  python app/server.py --replay app/sessions/demo_curls.jsonl   # recorded set, no band needed
  -> opens http://localhost:8000/ui.html?ws=8765  (UI)   websocket ws://localhost:8765 (data)

What it streams:
  * instantly (band's live stream, f3 + standard Heart Rate profile):
      heart rate, beat-to-beat intervals, breathing rate, PPG pulse wave (12.5 Hz), motion state
  * every ~1.5 s (raw logging, decoded by Sensor Bio's own parser running in an emulator):
      accelerometer X/Y/Z at 50 Hz, PPG green at 50 Hz

Raw pulls follow the SDK's flow: pull a batch, save it to live_raw.jsonl, verify CRCs and sequence,
then acknowledge (09 01). An unverified batch is never acknowledged.
On exit (Ctrl-C) it stops the manual PPG stream and restores the band's original raw-logging flags.
Never sent: ship mode, reset, airplane, manufacturing, anything on the OTA service.
"""
import argparse, asyncio, functools, signal, http.server, json, os, struct, threading, time, webbrowser, zlib
from concurrent.futures import ThreadPoolExecutor

from bleak import BleakClient
import websockets

from sbddp import Decoder

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = "140bb753-9845-4c0e-b61a-e6bae41712f"
MAIN, DATA, STRM, RAW = BASE + "1", BASE + "2", BASE + "3", BASE + "4"
HRM = "00002a37-0000-1000-8000-00805f9b34fb"
BATT = "00002a19-0000-1000-8000-00805f9b34fb"
ENABLE, PPG, ACCEL = 0x01, 0x02, 0x04

CLIENTS = set()
LOOP = None


def find_parser():
    for p in (os.path.join(HERE, "vendor", "libdevicedataparserjni.so"), os.path.join(HERE, "libdevicedataparserjni.so")):
        if os.path.exists(p): return p
    raise SystemExit("Sensor Bio parser library not found: run  python scripts/fetch_parser.py  first")


def crc_ok(b):
    return len(b) > 4 and zlib.crc32(b[:-4]).to_bytes(4, "little") == b[-4:]


SESSION = None


def broadcast(msg):
    s = json.dumps(msg)
    if SESSION is not None and msg.get("k") != "status":
        SESSION.write(json.dumps({"t": time.time(), "m": msg}) + "\n")
    for c in list(CLIENTS):
        LOOP.create_task(_safe_send(c, s))


async def _safe_send(c, s):
    try:
        await c.send(s)
    except Exception:
        CLIENTS.discard(c)


CMDQ = None   # commands from the dashboard (e.g. haptic buzz), consumed by the band loop


async def ws_handler(ws, *_):
    CLIENTS.add(ws)
    try:
        async for raw in ws:
            try: m = json.loads(raw)
            except ValueError: continue
            if m.get("cmd") == "buzz" and CMDQ is not None:
                CMDQ.put_nowait(m)
            elif m.get("cmd") == "led" and CMDQ is not None and LED_ON:   # user LED (see led_bytes)
                CMDQ.put_nowait(m)
    except Exception:
        pass
    finally:
        CLIENTS.discard(ws)


def buzz_bytes(m):
    """SDK hapticMotor: [0x14, type (0 = on, 1 = pulse), seconds, intensity]"""
    kind = 1 if m.get("pattern", "pulse") == "pulse" else 0
    secs = max(1, min(5, int(m.get("seconds", 1))))
    inten = max(10, min(100, int(m.get("intensity", 100))))
    return bytes([0x14, kind, secs, inten])


# ---- user LED (plan item 2). Disable with --no-led. ----
LED_ON = True


def led_bytes(m):
    """SDK userLed: [0x10, red, green, blue, blink, seconds]; each colour and blink is 0 or 1"""
    on = lambda k: 1 if m.get(k) else 0
    secs = max(1, min(30, int(m.get("seconds", 3))))
    return bytes([0x10, on("r"), on("g"), on("b"), on("blink"), secs])


def cmd_bytes(m):
    return led_bytes(m) if m.get("cmd") == "led" else buzz_bytes(m)


def serve_http(port):
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=HERE)
    h.log_message = lambda *a, **k: None
    http.server.ThreadingHTTPServer(("localhost", port), h).serve_forever()


def parse_stream(b):
    """f3 live packets: [0c][type][len][payload][crc32]"""
    if len(b) < 8 or b[0] != 0x0C or not crc_ok(b):
        return None
    t, p = b[1], b[3:-4]
    try:
        if t == 0:
            ts, bpm, conf = struct.unpack_from("<IHH", p)
            return {"k": "hr", "ts": ts, "bpm": bpm, "conf": conf} if 30 <= bpm <= 220 and conf <= 100 else None
        if t == 1: ts, v = struct.unpack_from("<IH", p); return {"k": "hrv", "ts": ts, "v": v}
        if t == 2: ts, v = struct.unpack_from("<IH", p); return {"k": "rr", "ts": ts, "v": v}
        if t == 3: ts, v = struct.unpack_from("<QH", p); return {"k": "bbi", "ts": ts / 1000, "ms": v}
        if t == 5: ts, v = struct.unpack_from("<Qf", p); return {"k": "wave", "ts": ts / 1000, "v": v}
        if t == 6: return {"k": "motion", "v": p[0]}
        if t == 4: ts, v = struct.unpack_from("<Ih", p); return {"k": "snr", "ts": ts, "v": v}
    except struct.error:
        return None
    return None


def parse_hrm(b):
    flags = b[0]; i = 1
    if flags & 1: bpm = struct.unpack_from("<H", b, i)[0]; i += 2
    else: bpm = b[i]; i += 1
    if flags & 0x08: i += 2
    rr = []
    if flags & 0x10:
        while i + 1 < len(b): rr.append(round(struct.unpack_from("<H", b, i)[0] * 1000 / 1024)); i += 2
    return {"k": "hrm", "bpm": bpm, "rr": rr}


async def replay(a, stop):
    """Play a recorded session through the dashboard (demo backup). Loops until Ctrl-C."""
    rows = [json.loads(l) for l in open(a.replay) if l.strip()]
    rows = [r for r in rows if r["m"].get("k") != "status"]
    if not rows:
        print(f"nothing to replay: {a.replay} has no recorded messages"); return
    print(f"replaying {len(rows)} messages from {a.replay} ({(rows[-1]['t'] - rows[0]['t']) / 60:.1f} min), looping")
    while not stop.is_set():
        while not CLIENTS and not stop.is_set(): await asyncio.sleep(0.2)
        broadcast({"k": "status", "s": "replay"})
        t0, w0 = rows[0]["t"], time.time()
        for r in rows:
            if stop.is_set(): return
            delay = (r["t"] - t0) - (time.time() - w0)
            if delay > 0: await asyncio.sleep(delay)
            m = dict(r["m"])
            if m.get("k") == "imu":   # shift band timestamps so the charts scroll in real time
                m["d"] = [[p[0] + (w0 - t0)] + p[1:] for p in m["d"]]
            if m.get("k") in ("wave", "bbi") and "ts" in m: m["ts"] += (w0 - t0)
            broadcast(m)
            while not CMDQ.empty():
                c = CMDQ.get_nowait()
                if c.get("cmd") == "led": print("(replay) would set the band LED:", led_bytes(c).hex(), c.get("why", "")); continue
                print("(replay) would buzz the band:", buzz_bytes(c).hex(), c.get("why", ""))
                broadcast({"k": "buzzed", "why": c.get("why", ""), "sim": True})
        await asyncio.sleep(2)


async def main(a):
    global LOOP, SESSION, CMDQ
    LOOP = asyncio.get_running_loop()
    CMDQ = asyncio.Queue()
    stop = asyncio.Event()
    LOOP.add_signal_handler(signal.SIGINT, stop.set)
    threading.Thread(target=serve_http, args=(a.http_port,), daemon=True).start()

    url = f"http://localhost:{a.http_port}/ui.html?ws={a.ws_port}"
    async with websockets.serve(ws_handler, "localhost", a.ws_port):
        print(f"dashboard: {url}")
        if not a.no_browser:
            webbrowser.open(url)
        if a.replay:
            await replay(a, stop); return
        os.makedirs(os.path.join(HERE, "sessions"), exist_ok=True)
        spath = os.path.join(HERE, "sessions", time.strftime("session_%H%M%S.jsonl"))
        SESSION = open(spath, "a"); print(f"recording dashboard data to {spath} (replay later with --replay)")
        dec = Decoder(find_parser())
        pool = ThreadPoolExecutor(1)
        rawlog = open(os.path.join(HERE, "sessions", "live_raw.jsonl"), "a")
        st = {"orig": None}
        while not stop.is_set():
            try:
                await band_session(a, stop, st, dec, pool, rawlog)
            except Exception as e:
                if stop.is_set(): break
                print(f"band connection problem: {e!r}; retrying in 3 s (Ctrl-C to quit)")
                broadcast({"k": "status", "s": "reconnecting to band…"})
                await asyncio.sleep(3)
        rawlog.close(); SESSION.close()
        print(f"session saved: {spath}")


async def band_session(a, stop, st, dec, pool, rawlog):
    st.update({"batch": [], "complete": None, "replies": []})

    def status(s):
        print(s); broadcast({"k": "status", "s": s})

    status("connecting to band…")
    async with BleakClient(a.address, timeout=20) as c:
        def on_main(_, d): st["replies"].append(bytes(d))

        def on_strm(_, d):
            m = parse_stream(bytes(d))
            if m: broadcast(m)

        def on_raw(_, d):
            b = bytes(d)
            rawlog.write(json.dumps({"t": time.time(), "hex": b.hex()}) + "\n")
            st["last_rx"] = time.time()
            if b[:1] == b"\x0f": st["complete"] = b
            else: st["batch"].append(b)

        def on_hrm(_, d): broadcast(parse_hrm(bytes(d)))

        await c.start_notify(MAIN, on_main)
        await c.start_notify(STRM, on_strm)
        await c.start_notify(RAW, on_raw)
        await c.start_notify(HRM, on_hrm)

        async def send(b, wait=0.4):
            await c.write_gatt_char(MAIN, b, response=True)
            await asyncio.sleep(wait)

        async def reply(op, timeout=3):
            t0 = time.time()
            while time.time() - t0 < timeout:
                for r in reversed(st["replies"]):
                    if len(r) > 2 and r[1] == op: return r
                await asyncio.sleep(0.05)
            return None

        try: broadcast({"k": "battery", "v": (await c.read_gatt_char(BATT))[0]})
        except Exception: pass

        if st["orig"] is None:   # remember the band's own setting from the first connection only
            st["replies"].clear(); await send(bytes([0xF5]))
            r = await reply(0xF5); st["orig"] = r[3] if r and len(r) > 3 else 0x00
            print(f"original raw-logging flags: {st['orig']:#04x}")
        try:
            await send(bytes([0xFD, 0x8F]))                       # live HR/HRV/RR/SpO2 + pulse wave
            if not a.no_raw:
                await send(bytes([0xFA, ENABLE | ACCEL]))   # continuous accel logging (raw PPG isn't drawn; skipping it keeps batches small)
            status("live")
            last_batt = time.time()
            while not stop.is_set():
                if not c.is_connected: raise ConnectionError("band disconnected")
                while not CMDQ.empty():
                    cmd = CMDQ.get_nowait()
                    try:
                        await send(cmd_bytes(cmd), wait=0.1)
                        if cmd.get("cmd") == "led": print("led:", cmd_bytes(cmd).hex(), cmd.get("why", "")); continue
                        broadcast({"k": "buzzed", "why": cmd.get("why", "")}); print("buzz:", cmd.get("why", ""))
                    except Exception as e:
                        print(f"{cmd.get('cmd')} failed:", e)
                if a.no_raw:
                    await asyncio.sleep(1)
                else:
                    st["batch"], st["complete"] = [], None
                    t0 = time.time()
                    st["last_rx"] = time.time()
                    await send(bytes([0x06]), wait=0.05)
                    # wait for the end-of-batch packet; a catch-up batch can take a while, so only give up
                    # after 3 s with no packets at all (never send another command mid-transfer)
                    while st["complete"] is None and time.time() - st["last_rx"] < 3 and time.time() - t0 < 300 and c.is_connected:
                        await asyncio.sleep(0.05)
                        if len(st["batch"]) > 200 and int(time.time() * 2) % 4 == 0:
                            broadcast({"k": "pull", "n": len(st["batch"]), "ms": round((time.time() - t0) * 1000), "imu": 0,
                                       "lag": None, "catchup": len(st["batch"])})
                    pk = st["batch"]
                    rawlog.flush(); os.fsync(rawlog.fileno())
                    seqs = [int.from_bytes(p[1:3], "little") for p in pk]
                    good = (st["complete"] is not None and crc_ok(st["complete"]) and all(map(crc_ok, pk))
                            and seqs == list(range(seqs[0], seqs[0] + len(seqs)))) if seqs else False
                    if pk and good:
                        st["replies"].clear(); await send(bytes([0x09, 0x01]), wait=0.05)
                        recs = await LOOP.run_in_executor(pool, lambda: [x for p in pk for x in dec.feed(p)])
                        now = time.time()
                        imu = []
                        for t, r in recs:
                            if t != 1: continue
                            v = r.split(",")
                            try: ts = int(v[0]) / 1e9; x, y, z = float(v[1]), float(v[2]), float(v[3])
                            except (ValueError, IndexError): continue
                            if abs(now - ts) < 600: imu.append([ts, x, y, z])   # drop rows with corrupt timestamps
                        imu.sort()
                        lag = round(now - imu[-1][0], 1) if imu else None
                        fresh = [p for p in imu if now - p[0] < a.fresh]           # backlog is saved, not drawn
                        if fresh: broadcast({"k": "imu", "d": fresh})
                        broadcast({"k": "pull", "n": len(pk), "ms": round((now - t0) * 1000), "imu": len(imu),
                                   "lag": lag, "catchup": len(imu) - len(fresh)})
                    elif pk:
                        why = "no end-of-batch packet" if st["complete"] is None else "CRC or sequence check failed"
                        print(f"batch of {len(pk)} not acknowledged ({why}); will pull again")
                    await asyncio.sleep(a.poll)
                if time.time() - last_batt > 60:
                    last_batt = time.time()
                    try: broadcast({"k": "battery", "v": (await c.read_gatt_char(BATT))[0]})
                    except Exception: pass
        finally:
            if stop.is_set() and c.is_connected:
                print("\nstopping: restoring band settings...")
                try:
                    await send(bytes([0xFE]))
                    await send(bytes([0xFA, st["orig"]]))
                    st["replies"].clear(); await send(bytes([0xF5]))
                    r = await reply(0xF5)
                    print(f"raw-logging flags now {r[3]:#04x} (original {st['orig']:#04x})" if r else "could not confirm flags")
                except Exception as e:
                    print("restore failed; run tools/raw_logging_test.py or restart to restore:", e)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--address", default=os.environ.get("SENSR_ADDRESS"), help="band BLE address (or set SENSR_ADDRESS); find it with tools/ble_capture.py scan")
    p.add_argument("--replay", help="play a recorded sessions/*.jsonl instead of the band (demo backup)")
    p.add_argument("--poll", type=float, default=1.0, help="seconds between raw pulls")
    p.add_argument("--fresh", type=float, default=8, help="only draw accel samples newer than this (s)")
    p.add_argument("--no-raw", action="store_true", help="only the instant streams (no accelerometer)")
    p.add_argument("--no-browser", action="store_true")
    p.add_argument("--no-led", action="store_true", help="ignore LED commands from the dashboard")
    p.add_argument("--http-port", type=int, default=8000)
    p.add_argument("--ws-port", type=int, default=8765)
    args = p.parse_args()
    LED_ON = not args.no_led
    if not args.replay and not args.address:
        p.error("give --address (or SENSR_ADDRESS), or use --replay")
    try:
        asyncio.run(main(args))
    except KeyboardInterrupt:
        pass
