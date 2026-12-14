#!/usr/bin/env python3
"""Make a game-ready sound pack from the renders: dist/EngineSoundPack-<version>/.

    python tools/pack.py --version 0.1.0 [--only scout,ranger] [--mixes mixes/]

Per engine, <id>/ holds every clip as 16-bit 44.1 kHz mono WAV at its in-game
level (the same levels as the bench: louder with revs, coasting quieter than
pulling), and <id>/engine.json lists each clip with its rpm, load layer, level
and loop points. effects/ holds the effect layers the bench blends over the
top, and each engine's effect settings saved from the bench (mixes/<id>.json,
from "Download settings") go in as <id>/effects.json.

pack.json says how a game plays the set, the same way the bench does:
  - Loops: for the engine's rpm and load, crossfade the two loops either side
    of the rpm in each load layer (coast, part, full; idle near idle rpm),
    equal power, and play each at rpm / clip rpm.
  - One-shots: crank (a loop while the starter turns), startup, catch, shutdown.
    Battery: crank_weak/crank_flat and startup_weak/startup_flat for a weak or
    nearly flat battery, dead_battery (solenoid clicks, nothing turns).
  - Effects: each effect's level is the saved setting (0-100) times its shape
    (pack.json "effects"), its speed follows revs or road speed.
"""
import argparse, json, pathlib, shutil, subprocess, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from common import ROOT, load_engines

EFFECTS = {
    "low": "Engine tone: low shelf at 160 Hz, setting in dB",
    "mid": "Engine tone: peak at 800 Hz (Q 0.9), setting in dB",
    "high": "Engine tone: high shelf at 3 kHz, setting in dB",
    "note": "Exhaust note: peak (Q 1.4) at the firing frequency, rpm / 120 x cylinders, setting in dB",
    "misfire": "Misfires a minute: drop the engine to 20% for 1.1 firing gaps, ramp back over 0.5 gap",
    "mech_knock": "Loop mech_knock: level 1 - 0.4 x revs (0 at idle, 1 at governed), speed rpm / idle x 0.9",
    "mech_tap": "Loop mech_tap: level 0.8, speed rpm / idle",
    "idle_rattle": "Loop idle_rattle: level fades from 1 at idle to 0 at idle + 200 rpm",
    "gear_whine": "Loop gear_whine: in gear only, level (0.25 + 0.75 x load) x (0.35 + 0.65 x revs), speed 0.6 + 0.9 x revs",
    "axle_whine": "Loop axle_whine: level min(1, mph / 10) x (0.6 + 0.4 x (1 - load)), speed 0.5 + mph / 45",
    "brake_squeal": "Loop brake_squeal: while braking above 2 mph, level min(1, mph / 15), speed 0.85 + mph / 120",
    "bang": "Bump: a deep thump (sine 70-85 Hz falling to 55% over 0.18 s, plus noise under 220 Hz), a bang_* clip slowed to 0.55-0.7 and low-passed at 900 Hz, and sometimes a rattle_* at 0.7 speed under 1.5 kHz; random while moving, more often with speed",
    "creak": "One-shots creak_*: random, moving or under load",
    "groan": "One-shots groan_*: random, under load while moving",
    "rattle": "One-shots rattle_*: random, moving, at idle and at high revs",
}


def wav(src, dst, gain_db):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-af", f"volume={gain_db}dB",
                    "-ac", "1", "-ar", "44100", "-c:a", "pcm_s16le", str(dst)], check=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", required=True)
    ap.add_argument("--only")
    ap.add_argument("--mixes", default=str(ROOT / "mixes"))
    ap.add_argument("--out", default=str(ROOT / "dist"))
    a = ap.parse_args()
    out = pathlib.Path(a.out) / f"EngineSoundPack-{a.version}"
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    engines = []
    for eng in load_engines(a.only):
        src = ROOT / "renders" / eng["id"]
        if not (src / "engine.json").exists() or not (src / "wav").exists():
            print(f"{eng['id']}: no renders (run tools/render.py first)", file=sys.stderr)
            continue
        d = json.loads((src / "engine.json").read_text())
        (out / eng["id"]).mkdir()
        for c in d["clips"]:
            name = pathlib.Path(c["file"]).stem
            # Masters are all at -18 LUFS; bake in the in-game level
            wav(src / "wav" / f"{name}.wav", out / eng["id"] / f"{name}.wav", c.get("levelDb", 0))
            c["file"] = f"{name}.wav"
            c.pop("telemetry", None)
        d["levelsNote"] = "levelDb is baked into each WAV (0 dB = the loudest clip in the set)."
        (out / eng["id"] / "engine.json").write_text(json.dumps(d, indent=1))
        mix = pathlib.Path(a.mixes) / f"{eng['id']}.json"
        if mix.exists():
            shutil.copy(mix, out / eng["id"] / "effects.json")
        engines.append({"id": eng["id"], "label": d["label"], "cylinders": d["cylinders"], "fuel": d["fuel"],
                        "idleRpm": d["idleRpm"], "maxRpm": d["maxRpm"], "effects": mix.exists()})
        print(f"{eng['id']}: {len(d['clips'])} clips")
    fx = ROOT / "listen/fx"
    (out / "effects").mkdir()
    for f in fx.glob("*.mp3"):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(f), "-c:a", "pcm_s16le", str(out / "effects" / (f.stem + ".wav"))], check=True)
    shutil.copy(fx / "CREDITS.md", out / "effects/CREDITS.md")
    m = json.loads((fx / "fx.json").read_text())
    for v in m["loops"].values():
        v["file"] = v["file"].replace(".mp3", ".wav")
    m["shots"] = {k: [f.replace(".mp3", ".wav") for f in v] for k, v in m["shots"].items()}
    (out / "pack.json").write_text(json.dumps({
        "version": a.version, "engines": engines, "effectFiles": m, "effects": EFFECTS,
        "howToPlay": __doc__.split("pack.json says how a game plays the set, the same way the bench does:")[1].strip()},
        indent=1))
    shutil.copy(ROOT / "README.md", out / "README.md")
    print(f"{len(engines)} engines -> {out}")


if __name__ == "__main__":
    main()
