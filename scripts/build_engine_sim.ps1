# Builds Engine Simulator's exporter and probe on Windows (Visual Studio 2022) with our patch.
# Needs vcpkg (sdl2, sdl2-image; libvorbis and mp3lame optional) and WinFlexBison; see engine-sim/README.md.
param([Parameter(Mandatory = $true)][string]$Vcpkg)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
git submodule update --init --recursive
Push-Location engine-sim
git apply --check ..\patches\0001-crank-loop-and-crank-seconds.patch 2>$null
if ($LASTEXITCODE -eq 0) { git apply ..\patches\0001-crank-loop-and-crank-seconds.patch } else { Write-Host 'patch already applied' }
cmake -S . -B build -A x64 "-DCMAKE_TOOLCHAIN_FILE=$Vcpkg\scripts\buildsystems\vcpkg.cmake"
cmake --build build --config Release --target engine-sim-export boost-probe
Pop-Location
Write-Host 'Built: engine-sim\build\Release\engine-sim-export.exe'
