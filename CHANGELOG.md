# Changelog

Each release's sound changes. The version is in `VERSION`; pushing the tag
`v<version>` builds and publishes the release (`.github/workflows/release.yml`).

## 0.1.2

- The sound bench is now its own Windows app, Engine Sound Bench.exe: the
  same bench and sounds, in its own window instead of the web browser (it
  replaces "Open sound bench.bat"). Sounds are the same as 0.1.1.

## 0.1.1

Starts only; every rev sound is the same as 0.1.0.

- Starter motor matched to real recorded starts: a rough, low grinding whirr
  that rises and falls with each compression, instead of clean bright tones.
  A weak battery is slower, darker and labours harder; a nearly flat one
  almost stops between compressions.
- Even level from crank to idle: cranking sits just under the idle level,
  the catch flare is held to a small lift, and every startup settles at the
  idle loop's level (it used to drop away after the catch).
- A stumble that dies back to cranking no longer counts as the catch.

## 0.1.0

First release: all 11 Dead Iron engines (Scout petrol and diesel, Wayfarer,
Ranger, Carrier, Surveyor, Surveyor III, Drover, Colossus, Thane, Gunner).

- Diesel knock with depth: each firing rings a set of block resonances from a
  deep thud upwards, with a noisy rattle, a little variation from firing to
  firing and a short echo inside the block. It sits about level with the
  exhaust instead of ticking in front of it, and gets deeper on bigger
  engines. Engine Simulator's own app uses it too (the settings travel in each
  engine script).
- Starter motor: Engine Simulator makes none, so it is synthesised from the
  simulated crank speed (ring gear whine, motor and brush buzz, strain on
  each compression, solenoid clunk, spin-down after the catch) and mixed into
  every crank and startup. Good, weak and nearly flat battery versions: a
  weaker battery cranks slower with less torque, so compression nearly stops
  it, and the motor sounds darker and more strained. A dead battery only
  clicks. The bench has a battery choice next to Start.
- Hitting a bump is a deep thump with a dull clank, not a squeak.
- Every engine has its own exhaust sound and pipework built like the stock
  ZIL-130 (stepped primaries, a muffler, an exhaust per bank on the V8s), so
  the engines no longer sound muffled or alike.
- Listening bench: engine-sim style tachometer, scope and spectrum; stock
  reference engines (ZIL-130 V8, Chevy 454, UAZ) for comparison; effect layers
  to blend over the engine (gearbox and differential whine, tappets, recorded
  diesel clatter, misfires, exhaust note, low/mid/high tone, suspension bangs,
  creaks, frame groans, rattles, brake squeak), saved per engine.
- Game sound pack: every clip as WAV at its in-game level, a data file per
  engine, the effect layers and pack.json describing how a game plays them.
- Windows download: Engine Simulator with the Dead Iron engines in its engine
  list, the exporter, and the bench.
