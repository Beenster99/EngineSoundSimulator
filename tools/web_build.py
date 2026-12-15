"""Assembles the live sound bench into listen/build: the page (web/), the
engine (web/engine, from web/wasm/build.sh), the presets (tools/web_presets.mjs),
effects (listen/fx) with the starter's solenoid sounds, and the recorded clips
that tools/page.py put there.

    python tools/web_build.py
"""
import pathlib, shutil, subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]
WEB, OUT = ROOT / "web", ROOT / "listen" / "build"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for f in ["index.html", "app.js", "engine-worker.js", "engine-worklet.js", "pipework.js", "presets.json"]:
        shutil.copy2(WEB / f, OUT / f)
    for d in ["builder", "engine"]:
        if (OUT / d).exists():
            shutil.rmtree(OUT / d)
        shutil.copytree(WEB / d, OUT / d)
    fx = OUT / "fx"
    if fx.exists():
        shutil.rmtree(fx)
    shutil.copytree(ROOT / "listen" / "fx", fx)
    for wav in sorted((ROOT / "tools" / "sounds").glob("solenoid_*.wav")):
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), "-b:a", "128k", str(fx / (wav.stem + ".mp3"))], check=True)
    # The live page has no use for the stock reference renders, and the Thane
    # left the game (14 Dec 2026): both stay out (the artifact holds 512 files)
    for d in list((OUT / "audio").glob("ref_*")) + [OUT / "audio" / "thane"]:
        if d.exists():
            shutil.rmtree(d)
    n = sum(1 for p in OUT.rglob("*") if p.is_file())
    print(f"{OUT}: {n} files")


if __name__ == "__main__":
    main()
