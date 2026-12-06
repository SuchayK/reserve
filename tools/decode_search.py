#!/usr/bin/env python3
"""
Find Sensor Bio sensor data inside raw BLE payloads, using fingerprints measured from the
band's own CSV exports (Dec 2026 hackathon data):

  accelerometer  int16 counts x 0.488 mg (= +/-16 g), 3 axes, ~50 Hz, |a| ~ 1 g at rest
  PPG            unsigned integer counts ~4e5..3e6 (fits 3 bytes), 1-3 channels
                 (green, red, IR), ~50 Hz, smooth, pulses at heart rate
  skin temp      counts of 1/16 deg C, 20-40 C, one reading a minute
  beat interval  integer ms, 300-2000

Input: JSONL from ble_capture.py, or tshark text:
  tshark -r btsnoop_hci.log -Y btatt.value -T fields -e frame.time_epoch -e btatt.handle -e btatt.value > att.tsv
Usage:
  python3 decode_search.py capture.jsonl
  python3 decode_search.py att.tsv
  python3 decode_search.py --selftest  path/to/imu.csv path/to/ppg.csv path/to/skin_temperature.csv path/to/bbi.csv
"""
import json, math, struct, sys, statistics as st
from collections import defaultdict, Counter

LSBS = {"±2g": 0.000061, "±4g": 0.000122, "±8g": 0.000244, "±16g": 0.000488}


def load(path):
    pk = []
    with open(path) as f:
        for line in f:
            line = line.strip()
            if not line: continue
            if line.startswith("{"):
                r = json.loads(line)
                if "hex" in r: pk.append((r["t"], r["uuid"], bytes.fromhex(r["hex"])))
            else:
                parts = line.split("\t")
                if len(parts) >= 3 and parts[2]:
                    pk.append((float(parts[0]), parts[1], bytes.fromhex(parts[2].replace(":", ""))))
    return pk


def groups(pk):
    g = defaultdict(list)
    for t, u, b in pk:
        g[(u, None)].append((t, b))
        if b: g[(u, b[0])].append((t, b))
    return g


def rate(pkts, per_packet):
    if len(pkts) < 3: return float("nan")
    span = pkts[-1][0] - pkts[0][0]
    return (len(pkts) - 1) * per_packet / span if span > 0 else float("nan")


def ints(b, o, size, endian, signed):
    if size == 2: return struct.unpack_from(endian + ("h" if signed else "H"), b, o)[0]
    if size == 3:
        x = int.from_bytes(b[o:o + 3], "little" if endian == "<" else "big", signed=signed); return x
    return struct.unpack_from(endian + ("i" if signed else "I"), b, o)[0]


def search_accel(pkts):
    best = []
    L = min(len(b) for _, b in pkts)
    for e in "<>":
        for stride in (6, 12):
            for o in range(0, min(24, L - 6) + 1):
                n_per = (L - o - 6) // stride + 1
                if n_per < 2: continue
                mags, steps = [], []
                for _, b in pkts:
                    prev = None
                    for k in range(n_per):
                        p = o + k * stride
                        x, y, z = (ints(b, p + 2 * i, 2, e, True) for i in range(3))
                        m = math.sqrt(x * x + y * y + z * z); mags.append(m)
                        if prev is not None: steps.append(abs(m - prev))
                        prev = m
                for name, lsb in LSBS.items():
                    mg = [m * lsb for m in mags]
                    med = st.median(mg)
                    near1 = sum(0.6 < v < 1.6 for v in mg) / len(mg)
                    smooth = st.median(steps) * lsb if steps else 9
                    fits_end = (o + n_per * stride == L) or (o + (n_per - 1) * stride + 6 == L)
                    score = near1 - min(1, abs(med - 1)) - min(1, smooth * 3) + (0.3 if fits_end else 0) + 0.01 * n_per
                    best.append((score, dict(endian=e, offset=o, stride=stride, per_packet=n_per, range=name,
                                             median_g=round(med, 3), frac_near_1g=round(near1, 2),
                                             step_g=round(smooth, 3), hz=round(rate(pkts, n_per), 1))))
    best.sort(key=lambda x: -x[0])
    return best[:3]


def autocorr_hr(x, hz):
    if len(x) < 4 * hz or not hz or math.isnan(hz): return None
    w = max(1, int(hz))  # remove baseline drift with a 1 s moving average, keep the pulse
    x = [x[i] - st.mean(x[max(0, i - w // 2):i + w // 2 + 1]) for i in range(len(x))]
    best, lag_best = 0, None
    for lag in range(int(0.33 * hz), int(1.5 * hz) + 1):
        num = sum(a * b for a, b in zip(x, x[lag:])); den = sum(a * a for a in x) or 1
        if num / den > best: best, lag_best = num / den, lag
    return (round(60 * hz / lag_best), round(best, 2)) if lag_best else None


def search_ppg(pkts):
    best = []
    L = min(len(b) for _, b in pkts)
    for size in (3, 4):
        for e in "<>":
            for ch in (1, 2, 3, 4):
                stride = size * ch
                for o in range(0, min(16, L - stride) + 1):
                    n_per = (L - o) // stride
                    if n_per < 2: continue
                    series = [[] for _ in range(ch)]
                    for _, b in pkts:
                        for k in range(n_per):
                            for c in range(ch):
                                series[c].append(ints(b, o + k * stride + c * size, size, e, False))
                    ok = 0; rel = []
                    for s in series:
                        inr = sum(1e5 < v < 1.6e7 for v in s) / len(s)
                        d = [abs(a - b) / max(a, 1) for a, b in zip(s, s[1:])]
                        r = st.median(d) if d else 1
                        rel.append(r); ok += inr > 0.95 and r < 0.002
                    if ok == ch:
                        hz = rate(pkts, n_per)
                        hr = autocorr_hr(series[0][:3000], hz)
                        score = ch + (1 if hr and hr[1] > 0.3 else 0) - 100 * max(rel)
                        best.append((score, dict(bytes_per_value=size, endian=e, offset=o, channels=ch, per_packet=n_per,
                                                 hz=round(hz, 1), median_rel_step=round(max(rel), 5), pulse_bpm_corr=hr)))
    best.sort(key=lambda x: -x[0])
    return best[:3]


def search_small(pkts):
    out = []
    L = min(len(b) for _, b in pkts)
    for e in "<>":
        for o in range(0, L - 1):
            v = [ints(b, o, 2, e, False) for _, b in pkts]
            t16 = [x / 16 for x in v]
            if all(20 <= x <= 40 for x in t16) and max(t16) - min(t16) < 8:
                out.append(("skin_temp?", dict(endian=e, offset=o, scale="1/16 C", sample=t16[:5])))
            if sum(300 <= x <= 2000 for x in v) / len(v) > 0.95 and len(set(v)) > 3:
                out.append(("beat_interval_ms?", dict(endian=e, offset=o, sample=v[:8])))
    return out[:6]


def header_report(pkts):
    lens = Counter(len(b) for _, b in pkts)
    b0 = Counter(b[0] for _, b in pkts if b)
    seq = None
    for o in range(1, 4):
        vals = [b[o] for _, b in pkts if len(b) > o]
        if len(vals) > 5 and sum((b - a) % 256 == 1 for a, b in zip(vals, vals[1:])) / (len(vals) - 1) > 0.9:
            seq = o; break
    return dict(packets=len(pkts), lengths=dict(lens.most_common(4)), first_byte=dict((hex(k), v) for k, v in b0.most_common(4)),
                seq_counter_at=seq, pkts_per_s=round(rate(pkts, 1), 2))


def analyze(pk):
    for (u, b0), pkts in sorted(groups(pk).items(), key=lambda kv: (kv[0][0], -1 if kv[0][1] is None else kv[0][1])):
        if len(pkts) < 5: continue
        tag = f"{u}" + ("" if b0 is None else f"  type byte {hex(b0)}")
        print(f"\n=== {tag}\n  header: {header_report(pkts)}")
        lens = Counter(len(b) for _, b in pkts); Lmode = lens.most_common(1)[0][0]
        same = [p for p in pkts if len(p[1]) == Lmode]
        if Lmode >= 12:
            a = search_accel(same)
            if a and a[0][0] > 0.4: print(f"  ACCEL candidate: {a[0][1]}")
            p = search_ppg(same)
            if p: print(f"  PPG candidate:   {p[0][1]}")
        if Lmode <= 12:
            for kind, d in search_small(same): print(f"  {kind} {d}  (temp ~1 pkt/min, beat interval ~1 pkt/s)")


def selftest(imu, ppg, temp, bbi):
    """Pack real exported data into an invented framing, then check the search recovers it."""
    import csv, random
    acc = [[round(float(v) / 0.000488) for v in r[1:4]] for r in list(csv.reader(open(imu)))[1:2001]]
    pp = [[int(float(v)) for v in r[1:4]] for r in csv.reader(open(ppg)) if r[0][0].isdigit() and r[2]][:2000]
    tp = [round(float(r[1]) * 16) for r in csv.reader(open(temp)) if r[0][0].isdigit()][:60]
    bb = [int(r[1]) for r in csv.reader(open(bbi)) if r[0][0].isdigit()][:300]
    pk, t, seq = [], 1000.0, 0
    U = "0000fff1-0000-1000-8000-00805f9b34fb"
    for i in range(0, 2000, 20):  # accel: A1 seq ts32 + 20 x (int16 LE xyz) @50 Hz
        body = b"".join(struct.pack("<hhh", *acc[i + k]) for k in range(20))
        pk.append((t + i / 50, U, bytes([0xA1, seq % 256]) + struct.pack("<I", i) + body)); seq += 1
    for i in range(0, 2000, 10):  # ppg: B2 seq + 10 x 3ch x uint24 BE @50 Hz
        body = b"".join(v.to_bytes(3, "big") for k in range(10) for v in pp[i + k])
        pk.append((t + i / 50 + 0.001, U, bytes([0xB2, seq % 256]) + body)); seq += 1
    for i, v in enumerate(tp): pk.append((t + 60 * i, U, bytes([0xC3, i % 256]) + struct.pack("<H", v)))
    for i, v in enumerate(bb): pk.append((t + i, U, bytes([0xD4, i % 256]) + struct.pack("<H", v)))
    pk.sort()
    print("SELFTEST framing: A1=accel(off 6, int16 LE, 20/pkt), B2=ppg(off 2, uint24 BE, 3ch, 10/pkt), C3=temp(off 2), D4=bbi(off 2)")
    analyze(pk)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--selftest": selftest(*sys.argv[2:6])
    elif len(sys.argv) == 2: analyze(load(sys.argv[1]))
    else: print(__doc__)
