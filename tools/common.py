"""Shared paths and engine list for the tools."""
import json, os, pathlib, shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent

def engine_sim_bin(name):
    """Engine Simulator tool: $ENGINE_SIM_BIN, else engine-sim/build (Linux, macOS) or engine-sim/build/Release (Windows)."""
    exe = name + (".exe" if os.name == "nt" else "")
    for d in [os.environ.get("ENGINE_SIM_BIN"), ROOT / "engine-sim/build/Release", ROOT / "engine-sim/build"]:
        if d and (pathlib.Path(d) / exe).exists():
            return str(pathlib.Path(d) / exe)
    found = shutil.which(exe)
    if found:
        return found
    raise SystemExit(f"{exe} not found: build Engine Simulator first (scripts/build_engine_sim) or set ENGINE_SIM_BIN")

def load_engines(only=None):
    """Engines in render order, merged with what make_engines.mjs worked out."""
    chars = json.loads((ROOT / "engines/characters.json").read_text())["engines"]
    summary = json.loads((ROOT / "engines/summary.json").read_text())
    want = set(only.split(",")) if only else None
    return [{**c, **summary[c["id"]]} for c in chars if (not want or c["id"] in want) and c["id"] in summary]
