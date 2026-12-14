"""The starter motor, which Engine Simulator doesn't make: synthesised here from
the simulated crank speed and mixed into the crank and startup clips.

A starter is a series-wound DC motor driving the flywheel's ring gear through
a small pinion (about 11:1). What you hear, all following the crank speed:
  - the pinion and ring gear meshing: crank revs x ring gear teeth (a gritty
    whine, a few hundred Hz), with harmonics and a little rattle;
  - the motor: its commutator and brushes buzz at motor revs x segments, and
    the armature thrums at its own speed;
  - load: each compression stroke slows the crank and the motor labours
    (louder, rougher); the faster it recovers, the lighter it sounds;
  - the solenoid clunking in at the start, and at the catch the engine
    overrunning the pinion, then the motor spinning down as it lets go.
A weak or flat battery is the same machine with less to give: Engine
Simulator cranks it slower with less torque (so compression nearly stops
it), and here the motor sounds darker and more strained.
"""
import pathlib
import numpy as np

SR = 44100
BATTERY = {
    # sim starter speed and torque (fractions of the engine's own), and sound
    "good": {"rpm": 1.0, "torque": 1.0, "level": 1.4, "bright": 6500, "strain": 0.6},
    "weak": {"rpm": 0.74, "torque": 0.8, "level": 1.15, "bright": 4200, "strain": 1.0},
    "flat": {"rpm": 0.56, "torque": 0.7, "level": 0.95, "bright": 2800, "strain": 1.4},
}


def _shape(x, lo_hz, hi_hz, periodic=False):
    """Band-limit by FFT (circular, so a periodic input stays seamless)."""
    n = len(x)
    if not periodic:
        pad = int(0.05 * SR)
        x = np.concatenate([x, np.zeros(pad)])
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    g = 1 / (1 + (lo_hz / np.maximum(f, 1)) ** 4) / (1 + (f / hi_hz) ** 4)
    return np.fft.irfft(X * g, len(x))[:n]


def _sample(path):
    import subprocess
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(path), "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def motor(rpm, engaged, eng, battery, seed=1, periodic=False):
    """Starter sound for a crank-speed track (rpm per sample) while engaged
    (0..1 per sample: 1 = pinion in and motor driving)."""
    b = BATTERY[battery]
    rng = np.random.default_rng(seed)
    n = len(rpm)
    litres = float(eng.get("litres", 5))
    teeth = round(95 + 2.5 * litres)            # ring gear: bigger engine, bigger flywheel
    ratio = 11.0 if litres < 6 else 12.0        # pinion reduction
    segments = 24 if litres < 6 else 28         # commutator bars
    rps = np.maximum(rpm, 0) / 60.0
    crank_phase = 2 * np.pi * np.cumsum(rps) / SR
    mesh = sum(a * np.sin(k * teeth * crank_phase + p) for k, a, p in ((1, 1.0, 0), (2, 0.45, 1.1), (3, 0.22, 2.3)))
    motor_phase = ratio * crank_phase
    comm = np.sin(segments * motor_phase) + 0.35 * np.sin(2 * segments * motor_phase + 0.7)
    thrum = np.sin(motor_phase) + 0.5 * np.sin(2 * motor_phase + 0.4)

    # Load: the crank slowing on compression makes the motor strain
    mean = max(1.0, float(np.mean(rpm[engaged > 0.5])) if np.any(engaged > 0.5) else float(np.mean(rpm)))
    k = int(0.006 * SR)
    sm = np.convolve(np.pad(rpm, (k, k), mode="wrap" if periodic else "edge"), np.ones(2 * k + 1) / (2 * k + 1), "same")[k:-k]
    decel = -np.gradient(sm) * SR / mean           # per second, relative
    load = np.clip(decel / 6.0, 0, 1.5)
    slow = np.clip(1 - rpm / mean, 0, 1)            # near-stall = deep strain
    strain = b["strain"] * (0.5 * load + slow)

    noise = rng.standard_normal(n)
    brush = _shape(noise, 1800, 7000, periodic) * (1 + 0.6 * np.sin(segments * motor_phase))
    grit = _shape(rng.standard_normal(n), 300, 2500, periodic) * (0.5 + 0.5 * np.sin(teeth * crank_phase) ** 2)

    y = (0.55 * mesh * (0.7 + 0.5 * strain)
         + 0.22 * comm * (0.8 - 0.2 * np.minimum(strain, 1))
         + 0.35 * thrum * (0.6 + 0.6 * strain)
         + 0.20 * brush * (0.6 + 0.8 * strain)
         + 0.30 * grit * (0.5 + strain))
    y = _shape(y, 25, b["bright"], periodic)
    return y * engaged


def _rms(a):
    return float(np.sqrt(np.mean(a.astype(np.float64) ** 2)) + 1e-12)


def mix_startup(audio, telemetry_rows, events, eng, battery, solenoid=None):
    """Starter into a startup clip: telemetry rows (time_s, sample, rpm) give
    the crank speed; events give crankStart and catch (seconds)."""
    b = BATTERY[battery]
    n = len(audio)
    t_rows = np.array([float(r["sample"]) for r in telemetry_rows])
    rpm_rows = np.array([float(r["rpm"]) for r in telemetry_rows])
    idx = np.arange(n)
    rpm = np.interp(idx, t_rows, rpm_rows)
    start = int(events["crankStart"] * SR)
    catch = events.get("catch")
    release = int(((catch if catch else n / SR) + 0.12) * SR)
    # Pinion in from crankStart; at the catch the engine overruns it, then the
    # solenoid lets go and the motor spins down on its own
    engaged = np.zeros(n)
    engaged[start:min(release, n)] = 1.0
    ramp = int(0.015 * SR)
    engaged[start:start + ramp] = np.linspace(0, 1, min(ramp, n - start))
    motor_rpm = rpm.copy()
    if release < n:
        top = rpm[min(release, n - 1)]
        t = (idx[release:] - release) / SR
        motor_rpm[release:] = top * np.exp(-t / 0.35)
        engaged[release:] = np.exp(-t / 0.25)
    y = motor(motor_rpm, engaged, eng, battery)
    crank = slice(start + int(0.2 * SR), int(events["fuelOn"] * SR) if events.get("fuelOn") else release)
    ref = _rms(audio[crank]) if crank.stop > crank.start else _rms(audio)
    y *= b["level"] * ref / _rms(y[crank] if crank.stop > crank.start else y)
    out = audio + y
    if solenoid is not None:
        s = solenoid[: int(0.4 * SR)] * (b["level"] * ref / _rms(solenoid[: int(0.1 * SR)]) * 0.6)
        at = max(0, start - int(0.04 * SR))
        out[at:at + len(s)] += s[: n - at]
    return out


def mix_crank_loop(audio, mean_rpm, eng, battery, depth, seed=1):
    """Starter into the crank loop, seamless: the loop holds whole engine
    cycles, so the crank speed is made a whole number of revolutions with a
    compression wobble (depth = relative swing) locked to the loop's own
    compression beats."""
    b = BATTERY[battery]
    n = len(audio)
    L = n / SR
    cycles = max(1, round(L * mean_rpm / 120))
    mean = cycles * 120 / L
    beats = cycles * eng["cylinders"]
    # Line the wobble up with the loop's compression puffs (envelope phase)
    env = _shape(np.abs(audio), 1, 60, True)
    w = 2 * np.pi * beats * np.arange(n) / n
    phase = np.angle(np.sum(env * np.exp(-1j * w)))
    # Speed falls into each compression, then springs back
    rpm = mean * (1 + depth * (0.75 * np.sin(w - phase + np.pi / 2) + 0.25 * np.sin(2 * (w - phase))))
    y = motor(rpm, np.ones(n), eng, battery, seed=seed, periodic=True)
    y *= b["level"] * _rms(audio) / _rms(y)
    return audio + y


def solenoid_sample(dead_iron_sounds):
    p = pathlib.Path(dead_iron_sounds) / "Truck" / "solenoid_clunk_00.wav"
    return _sample(p) if p.exists() else None
