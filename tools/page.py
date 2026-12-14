#!/usr/bin/env python3
"""Gather the rendered engines into a listening page: listen/build/.

    python tools/page.py

listen/build/index.html opens in any browser from a local web server
(python -m http.server -d listen/build), and is what gets published as the
listening page.
"""
import json, pathlib, shutil, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from common import ROOT, load_engines

out = ROOT / "listen/build"
if out.exists():
    shutil.rmtree(out)
(out / "data").mkdir(parents=True)
shutil.copy(ROOT / "listen/index.html", out / "index.html")
# The published page may hold 512 files at most, so these one-shots stay in
# renders/ but are left off the page.
SKIP = {"sweep_onload_up", "sweep_offload_down", "rev_blip", "limiter", "catch"}


def copy_clips(d, src):
    d["clips"] = [c for c in d["clips"] if c["name"] not in SKIP]
    (out / "audio" / d["id"]).mkdir(parents=True)
    for c in d["clips"]:
        c["file"] = c["file"].removeprefix("mp3/")
        c.pop("telemetry", None)
        shutil.copy(src / "mp3" / c["file"], out / "audio" / d["id"] / c["file"])


game = json.loads((ROOT / "game/dead-iron-engines.json").read_text())
engines = []
for eng in load_engines():
    src = ROOT / "renders" / eng["id"]
    if not (src / "engine.json").exists():
        continue
    d = json.loads((src / "engine.json").read_text())
    d["dir"] = f"audio/{eng['id']}/"
    d["exhaust"] = eng.get("impulseResponse") or json.loads((ROOT / "engines/characters.json").read_text())["defaults"][eng["fuel"] if eng["fuel"] == "diesel" else "petrol"]["impulseResponse"]
    d["knock"] = eng.get("knock")
    veh = game["vehicles"].get(eng["vehicle"], {})
    if veh.get("gears"):
        d["drive"] = {"gears": veh["gears"], "axle": veh["axle"], "wheelRadius": veh["wheelRadius"]}
    copy_clips(d, src)
    engines.append(d)
# Stock reference engines (tools/import_reference.py) go last
for src in sorted((ROOT / "renders").glob("ref_*")):
    d = json.loads((src / "engine.json").read_text())
    d["dir"] = f"audio/{d['id']}/"
    copy_clips(d, src)
    engines.append(d)
about = (f"Rendered with Engine Simulator community edition (kadaxo/engine-sim-community-ultimate @ 86d84c3) "
         f"from Dead Iron UE engine data @ {game['commit'][:8]}. Exhaust and engine block only: no starter motor whine, "
         f"gearbox, tyres or wind.")
# Effect layers (listen/fx) and the knock comparison (renders/knocktest)
shutil.copytree(ROOT / "listen/fx", out / "fx", ignore=shutil.ignore_patterns("CREDITS.md"))
if (ROOT / "renders/knocktest").exists():
    shutil.copytree(ROOT / "renders/knocktest", out / "knocktest")
(out / "data/engines.json").write_text(json.dumps({"about": about, "engines": engines}))
print(f"{len(engines)} engines -> {out}")
