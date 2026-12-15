Engine Sound Simulator {VERSION} for Windows (64-bit)
=====================================================

An engine sound designer and synthesised sounds for every Dead Iron
engine, made with Engine Simulator (community edition) and our own changes
to it.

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

Open sound bench.bat
    Opens the bench in your browser. It is a live engine designer: start
    from a Dead Iron truck or a ready-made engine, or design your own
    (size, cylinders, petrol or diesel, valves, cams, exhaust and more),
    turn the key with a good or weak battery, rev it, and shape it with the
    graphic equaliser. "Engine file" saves the engine as a .mr file that
    engine-sim-app.exe can load. The recorded Dead Iron clips and the
    effect layers (gearbox and differential whine, tappets, misfires, bangs,
    creaks, brake squeak) are in the tabs at the bottom. Close the black
    window to stop it.

EngineSoundPack-{VERSION}.zip (a separate download on the release page)
    The game-ready sound pack: every clip as WAV at its in-game level, a
    data file per engine (rpm, load, loop points) and pack.json, which says
    how a game plays them.

Windows may say "Windows protected your PC" because the programs aren't
signed: choose More info, then Run anyway.

Licences: Engine Simulator is MIT (see Engine Simulator\licenses). The effect
layers were generated with ElevenLabs on a paid plan (commercial use).
