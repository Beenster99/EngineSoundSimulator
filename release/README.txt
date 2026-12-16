Engine Sound Simulator {VERSION} for Windows (64-bit)
=====================================================

Synthesised engine sounds for every Dead Iron engine, made with Engine
Simulator (community edition) and our own changes to it.

What is in this folder
----------------------

Engine Simulator\engine-sim-app.exe
    Engine Simulator's own window. Press the LOAD ENGINE button (or open
    the engine list) and pick an engine from engines\dead-iron to drive it
    with the full gauges, scope and dyno. The Dead Iron engines carry their
    own diesel knock settings, so they sound as they do on the bench.

Engine Simulator\engine-sim-export.exe
    The exporter that renders the game sound clips, from the command line,
    for example:
      engine-sim-export.exe --script assets\engines\dead-iron\ranger.mr --out ranger-sounds

Engine Sound Bench.exe
    The listening bench in its own window: start any engine, rev it, hold
    any rpm and load, pick the battery, and blend the effect layers (gearbox
    and differential whine, tappets, misfires, tone, bangs, creaks, brake
    squeak) over it. Keep it next to the "bench" folder. It uses Microsoft
    Edge WebView2, which comes with Windows 10 and 11.

EngineSoundPack-{VERSION}.zip (a separate download on the release page)
    The game-ready sound pack: every clip as WAV at its in-game level, a
    data file per engine (rpm, load, loop points) and pack.json, which says
    how a game plays them.

Windows may say "Windows protected your PC" because the programs aren't
signed: choose More info, then Run anyway.

Licences: Engine Simulator is MIT (see Engine Simulator\licenses). The effect
layers were generated with ElevenLabs on a paid plan (commercial use).
