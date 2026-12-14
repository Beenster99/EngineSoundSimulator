#!/usr/bin/env bash
# Builds Engine Simulator's exporter and probe (Linux/macOS) with our patch.
# Needs: cmake, a C++17 compiler, SDL2, SDL2_image, flex, bison (see engine-sim/README.md).
set -euo pipefail
cd "$(dirname "$0")/.."
git submodule update --init --recursive
cd engine-sim
git apply --check ../patches/0001-crank-loop-and-crank-seconds.patch 2>/dev/null && git apply ../patches/0001-crank-loop-and-crank-seconds.patch || echo "patch already applied"
# googletest is fetched as a GitHub archive; pass a local clone if that host is blocked:
#   GTEST_DIR=/path/to/googletest scripts/build_engine_sim.sh
extra=()
[ -n "${GTEST_DIR:-}" ] && extra+=("-DFETCHCONTENT_SOURCE_DIR_GOOGLETEST=$GTEST_DIR")
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release "${extra[@]}"
cmake --build build -j --target engine-sim-export boost-probe
echo "Built: engine-sim/build/engine-sim-export"
