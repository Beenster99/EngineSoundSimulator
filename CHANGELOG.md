# Changelog

Each release's sound changes. The version is in `VERSION`; pushing the tag
`v<version>` builds and publishes the release (`.github/workflows/release.yml`).

## 0.2.0

The bench (Open sound bench.bat) is now a general engine designer that runs Engine Simulator live
in the web page (built to WebAssembly from `web/wasm`), no PC needed.

- Design any engine at the top: capacity, layout and cylinders, petrol or
  diesel, valves, bore/stroke, cams, compression, idle and redline, flywheel,
  exhaust pipes, manifold, pipe size and character, starter speed, and for
  diesels injection, clatter and knock. Every builder setting is under
  "Every setting". Save your own engines in the browser.
- Start from a Dead Iron truck (drop-down) or 26 ready-made engines,
  including a 6.0 V8, a 7.4 big-block, an old 4.2 straight six, a 6.2 diesel
  V8, a 12 L lorry diesel and a 27 L tank V12.
- Turn the key with a good, weak, nearly flat or dead battery; rev by pedal
  or hold an rpm and load; choose where you listen.
- Petrol engines hold their idle with an idle-air valve in the page.
- Ten-band graphic equaliser over a live spectrum, tachometer, firing-order
  wheel, level meter, spectrogram and oscilloscope.
- Effects, the recorded Dead Iron clips and the engine file moved to tabs at
  the bottom. The Thane left the game, so it left the bench.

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
