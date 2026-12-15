# Engine Sound Simulator

A side project from Dead Iron UE: every engine in the game synthesised with
[Engine Simulator, community edition](https://github.com/kadaxo/engine-sim-community-ultimate)
(MIT, pinned at `86d84c3` as the `engine-sim` submodule), so it can be judged
by ear against the sounds made from real recordings. It is standalone:
nothing here changes Dead Iron UE, and nothing goes into the game unless the
owner decides so.

## What it makes

For each engine, in `renders/<engine>/`:

| Clip | What it is |
| --- | --- |
| `idle` | Idling on its own (governor or idle throttle), loop |
| `full_XXXXXrpm` | Held at that rpm on a dyno, full pedal: pulling hard, loop |
| `part_XXXXXrpm` | The same at half pedal, loop |
| `coast_XXXXXrpm` | The same with no fuel / closed throttle: the truck pushing the engine, loop |
| `limiter` | Full pedal in neutral at the governed speed, loop |
| `crank` | The starter turning the engine with no fuel, loop |
| `startup` | Crank with no fuel, fuel on, catch, settle to idle |
| `catch` | `startup` from the moment the fuel goes on |
| `shutdown` | Switched off at idle, running down to a stop |
| `rev_blip` | A free rev from idle |
| `sweep_onload_up`, `sweep_offload_down` | Slow sweeps across the rev range (for a granular player), with rpm telemetry |

Loops run from the game's idle to its governed speed in nine or so steps.
`engine.json` lists every clip with its rpm, layer, loop points, in-game
level and, for the startup, the crank, fuel-on and catch times. The `mp3/`
files carry the in-game level (louder with revs, coasting quieter than
pulling: `LEVELS` in `tools/render.py`); the `wav/` masters (not in git;
rerender to get them) are all at -18 LUFS.

The listening page (`listen/`) starts each engine, revs it on a pedal or
holds it at any rpm and load, crossfading the loops the way a game would, and
plays every clip.

The bench also runs Engine Simulator itself in the browser (WebAssembly,
`web/`): design any engine at the top of the page, or start from a Dead Iron
truck or a ready-made engine, and hear it start, idle and rev live.

## Where the engines come from

- `game/dead-iron-engines.json` is copied from a Dead Iron UE checkout
  (`Data/Sim/Vehicles`) by `tools/sync_game.py`: cylinders, fuel, idle and
  governed speed, starter, mass and gearing.
- `engines/characters.json` gives each engine its build and 1970s character
  (bore, stroke, compression, layout, exhaust), after a real period engine of
  the same kind. Diesels use Engine Simulator's diesel model with an old
  mechanical pump (no pilot injection, so the hard knock), and no turbos.
- `tools/make_engines.mjs` turns both into Engine Simulator scripts
  (`engines/mr/*.mr`) with the simulator's own engine builder.
  `tools/tune_idle.py` sets the petrol engines' idle throttle so they idle
  at the game's speed (diesels' governors hold it already).

| Engine | Game vehicle | Cylinders | Litres | Idle / governed |
| --- | --- | --- | --- | --- |
| Scout, petrol 4 | scout | 4 | 2.29 | 620 / 3550 |
| Scout, diesel conversion 4 | scout (engineDiesel) | 4 | 2.29 | 650 / 3600 |
| Wayfarer, light diesel V8 | wayfarer | 8 | 3.89 | 600 / 3200 |
| Ranger, diesel 6 | ranger | 6 | 5.50 | 560 / 2700 |
| Carrier, diesel 6 | carrier | 6 | 5.79 | 560 / 2400 |
| Surveyor, diesel 6 | surveyor | 6 | 6.57 | 560 / 2400 |
| Surveyor III (V3 pilot), multifuel 6 | surveyor (V3) | 6 | 8.03 | 560 / 2400 |
| Drover, diesel 6 | drover | 6 | 10.45 | 560 / 2400 |
| Colossus, big diesel V8 | colossus | 8 | 14.84 | 500 / 2200 |
| Thane, tank diesel 6 | thane | 6 | 19.09 | 600 / 2200 |
| Gunner, petrol V8 | gunner | 8 | 3.53 | 560 / 2700 |

The Gunner's sim data in the game is still a copy of the Ranger's (diesel
6), so it is made a petrol V8 here, as its description says.

## Running it

```
scripts/build_engine_sim.sh                 # Linux/macOS (or scripts/build_engine_sim.ps1 -Vcpkg C:\vcpkg on Windows)
python tools/sync_game.py --game ../Dead-Iron-UE
node tools/make_engines.mjs
python tools/tune_idle.py                   # petrol idles
python tools/render.py                      # all engines, about 2 minutes each on 4 cores
python tools/page.py                        # listen/build/ (recorded clips)
node tools/make_engines.mjs --values-out web/dead-iron-engines.json
node tools/web_presets.mjs                  # web/presets.json, web/builder/
ES=engine-sim NATIVE=engine-sim/build OBJ=/tmp/wasm-obj web/wasm/build.sh   # needs emsdk; web/engine/
python tools/web_build.py                   # the live designer into listen/build/
python -m http.server -d listen/build 8000  # then open http://localhost:8000
```

Needs Python 3.9+ with numpy, Node 18+, and ffmpeg (with libmp3lame) on the
path. `--only scout,wayfarer` limits any step to some engines.
`ENGINE_SIM_BIN` points the tools at another Engine Simulator build.

## Our change to Engine Simulator

`patches/0001-exporter-crank-and-knock.patch` adds to the exporter a
`crank` clip (the starter turning the engine with no fuel, as a loop) and
`--crank-seconds`, so the startup clip cranks for a while before the fuel
goes on instead of catching at once.

It also makes the diesel knock tunable. Stock Engine Simulator rings every
diesel's combustion knock at a fixed 1.4 kHz and 3 kHz, which sounds like a
small, light tick on a big truck engine. `--knock-hz`, `--knock-q`,
`--knock-level` and `--tick-level` move the ring and set its weight and the
injector tick level. Each diesel's `knock` in `engines/characters.json`
sets these: the ring gets lower for bigger bores (about 480 Hz on the Scout
diesel down to about 220 Hz on the Thane) and heavier, and the tick is kept
quiet.

## Exhaust pipework

The engine builder gives every cylinder an almost equal primary pipe and an
open outlet, so engines lose the note the stock engines have.
`tools/make_engines.mjs` reworks the pipework the way the stock ZIL-130 is
built:

- Primaries step up in whole header spacings along each bank (1.6 x bore).
- There is a muffler volume and a restricted outlet.
- V8s, diesel V8s included, get one exhaust per bank, with the second bank's
  pipe a little shorter than the first.

Each engine has its own exhaust character (impulse response). The first
renders used `mild_exhaust_0` on everything, which cut almost everything
above 200 Hz, so every engine sounded muffled and alike.

## Starter motor and battery

Engine Simulator models the exhaust and the engine block only, so
`tools/starter.py` synthesises the starter motor from the simulated crank
speed and `tools/render.py` mixes it into every crank and startup clip: the
pinion and ring gear whine, the motor's commutator and brushes, strain on each
compression, the solenoid clunk (`tools/sounds`, from Dead Iron UE) and the
spin-down after the catch. Each engine is also cranked with a weak and a
nearly flat battery (`--starter-rpm` lower and our `--starter-torque` below
1, so compression nearly stops it): `crank_weak`, `startup_weak`,
`crank_flat`, `startup_flat`, plus `dead_battery` (clicks only).

## Limits

- Exhaust and engine block from the simulator; the starter motor is ours
  (synthesised). No gearbox, tyres or wind: the bench layers those.
- The diesel model doesn't know the coolant temperature: a cold start knocks
  no harder than a warm one.
- Renders are reproducible (`--seed 1`) on Linux and Windows.
