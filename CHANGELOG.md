# Changelog

Each release's sound changes. The version is in `VERSION`; pushing the tag
`v<version>` builds and publishes the release (`.github/workflows/release.yml`).

## 0.1.0

First release: all 11 Dead Iron engines (Scout petrol and diesel, Wayfarer,
Ranger, Carrier, Surveyor, Surveyor III, Drover, Colossus, Thane, Gunner).

- Diesel knock with depth: each firing rings a set of block resonances from a
  deep thud upwards, with a noisy rattle, a little variation from firing to
  firing and a short echo inside the block. It sits about level with the
  exhaust instead of ticking in front of it, and gets deeper on bigger
  engines. Engine Simulator's own app uses it too (the settings travel in each
  engine script).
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
