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
    "good": {"rpm": 1.0, "torque": 1.0, "level": 2.0, "bright": 2600, "strain": 0.8},
    "weak": {"rpm": 0.74, "torque": 0.8, "level": 1.8, "bright": 2000, "strain": 1.2},
    "flat": {"rpm": 0.56, "torque": 0.7, "level": 1.6, "bright": 1500, "strain": 1.6},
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


def _pulses(phase, count, amp, jitter, rng, n):
    """An impulse each time phase passes a multiple of 2 pi / count (teeth,
    commutator bars), with random strength and a little timing jitter."""
    k = np.floor(phase * count / (2 * np.pi))
    idx = np.nonzero(np.diff(k) > 0)[0] + 1
    if jitter:
        idx = np.clip(idx + rng.integers(-jitter, jitter + 1, len(idx)), 0, n - 1)
    out = np.zeros(n)
    np.add.at(out, idx, amp * (0.45 + 0.55 * rng.random(len(idx))))
    return out


def _ring(x, hz, decay_s):
    """Each impulse rings a damped resonance (a struck tooth or bar)."""
    m = int(decay_s * 6 * SR)
    t = np.arange(m) / SR
    h = np.exp(-t / decay_s) * np.sin(2 * np.pi * hz * t)
    return np.convolve(x, h)[: len(x)]


def motor(rpm, engaged, eng, battery, seed=1, periodic=False):
    """Starter sound for a crank-speed track (rpm per sample) while engaged
    (0..1 per sample: 1 = pinion in and motor driving).

    Matched to the person's own recordings of real starts (15 Dec): a real
    starter is a gritty, low-mid whirr-grind (most energy 60-1200 Hz, 10-20 dB
    less above 1.2 kHz), not a set of clean tones, and it swings about 10-15 dB
    with every compression as the motor labours and frees. So: the ring gear
    teeth and commutator bars as rough impulse trains whose rate follows the
    crank, each ringing a short resonance, plus band noise, all darker and
    louder on each compression."""
    b = BATTERY[battery]
    rng = np.random.default_rng(seed)
    n = len(rpm)
    litres = float(eng.get("litres", 5))
    teeth = round(95 + 2.5 * litres)            # ring gear: bigger engine, bigger flywheel
    ratio = 11.0 if litres < 6 else 12.0        # pinion reduction
    segments = 24 if litres < 6 else 28         # commutator bars
    size = min(1.0, max(0.0, (litres - 1.5) / 13))   # 0 small car .. 1 big truck: deeper body
    rps = np.maximum(rpm, 0) / 60.0
    crank_phase = 2 * np.pi * np.cumsum(rps) / SR
    motor_phase = ratio * crank_phase

    # Load: the crank slowing on compression makes the motor strain
    mean = max(1.0, float(np.mean(rpm[engaged > 0.5])) if np.any(engaged > 0.5) else float(np.mean(rpm)))
    k = int(0.006 * SR)
    sm = np.convolve(np.pad(rpm, (k, k), mode="wrap" if periodic else "edge"), np.ones(2 * k + 1) / (2 * k + 1), "same")[k:-k]
    decel = -np.gradient(sm) * SR / mean           # per second, relative
    load = np.clip(decel / 6.0, 0, 1.5)
    slow = np.clip(1 - rpm / mean, 0, 1)            # near-stall = deep strain
    strain = np.clip(b["strain"] * (0.5 * load + slow), 0, 2)

    # Pinion on the ring gear: a rough tooth-by-tooth grind
    # (noise gated tooth by tooth, so it is rough rather than a clean tone)
    teeth_imp = _pulses(crank_phase, teeth, 1.0, 6, rng, n)
    gate = np.convolve(teeth_imp, np.hanning(int(0.0016 * SR) | 1), "same")
    grind_noise = _shape(rng.standard_normal(n), 250, 2600 - 600 * size, periodic)
    grind = grind_noise * (0.25 + gate) + 0.25 * _ring(teeth_imp, 900 - 300 * size, 0.0008)
    # Brushes on the commutator: a finer buzz at motor speed x bars
    bars = _pulses(motor_phase, segments, 1.0, 3, rng, n)
    buzz = _ring(bars, 1500, 0.0005)
    # Armature and housing: a low body that rises and falls with the motor
    body = np.sin(motor_phase) * 0.6 + _shape(rng.standard_normal(n), 60, 220 - 60 * size, periodic) * 2.5
    whirr = _shape(rng.standard_normal(n), 150, 1400, periodic)

    for v in (grind, buzz, body, whirr):
        v /= np.sqrt(np.mean(v ** 2)) + 1e-12
    free = 1 - np.minimum(strain, 1)
    y = (0.60 * grind * (0.55 + 0.45 * free + 0.35 * strain)
         + 0.25 * buzz * (0.5 + 0.5 * free)
         + 0.55 * body * (0.6 + 0.7 * strain)
         + 0.45 * whirr * (0.5 + 0.6 * strain))
    # Each compression: louder and rougher as the motor labours (about 12 dB
    # swing at a good battery, more when weak)
    y *= 0.35 + 0.65 * np.minimum(1.0, 0.25 + strain)
    y = _shape(y, 45, b["bright"], periodic)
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
