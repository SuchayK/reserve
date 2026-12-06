#!/usr/bin/env python3
"""
Sensor Bio band: BLE discovery + raw capture.

Runs on a laptop with Bluetooth (macOS/Windows/Linux), not in a VM.
  pip install bleak
  python3 ble_capture.py scan                      # list nearby devices
  python3 ble_capture.py dump  --address <ADDR>    # list GATT services/characteristics
  python3 ble_capture.py listen --address <ADDR> --seconds 120 --out capture.jsonl

Before connecting: the band accepts one central at a time, so turn off Bluetooth on the
phone paired to it (or force-quit the Sensor Bio app). On macOS, allow Bluetooth for the
Terminal app when asked. <ADDR> on macOS is a UUID, not a MAC address.

Nothing is written to the band unless you pass --write UUID:HEX explicitly.
Do not write bytes you have not seen the official app send: an unknown command can
reset the band or start a firmware update.
"""
import argparse, asyncio, json, sys, time

try:
    from bleak import BleakClient, BleakScanner
except ImportError:
    sys.exit("Install bleak first:  pip install bleak")

HINTS = ("sensor", "sensr", "sb", "band", "bio")


async def scan(seconds):
    found = await BleakScanner.discover(timeout=seconds, return_adv=True)
    rows = []
    for addr, (dev, adv) in found.items():
        name = adv.local_name or dev.name or ""
        rows.append((adv.rssi, addr, name, adv.service_uuids, {k: v.hex() for k, v in adv.manufacturer_data.items()}))
    rows.sort(reverse=True)
    for rssi, addr, name, svcs, mfr in rows:
        flag = "  <-- likely" if any(h in name.lower() for h in HINTS) else ""
        print(f"{rssi:>4} dBm  {addr}  {name!r}{flag}")
        if svcs: print(f"          services: {svcs}")
        if mfr:  print(f"          manufacturer data: {mfr}")
    print("\nPick the band by name or by holding it next to the laptop (strongest RSSI).")


async def dump(address):
    async with BleakClient(address) as c:
        print(f"connected: {c.is_connected}  mtu: {getattr(c, 'mtu_size', '?')}")
        for s in c.services:
            print(f"\nSERVICE {s.uuid}  {s.description}")
            for ch in s.characteristics:
                props = ",".join(ch.properties)
                line = f"  CHAR {ch.uuid}  [{props}]  {ch.description}"
                if "read" in ch.properties:
                    try:
                        v = await c.read_gatt_char(ch.uuid)
                        txt = v.decode("utf-8", "ignore") if all(32 <= b < 127 for b in v) else ""
                        line += f"\n        value: {v.hex()} {txt!r}"
                    except Exception as e:
                        line += f"\n        read failed: {e}"
                print(line)
                for d in ch.descriptors:
                    print(f"        DESC {d.uuid} {d.description}")


async def listen(address, seconds, out, writes):
    counts, nbytes = {}, {}
    f = open(out, "w")
    t0 = time.time()

    def handler_for(uuid):
        def h(_, data: bytearray):
            t = time.time()
            f.write(json.dumps({"t": t, "uuid": uuid, "hex": data.hex()}) + "\n")
            counts[uuid] = counts.get(uuid, 0) + 1
            nbytes[uuid] = nbytes.get(uuid, 0) + len(data)
        return h

    async with BleakClient(address) as c:
        subs = []
        for s in c.services:
            for ch in s.characteristics:
                if ch.uuid.lower().startswith("00002760"):  # Ambiq OTA firmware-update service: never touch
                    continue
                if "notify" in ch.properties or "indicate" in ch.properties:
                    try:
                        await c.start_notify(ch.uuid, handler_for(ch.uuid)); subs.append(ch.uuid)
                    except Exception as e:
                        print(f"subscribe failed {ch.uuid}: {e}")
        print(f"subscribed to {len(subs)} characteristics: {subs}")
        for w in writes:
            assert not w.lower().startswith("00002760"), "refusing to write to the OTA firmware service"
            uuid, hx = w.split(":", 1)
            f.write(json.dumps({"t": time.time(), "uuid": uuid, "write": hx}) + "\n")
            await c.write_gatt_char(uuid, bytes.fromhex(hx), response=True)
            print(f"wrote {hx} -> {uuid}")
        while time.time() - t0 < seconds:
            await asyncio.sleep(5)
            el = time.time() - t0
            stat = "  ".join(f"{u[-8:]}:{counts[u]}pk/{nbytes[u]/el:.0f}B/s" for u in counts) or "no notifications yet"
            print(f"[{el:5.0f}s] {stat}")
            f.flush()
    f.close()
    print(f"saved {out}. Move your wrist around, then also sit still, during a capture: "
          f"the decoder needs both to find the accelerometer.")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("cmd", choices=["scan", "dump", "listen"])
    p.add_argument("--address"); p.add_argument("--seconds", type=float, default=10)
    p.add_argument("--out", default="capture.jsonl")
    p.add_argument("--write", action="append", default=[], help="UUID:HEX, only bytes copied from an official-app capture")
    a = p.parse_args()
    if a.cmd == "scan": asyncio.run(scan(a.seconds))
    elif not a.address: sys.exit("--address required")
    elif a.cmd == "dump": asyncio.run(dump(a.address))
    else: asyncio.run(listen(a.address, a.seconds if a.seconds > 10 else 120, a.out, a.write))


if __name__ == "__main__":
    main()
