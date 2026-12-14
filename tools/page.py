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
engines = []
for eng in load_engines():
    src = ROOT / "renders" / eng["id"]
    if not (src / "engine.json").exists():
        continue
    d = json.loads((src / "engine.json").read_text())
    shutil.copytree(src / "mp3", out / "audio" / eng["id"])
    d["dir"] = f"audio/{eng['id']}/"
    for c in d["clips"]:
        c["file"] = c["file"].removeprefix("mp3/")
        c.pop("telemetry", None)
    engines.append(d)
game = json.loads((ROOT / "game/dead-iron-engines.json").read_text())
about = (f"Rendered with Engine Simulator community edition (kadaxo/engine-sim-community-ultimate @ 86d84c3) "
         f"from Dead Iron UE engine data @ {game['commit'][:8]}. Exhaust and engine block only: no starter motor whine, "
         f"gearbox, tyres or wind.")
(out / "data/engines.json").write_text(json.dumps({"about": about, "engines": engines}))
print(f"{len(engines)} engines -> {out}")
