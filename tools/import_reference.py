#!/usr/bin/env python3
"""Add one of Engine Simulator's own stock engines to the listening bench, as a reference.

    python tools/import_reference.py <stock engine .mr under engine-sim/assets/engines> [...]

Renders it with the same exporter and level rules as our engines (coasting,
full load, idle, startup, shutdown; no part load), into renders/ref_<name>/.
If a stock engine sounds right on the bench and ours don't, our engine
definitions are at fault, not the export or the bench.
"""
import json, pathlib, shutil, subprocess, sys, tempfile
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from common import ROOT, engine_sim_bin
from render import level, encode, LEVELS, IDLE_DB, ONESHOT_DB, TOP_GAIN_DB

for script in sys.argv[1:]:
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run([engine_sim_bin("engine-sim-export"), "--script", script, "--out", tmp, "--formats", "wav",
                        "--clips", "idle,onload,offload,startup,shutdown", "--rpm-step", "500", "--rpm-max", "4000"],
                       check=True, capture_output=True)
        src = next(pathlib.Path(tmp).iterdir()); man = json.loads((src / "manifest.json").read_text())
        e = man["engine"]; eid = "ref_" + src.name
        dest = ROOT / "renders" / eid
        shutil.rmtree(dest, ignore_errors=True); (dest / "wav").mkdir(parents=True)
        loops = [c for c in man["clips"] if c.get("group") in ("onload", "offload")]
        idle, top = e["idleRpm"], max(c["targetRpm"] for c in loops)
        clips = []
        for c in man["clips"]:
            name, layer = c["name"], None
            if c.get("group") == "onload": layer, name = "full", "full_%05drpm" % round(c["targetRpm"])
            if c.get("group") == "offload": layer, name = "coast", "coast_%05drpm" % round(c["targetRpm"])
            db = level(layer, c["rpm"]["mean"], idle, top) if layer else (IDLE_DB if name == "idle" else ONESHOT_DB)
            shutil.copy(src / c["files"]["wav"], dest / "wav" / f"{name}.wav")
            entry = {"name": name, "kind": c["kind"], "layer": layer or name, "rpm": round(c["rpm"]["mean"], 1),
                     "levelDb": round(db, 2), "seconds": round(c["durationSeconds"], 3), "file": f"mp3/{name}.mp3"}
            if c.get("loop"): entry["loop"] = {"start": 0, "length": c["loop"]["length"]}
            if name == "startup": entry["events"] = {"catch": 1.0}
            clips.append(entry)
            encode(dest / "wav" / f"{name}.wav", dest / entry["file"], db + TOP_GAIN_DB)
        data = {"id": eid, "label": "REFERENCE (stock): " + e["name"], "style": "Engine Simulator's own stock engine, unchanged",
                "vehicle": None, "fuel": "stock", "cylinders": e["cylinders"], "litres": round(e["displacementLiters"], 2),
                "idleRpm": round(idle), "maxRpm": top, "crankSeconds": 0,
                "layers": {l: [{"clip": c["name"], "rpm": c["rpm"], "levelDb": c["levelDb"]} for c in clips if c["layer"] == l] for l in ("coast", "part", "full")},
                "clips": clips}
        (dest / "engine.json").write_text(json.dumps(data, indent=1) + "\n")
        print(eid, len(clips), "clips")
