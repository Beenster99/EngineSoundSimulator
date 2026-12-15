#!/usr/bin/env python3
"""Redo only the starts (crank loops, startups, catch, dead battery) of
rendered engines, with the starter motor matched to real recordings and the
level carried evenly from crank through the catch into idle. The rev loops,
idle and shutdown are left exactly as they are.

    ENGINE_SIM_BIN=... python tools/restart.py [--only scout,ranger]

Levels, relative to the engine's own idle loop (the person, 15 Dec: the drop
from the catch into idle was too distinct):
  - after the catch the startup settles at the idle loop's level;
  - the catch flare is held to at most CATCH_OVER_DB above idle;
  - cranking sits CRANK_DB[battery] below idle (a real crank is about as loud
    as the idle; a weak battery quieter).
"""
import argparse, json, pathlib, shutil, subprocess, sys, tempfile
import numpy as np
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import render, starter
from common import ROOT, load_engines

CATCH_OVER_DB = 5.0
CRANK_DB = {"good": -2.0, "weak": -4.0, "flat": -6.0}


def read(p):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(p), "-f", "f32le", "-ac", "1", "-ar", str(starter.SR), "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)


def write(p, y):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f64le", "-ar", str(starter.SR), "-ac", "1", "-i", "-",
                    "-c:a", "pcm_s24le", str(p)], input=y.astype(np.float64).tobytes(), check=True)


def rms(a):
    return float(np.sqrt(np.mean(a ** 2)) + 1e-12)


def smooth(x, sec):
    k = max(1, int(sec * starter.SR))
    return np.convolve(x, np.ones(k) / k, "same")


def catch_events(rows, pre_roll, crank_s):
    """Crank start, fuel on, and the catch: the moment after the fuel goes on
    from which the engine stays clearly above any cranking speed for good
    (a stumble that dies back to cranking is not the catch)."""
    t = np.array([float(r["time_s"]) for r in rows]); rpm = np.array([float(r["rpm"]) for r in rows])
    fuel = pre_roll + crank_s
    m = (t > pre_roll + 0.3) & (t < fuel)
    top = np.percentile(rpm[m], 95) if m.any() else rpm.max() * 0.3
    above = rpm > 1.3 * top
    catch = None
    for i in range(len(t) - 1, -1, -1):
        if not above[i]:
            break
        if t[i] > fuel:
            catch = float(t[i])
    if catch is not None and catch >= t[-1] - 0.3:
        catch = None
    return {"crankStart": pre_roll, "fuelOn": round(fuel, 3), "catch": round(catch, 3) if catch else None}


def level_startup(y, ev, idle_rms, bat):
    SR = starter.SR
    n = len(y)
    y = y * (idle_rms / rms(y[-int(1.0 * SR):]))
    fuel = int(ev["fuelOn"] * SR)
    catch = int((ev.get("catch") or ev["fuelOn"]) * SR)
    c0 = int((ev["crankStart"] + 0.2) * SR)
    g = np.ones(n)
    # cranking (on to the catch) up to just under idle, easing over as it fires
    if fuel > c0 + SR // 10:
        gc = idle_rms * 10 ** (CRANK_DB[bat] / 20) / rms(y[c0:fuel])
        ease = int(0.25 * SR)
        e0 = max(fuel, catch - int(0.05 * SR))
        g[:e0] = gc
        g[e0:e0 + ease] = np.linspace(gc, 1.0, min(ease, n - e0))
    y = y * g
    # the catch flare held to a few dB over idle
    env = np.sqrt(smooth(y ** 2, 0.05))
    cap = idle_rms * 10 ** (CATCH_OVER_DB / 20)
    floor = idle_rms * 10 ** (-4 / 20)
    lim = np.minimum(cap / (env + 1e-12), np.clip(floor / (env + 1e-12), 1.0, 4.0))
    lim[:max(fuel, catch)] = 1.0
    lim = smooth(lim, 0.08)
    return y * lim


def redo(eng, sim_hz):
    eid = eng["id"]
    dest = ROOT / "renders" / eid
    data = json.loads((dest / "engine.json").read_text())
    idle_rms = rms(read(dest / "wav/idle.wav"))
    crank_s = data["crankSeconds"]
    print(f"{eid}: starts only", flush=True)
    with tempfile.TemporaryDirectory() as tmp:
        runs = {}
        d, m = render.run_export(eng, pathlib.Path(tmp) / "good", "crank,startup", ["--crank-seconds", str(crank_s)], sim_hz)
        runs["good"] = (d, m)
        for bat in ("weak", "flat"):
            bs = starter.BATTERY[bat]
            srpm = round(eng["starterRpm"] * bs["rpm"])
            for torque in (bs["torque"], bs["torque"] + 0.1, bs["torque"] + 0.2):
                d, m = render.run_export(eng, pathlib.Path(tmp) / f"{bat}{torque}", "crank,startup",
                                         ["--crank-seconds", str(crank_s), "--starter-rpm", str(srpm), "--starter-torque", f"{torque:.2f}"],
                                         sim_hz, allow_fail=True)
                if any(c["name"] == "startup" for c in m["clips"]) or torque >= bs["torque"] + 0.2:
                    break
            if d:
                runs[bat] = (d, m)
        clips = {c["name"]: c for c in data["clips"]}
        sounds = ROOT / "tools/sounds"
        clunk = starter._sample(sounds / "solenoid_clunk_00.wav")
        for bat, (d, m) in runs.items():
            suffix = "" if bat == "good" else "_" + bat
            for c in m["clips"]:
                name = c["name"] + suffix
                if name not in clips:
                    continue
                x = read(d / c["files"]["wav"])
                if c["name"] == "startup":
                    import csv
                    rows = list(csv.DictReader(open(d / c["files"]["telemetry"])))
                    ev = catch_events(rows, 0.15, crank_s)
                    clips[name]["events"] = ev
                    y = starter.mix_startup(x, rows, ev, eng, bat, solenoid=clunk)
                    y = level_startup(y, ev, idle_rms, bat)
                else:
                    depth = {"good": 0.18, "weak": 0.3, "flat": 0.45}[bat]
                    y = starter.mix_crank_loop(x, c["rpm"]["mean"], eng, bat, depth)
                    y *= idle_rms * 10 ** (CRANK_DB[bat] / 20) / rms(y)
                write(dest / "wav" / f"{name}.wav", y)
                clips[name]["levelDb"] = render.IDLE_DB
        st = clips.get("startup")
        if st:
            start = max(0.0, st["events"]["fuelOn"] - 0.1)
            render.cut(dest / "wav/startup.wav", dest / "wav/catch.wav", start)
            clips["catch"]["levelDb"] = render.IDLE_DB
            clips["catch"]["cutAt"] = round(start, 3)
            clips["catch"]["events"] = {"catch": round(st["events"]["catch"] - start, 3) if st["events"]["catch"] else None}
        # dead battery clicks sit a little under idle
        if "dead_battery" in clips:
            clips["dead_battery"]["levelDb"] = render.IDLE_DB - 4
        for name, c in clips.items():
            if name.startswith(("crank", "startup", "catch", "dead_battery")):
                render.encode(dest / "wav" / f"{name}.wav", dest / c["file"], c["levelDb"] + render.TOP_GAIN_DB)
    (dest / "engine.json").write_text(json.dumps(data, indent=1) + "\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only")
    ap.add_argument("--sim-frequency", type=int, default=30000)
    a = ap.parse_args()
    for eng in load_engines(a.only):
        if eng["id"] == "thane":
            continue
        redo(eng, a.sim_frequency)


if __name__ == "__main__":
    main()
