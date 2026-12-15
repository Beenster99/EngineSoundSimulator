#!/usr/bin/env bash
# Builds Engine Simulator's engine (no window, no audio device) to WebAssembly
# for the sound bench: web/engine/engine-sim.js + .wasm + .data (the "es"
# script library). Needs Emscripten (emsdk) and a patched engine-sim checkout
# whose piranha parser has been generated once by the native build
# (scripts/build_engine_sim.sh), which needs flex and bison.
#
#   ES=engine-sim NATIVE=engine-sim/build web/wasm/build.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
ES=$(cd "${ES:-$root/engine-sim}" && pwd)
NATIVE=$(cd "${NATIVE:-$ES/build}" && pwd)
OUT=${OUT:-$root/web/engine}
OBJ=${OBJ:-$root/build-wasm}
mkdir -p "$OUT" "$OBJ"

core=$(sed -n '/^add_library(engine-sim STATIC/,/^)/p' "$ES/CMakeLists.txt" | grep -o 'src/[a-z0-9_/]*\.cpp')
script=$(sed -n '/add_library(engine-sim-script-interpreter STATIC/,/^    )/p' "$ES/CMakeLists.txt" | grep -o '[a-z/]*src/[a-z0-9_]*\.cpp')
srcs=()
for f in $core $script src/game_audio/engine_session.cpp src/game_audio/wav_file.cpp; do srcs+=("$ES/$f"); done
for f in "$ES"/dependencies/submodules/piranha/src/*.cpp; do srcs+=("$f"); done
srcs+=("$NATIVE/dependencies/submodules/piranha/parser.auto.cpp" "$NATIVE/dependencies/submodules/piranha/scanner.auto.cpp")
for f in "$ES"/dependencies/submodules/simple-2d-constraint-solver/src/*.cpp; do srcs+=("$f"); done
srcs+=("$ES/dependencies/submodules/csv-io/src/csv_data.cpp" "$ES/dependencies/submodules/csv-io/src/information.cpp")
srcs+=("$here/api.cpp")

# Only FlexLexer.h from the system: its other headers are for the host libc
flex_inc="$OBJ/flex-include"; mkdir -p "$flex_inc"
cp "$(dirname "$(command -v flex)")/../include/FlexLexer.h" "$flex_inc/"
flags=(-O3 -std=c++17 -msimd128 -msse4.1 -include xmmintrin.h -DATG_ENGINE_SIM_PIRANHA_ENABLED -DUSE_CXX17_FILESYSTEM=1 -include cmath -include cstdlib
  -I"$ES/include" -I"$ES/scripting/include" -I"$ES/dependencies/submodules"
  -I"$ES/dependencies/submodules/piranha/include" -I"$NATIVE/dependencies/submodules/piranha"
  -I"$flex_inc" -Wno-everything)

objs=()
pids=()
for s in "${srcs[@]}"; do
  o="$OBJ/$(echo "$s" | md5sum | cut -c1-12)-$(basename "${s%.cpp}").o"
  objs+=("$o")
  if [ ! -f "$o" ] || [ "$s" -nt "$o" ]; then
    em++ "${flags[@]}" -c "$s" -o "$o" &
    pids+=($!)
    if [ ${#pids[@]} -ge "${JOBS:-8}" ]; then wait "${pids[0]}"; pids=("${pids[@]:1}"); fi
  fi
done
for p in "${pids[@]}"; do wait "$p"; done

em++ -O3 -msimd128 "${objs[@]}" -o "$OUT/engine-sim.js" \
  -sMODULARIZE=1 -sEXPORT_NAME=EngineSim -sENVIRONMENT=worker,web,node \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB -sSTACK_SIZE=4MB \
  -sEXPORTED_RUNTIME_METHODS=FS,UTF8ToString,HEAPF32,ccall,cwrap \
  -sEXPORTED_FUNCTIONS=_malloc,_free \
  -sSINGLE_FILE=1
# The script library as one JSON file ({path: text or base64}): the artifact
# viewer serves only common file types, so no .data or .wasm files
python3 - "$ES/es" "$OUT/es-lib.json" <<'PY'
import base64, json, os, sys
src, out = sys.argv[1], sys.argv[2]
lib = {}
for d, _, fs in os.walk(src):
    for f in sorted(fs):
        p = os.path.join(d, f); rel = os.path.relpath(p, src).replace(os.sep, '/')
        b = open(p, 'rb').read()
        try: lib[rel] = {'t': b.decode('utf-8')} if not f.endswith('.wav') else {'b': base64.b64encode(b).decode()}
        except UnicodeDecodeError: lib[rel] = {'b': base64.b64encode(b).decode()}
json.dump(lib, open(out, 'w'), separators=(',', ':'))
PY
rm -f "$OUT/engine-sim.wasm" "$OUT/engine-sim.data"
ls -la "$OUT"
