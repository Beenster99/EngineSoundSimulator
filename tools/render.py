#!/usr/bin/env python3
"""Render every engine's sound set with Engine Simulator's game audio exporter.

    python tools/render.py [--only scout,wayfarer] [--sim-frequency 30000]

Per engine, in renders/<id>/:
  wav/      24-bit masters straight from the exporter (not in git)
  mp3/      the same clips at their in-game level (see LEVELS), for listening
  engine.json  every clip with its rpm, load, level and loop points, plus the
            crank, fuel-on, catch and stop times

Clips: idle; steady loops from idle to the governed speed at coasting (no
fuel/closed throttle), part load (half pedal) and full load; the governor
or limiter at the top in neutral; crank (the starter turning it with no
fuel, a loop); startup (crank, then fuel on, catch and settle); catch (the
startup from the moment the fuel goes on); shutdown; a free rev; and slow
rpm sweeps up (full load) and down (coasting) for granular players.
"""
import argparse, csv, json, math, os, pathlib, shutil, subprocess, sys, tempfile
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from common import ROOT, engine_sim_bin, load_engines

# In-game level in dB at the bottom and top of the rev range for each layer.
# Standing rules: louder with revs (at least 10 dB idle to top at full load),
# coasting quieter than pulling. 0 dB is the loudest clip in the set.
LEVELS = {"full": (-13.0, 0.0), "part": (-15.0, -3.0), "coast": (-19.0, -8.0)}
IDLE_DB, CRANK_DB, ONESHOT_DB, TOP_GAIN_DB = -13.0, -15.0, -9.0, 6.0


def level(layer, rpm, idle, top):
    lo, hi = LEVELS[layer]
    x = min(1.0, max(0.0, (rpm - idle) / max(1.0, top - idle)))
    return lo + (hi - lo) * x


def knock_args(eng):
    """Diesel block knock tuning (our engine-sim patch): ring Hz, sharpness, levels."""
    k = eng.get("knock")
    if not k:
        return []
    flags = {"hz": "--knock-hz", "q": "--knock-q", "level": "--knock-level", "tick": "--tick-level",
             "body": "--knock-body", "rattle": "--knock-rattle", "echo": "--knock-echo",
             "jitter": "--knock-jitter", "tone": "--knock-tone", "depth": "--knock-depth"}
    return [a for key, flag in flags.items() if key in k for a in (flag, str(k[key]))]


def run_export(eng, out, clips, extra, sim_hz):
    cmd = [engine_sim_bin("engine-sim-export"), "--script", str(ROOT / f"engines/mr/{eng['id']}.mr"),
           "--out", str(out), "--clips", clips, "--formats", "wav", "--sim-frequency", str(sim_hz),
           "--starter-rpm", str(eng["starterRpm"]), "--seed", "1"] + extra + knock_args(eng)
    print("  " + " ".join(cmd[1:3] + cmd[5:]), flush=True)
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stdout[-3000:], r.stderr[-3000:])
        raise SystemExit(f"{eng['id']}: export failed")
    for line in r.stdout.splitlines():
        if "FAIL" in line or "error" in line.lower():
            print("   ", line)
    sub = [d for d in pathlib.Path(out).iterdir() if d.is_dir()]
    return sub[0], json.loads((sub[0] / "manifest.json").read_text())


def encode(src, dst, gain_db):
    dst.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(src), "-af",
                    f"volume={gain_db:.2f}dB,alimiter=limit=0.97:level=false", "-c:a", "libmp3lame", "-q:a", "2", str(dst)],
                   check=True)


def startup_times(telemetry_csv, pre_roll, crank_s, starter_rpm):
    rows = list(csv.DictReader(open(telemetry_csv)))
    catch = None
    for r in rows:
        t, rpm = float(r["time_s"]), float(r["rpm"])
        if t > pre_roll + crank_s and rpm > 1.15 * starter_rpm:
            catch = t
            break
    return {"crankStart": pre_roll, "fuelOn": round(pre_roll + crank_s, 3), "catch": round(catch, 3) if catch else None}


def read_wav(path):
    import numpy as np
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(path), "-f", "f32le", "-ac", "1", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def write_wav(path, x):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "f32le", "-ar", "44100", "-ac", "1", "-i", "-",
                    "-c:a", "pcm_s24le", str(path)], input=x.astype("float32").tobytes(), check=True)


def level_sweep(wav, telemetry_csv, layer_clips, layer, idle, top):
    """Reshape a sweep's level so it follows the same in-game curve as the loops.

    The simulator's raw level swings 30-60 dB across the rev range; the loops
    are each normalized and given LEVELS, so the sweep gets, at every moment,
    the gain that takes the loops' natural level at that rpm to LEVELS.
    """
    import numpy as np
    x = read_wav(wav)
    rows = list(csv.DictReader(open(telemetry_csv)))
    samp = np.array([float(r["sample"]) for r in rows]); rpm = np.array([float(r["rpm"]) for r in rows])
    pts = sorted((c["rpm"], c["naturalLevelDb"]) for c in layer_clips)
    nat = np.interp(rpm, [p[0] for p in pts], [p[1] for p in pts])
    want = np.array([level(layer, r, idle, top) for r in rpm])
    g_db = want - nat
    # Smooth over about 0.25 s so the gain never pumps with the firing
    k = max(1, int(0.25 / 0.004)); g_db = np.convolve(np.pad(g_db, (k, k), mode="edge"), np.ones(2 * k + 1) / (2 * k + 1), "same")[k:-k]
    gain = 10 ** (np.interp(np.arange(len(x)), samp, g_db) / 20)
    y = x * gain
    # Match the top of the sweep to the matching loop's master level (-18 LUFS ~ its RMS)
    top_ref = read_wav(wav.parent / f"{max(layer_clips, key=lambda c: c['rpm'])['name']}.wav")
    end = slice(-44100, None) if layer == "full" else slice(0, 44100)
    rms = lambda a: float(np.sqrt(np.mean(a.astype(np.float64) ** 2)) + 1e-12)
    y *= rms(top_ref) / rms(y[end]) * 10 ** (level(layer, top, idle, top) / 20)
    write_wav(wav, y)


def cut(src, dst, start):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", f"{start:.3f}", "-i", str(src), "-c:a", "pcm_s24le", str(dst)], check=True)


def render(eng, sim_hz):
    eid, idle, top = eng["id"], eng["idleRpm"], eng["maxRpm"]
    step = max(150, round((top - idle) / 9 / 50) * 50)
    crank_s = round(2 * eng.get("fireTime", 0.7), 2)
    print(f"{eid}: {eng['cylinders']} cyl {eng['fuel']} {eng['litres']} L, loops {idle}-{top} step {step}, crank {crank_s} s", flush=True)
    dest = ROOT / "renders" / eid
    if dest.exists():
        shutil.rmtree(dest)
    (dest / "wav").mkdir(parents=True)
    grid = ["--rpm-min", str(idle), "--rpm-max", str(top), "--rpm-step", str(step)]
    with tempfile.TemporaryDirectory() as tmp:
        a_dir, a = run_export(eng, pathlib.Path(tmp) / "a",
                              "idle,onload,offload,limiter,crank,startup,shutdown,revs,sweeps",
                              grid + ["--crank-seconds", str(crank_s)], sim_hz)
        b_dir, b = run_export(eng, pathlib.Path(tmp) / "b", "onload", grid + ["--onload-throttle", "0.5"], sim_hz)
        clips = []
        for src_dir, man, rename in ((a_dir, a, {"onload": ("full", "full"), "offload": ("coast", "coast")}),
                                     (b_dir, b, {"onload": ("part", "part")})):
            for c in man["clips"]:
                name, group = c["name"], c.get("group")
                layer = None
                if group in rename:
                    layer, prefix = rename[group]
                    name = f"{prefix}_{int(round(c['targetRpm'])):05d}rpm"
                wav = dest / "wav" / f"{name}.wav"
                shutil.copy(src_dir / c["files"]["wav"], wav)
                rpm = c["rpm"]["mean"]
                if layer:
                    db = level(layer, rpm, idle, top)
                elif name == "idle":
                    db = IDLE_DB
                elif name == "crank":
                    db = CRANK_DB
                elif name == "limiter":
                    db = LEVELS["full"][1]
                else:
                    db = ONESHOT_DB
                entry = {"name": name, "kind": c["kind"], "layer": layer or name, "rpm": round(rpm, 1),
                         "rpmMin": round(c["rpm"]["min"], 1), "rpmMax": round(c["rpm"]["max"], 1),
                         "levelDb": round(db, 2), "naturalLevelDb": round(c.get("naturalLevelDb", 0), 2),
                         "seconds": round(c["durationSeconds"], 3)}
                if c.get("loop"):
                    entry["loop"] = {"start": c["loop"]["start"], "length": c["loop"]["length"],
                                     "seamCorrelation": round(c["loop"].get("seamCorrelation", 0), 3)}
                tele = c["files"].get("telemetry")
                if tele:
                    (dest / "telemetry").mkdir(exist_ok=True)
                    shutil.copy(src_dir / tele, dest / "telemetry" / f"{name}.csv")
                    entry["telemetry"] = f"telemetry/{name}.csv"
                if name == "startup":
                    entry["events"] = startup_times(src_dir / tele, 0.15, crank_s, eng["starterRpm"])
                clips.append(entry)
        st = next((c for c in clips if c["name"] == "startup"), None)
        if st:
            start = max(0.0, st["events"]["fuelOn"] - 0.1)
            cut(dest / "wav/startup.wav", dest / "wav/catch.wav", start)
            clips.append({"name": "catch", "kind": "oneshot", "layer": "catch", "rpm": st["rpm"], "levelDb": ONESHOT_DB,
                          "seconds": round(st["seconds"] - start, 3), "cutFrom": "startup", "cutAt": round(start, 3),
                          "events": {"catch": round(st["events"]["catch"] - start, 3) if st["events"]["catch"] else None}})
    for c in clips:
        if c["name"].startswith("sweep_"):
            layer = "full" if "onload" in c["name"] else "coast"
            level_sweep(dest / "wav" / f"{c['name']}.wav", dest / c["telemetry"],
                        [x for x in clips if x["layer"] == layer], layer, idle, top)
            c["levelDb"] = 0.0
            c["levelNote"] = "level follows the loops' curve inside the file"
    for c in clips:
        c["file"] = f"mp3/{c['name']}.mp3"
        encode(dest / "wav" / f"{c['name']}.wav", dest / c["file"], c["levelDb"] + TOP_GAIN_DB)
    order = {"idle": 0, "crank": 1, "startup": 2, "catch": 3, "shutdown": 4}
    clips.sort(key=lambda c: (order.get(c["name"], 9), c["layer"], c["rpm"]))
    data = {"id": eid, "label": eng["label"], "style": eng["style"], "vehicle": eng["vehicle"], "fuel": eng["fuel"],
            "cylinders": eng["cylinders"], "litres": eng["litres"], "idleRpm": idle, "maxRpm": top,
            "starterRpm": eng["starterRpm"], "crankSeconds": crank_s, "simulationHz": sim_hz,
            "layers": {l: [{"clip": c["name"], "rpm": c["rpm"], "levelDb": c["levelDb"]} for c in clips if c["layer"] == l]
                       for l in ("coast", "part", "full")},
            "levelsNote": "levelDb is baked into mp3/ and is the in-game level (0 = loudest); wav/ masters are all at -18 LUFS.",
            "clips": clips}
    (dest / "engine.json").write_text(json.dumps(data, indent=1) + "\n")
    print(f"  {len(clips)} clips -> renders/{eid}", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only")
    ap.add_argument("--sim-frequency", type=int, default=30000)
    a = ap.parse_args()
    for eng in load_engines(a.only):
        render(eng, a.sim_frequency)


if __name__ == "__main__":
    main()
