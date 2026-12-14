#!/usr/bin/env python3
"""Find each petrol engine's throttle opening at idle so it idles at the game's speed.

    python tools/tune_idle.py [--only scout,gunner]

Diesels need nothing: their governor holds the game's idle. Writes
engines/idle_openings.json, which tools/make_engines.mjs reads.
"""
import argparse, json, pathlib, re, subprocess, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from common import ROOT, engine_sim_bin, load_engines

def idle_of(mr):
    out = subprocess.run([engine_sim_bin("boost-probe"), str(mr), "--idle"], capture_output=True, text=True).stdout
    m = re.search(r"settled at (\d+) rpm", out)
    if not m:  # stalled
        return 0
    # Mean of the last few seconds, not the closing sample
    rpms = [float(x) for x in re.findall(r"idle\s+[\d.]+ s\s+(\d+) rpm", out)][-8:]
    return sum(rpms) / len(rpms) if rpms else float(m.group(1))

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--only")
    a = ap.parse_args()
    path = ROOT / "engines/idle_openings.json"
    openings = json.loads(path.read_text()) if path.exists() else {}
    for eng in load_engines(a.only):
        if eng["fuel"] == "diesel":
            continue
        target = eng["idleRpm"]
        lo, hi = 0.05, 4.0
        for _ in range(9):
            mid = (lo + hi) / 2
            openings[eng["id"]] = round(mid, 3)
            path.write_text(json.dumps(openings, indent=1) + "\n")
            subprocess.run(["node", str(ROOT / "tools/make_engines.mjs"), "--only", eng["id"]], check=True, capture_output=True)
            rpm = idle_of(ROOT / f"engines/mr/{eng['id']}.mr")
            print(f"{eng['id']}: opening {mid:.3f} % -> {rpm:.0f} rpm (want {target})")
            if abs(rpm - target) < 12:
                break
            if rpm > target: hi = mid
            else: lo = mid

if __name__ == "__main__":
    main()
