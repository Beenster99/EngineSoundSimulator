#!/usr/bin/env python3
"""Copy the engine facts this tool needs out of a Dead Iron UE checkout.

    python tools/sync_game.py --game <path to Dead-Iron-UE>

Writes game/dead-iron-engines.json: for every vehicle with an engine, its
cylinders, fuel, idle and governed speed, torque curve, turbo, starter,
mass and gearing (Data/Sim/Vehicles/<kind>.json; the motorbikes from Data/Bikes/<id>/ride.json and
Tools/bikes/bought/<id>/ride.json), plus the git commit it
came from. Nothing in Dead Iron UE is changed.
"""
import argparse, json, subprocess, pathlib

KEEP_ENGINE = ["fuel", "cylinders", "idleRpm", "maxRpm", "torqueCurve", "turbo", "starter", "inertia"]


def engine_facts(e):
    out = {k: e[k] for k in KEEP_ENGINE if k in e}
    peak = max(e["torqueCurve"], key=lambda p: p[1])
    out["peakTorque"] = {"rpm": peak[0], "nm": peak[1]}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--game", required=True, help="Dead Iron UE checkout")
    ap.add_argument("--out", default="game/dead-iron-engines.json")
    a = ap.parse_args()
    root = pathlib.Path(a.game)
    names = json.loads((root / "Data/Vehicles/index.json").read_text())["kinds"]
    try:
        commit = subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    except OSError:
        commit = ""
    vehicles = {}
    for f in sorted((root / "Data/Sim/Vehicles").glob("*.json")):
        if f.name.startswith("_"):
            continue
        d = json.loads(f.read_text())
        kind = f.stem
        if d.get("trailer") or kind in ("boxtrailer", "cartrailer", "sixty"):
            continue  # trailers have no engine of their own
        gb = d.get("gearbox", {})
        v = {
            "name": names.get(kind, {}).get("name", d.get("name")),
            "mass": d.get("mass"),
            "wheelRadius": d.get("wheel", {}).get("radius"),
            "gears": [g for g in gb.get("gears", []) if g > 0],
            "axle": gb.get("axle"),
            "engine": engine_facts(d["engine"]),
        }
        for alt, block in (d.get("engines") or {}).items():
            v.setdefault("alternatives", {})[alt] = engine_facts(block["engine"])
        vehicles[kind] = v
    # The motorbikes (Data/Bikes/<id>/ride.json, Docs/Bikes.md): Torque Shed's ride spec, its engine put the same way.
    # The bought bikes' rides are committed under Tools/bikes/bought (their models stay on the PC).
    rides = sorted((root / "Data/Bikes").glob("*/ride.json")) + sorted((root / "Tools/bikes/bought").glob("*/ride.json"))
    for f in rides:
        d = json.loads(f.read_text())
        e = d["engine"]
        curve = [[0, 0]] + [[r, n] for r, n in zip(e["rpm"], e["nm"])]
        start = d.get("starter", {"torque": 9, "freeRpm": 1100, "fireRpm": 500, "fireTime": 0.25})
        vehicles[f.parent.name] = {
            "name": d.get("name"),
            "bike": True,
            "mass": d.get("bikeMass", 0) + d.get("riderMass", 0),
            "wheelRadius": d.get("rearRadius"),
            # (Overall: primary x gear; the final drive, the sprockets, as the axle.)
            "gears": [round(g * e.get("primary", 1.0), 3) for g in e["gears"]],
            "axle": e.get("finalDrive"),
            "engine": engine_facts({"fuel": "petrol", "cylinders": e.get("cylinders", 1), "idleRpm": e["idleRpm"],
                                    "maxRpm": e["redline"], "torqueCurve": curve, "starter": start}),
        }
    out = {"_about": "Engine facts copied from Dead Iron UE (Data/Sim/Vehicles) by tools/sync_game.py. Do not edit by hand.",
           "commit": commit, "vehicles": vehicles}
    pathlib.Path(a.out).write_text(json.dumps(out, indent=1) + "\n")
    print(f"{len(vehicles)} vehicles from {commit[:8]} -> {a.out}")


if __name__ == "__main__":
    main()
