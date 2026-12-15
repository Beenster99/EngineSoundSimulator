// Runs Engine Simulator (WebAssembly) live: keeps the audio player about
// 0.15 s ahead, turns the key (starter, fuel, catch), holds a petrol idle,
// adds the starter motor's own sound and sets the level once per engine.
importScripts('engine/engine-sim.js');

const SR = 44100, BLOCK = 0.004;               // the session's block: 176 samples
let M = null, ready = null, loaded = false;
let player = null, produced = 0, played = 0, starved = 0, lastStarved = 0;
let info = null, spec = null;
let pedal = 0, dyno = 0, holdLoad = 0;
let key = 'off', keyT = 0, ignition = false, starter = false, caught = false;
let idleFloor = 0, idleI = 0, idleRpmS = 0, above = 0, below = 0;
const IDLE = (typeof IDLE_TUNE !== 'undefined') ? IDLE_TUNE : { tau: 0.1, kp: 3, ki: 4, kd: 2, imax: 10, fmax: 15 };
let gain = 0, gainSet = false, levelSum = 0, levelN = 0, crankRms = 0;
let running = false, timer = null, simCost = 0, simDone = 0;
const AHEAD = 0.15;

// The engine (WebAssembly inside the .js) and its script library
ready = Promise.all([EngineSim(), fetch('engine/es-lib.json').then(r => r.json())]).then(([m, lib]) => {
  M = m;
  for (const [path, f] of Object.entries(lib)) {
    const full = '/es/' + path;
    M.FS.mkdirTree(full.slice(0, full.lastIndexOf('/')));
    M.FS.writeFile(full, f.t !== undefined ? f.t : Uint8Array.from(atob(f.b), c => c.charCodeAt(0)));
  }
  postMessage({ type: 'ready' });
}).catch(e => postMessage({ type: 'error', message: 'Engine Simulator did not load: ' + e }));

const BATTERY = {
  good: { rpm: 1.0, torque: 1.0, level: 1.4, bright: 6500, strain: 0.6 },
  weak: { rpm: 0.74, torque: 0.8, level: 1.15, bright: 4200, strain: 1.0 },
  flat: { rpm: 0.56, torque: 0.7, level: 0.95, bright: 2800, strain: 1.4 }
};

// ---- Starter motor (see tools/starter.py): ring gear, commutator, armature,
// brushes and grit, all following the crank speed, straining as compression
// slows it, darker on a tired battery
function biquad(type, f, q) {
  const w = 2 * Math.PI * f / SR, c = Math.cos(w), s = Math.sin(w), a = s / (2 * q);
  let b0, b1, b2; const a0 = 1 + a, a1 = -2 * c, a2 = 1 - a;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; }
  else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
  else { b0 = a; b1 = 0; b2 = -a; }
  const k = [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return x => { const y = k[0] * x + k[1] * x1 + k[2] * x2 - k[3] * y1 - k[4] * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
}
const starterSynth = {
  reset(litres, battery) {
    const b = BATTERY[battery] || BATTERY.good;
    this.b = b; this.teeth = Math.round(95 + 2.5 * litres); this.ratio = litres < 6 ? 11 : 12; this.seg = litres < 6 ? 24 : 28;
    this.ph = 0; this.motorRpm = 0; this.engaged = 0; this.smooth = 0; this.prevSmooth = 0; this.mean = 0;
    this.brushHp = biquad('hp', 1800, 0.7); this.brushLp = biquad('lp', 7000, 0.7);
    this.gritHp = biquad('hp', 300, 0.7); this.gritLp = biquad('lp', 2500, 0.7);
    this.outLp1 = biquad('lp', b.bright, 0.7); this.outLp2 = biquad('lp', b.bright, 0.7); this.outHp = biquad('hp', 25, 0.7);
  },
  // Fills `out` (adds to it) for one block at crank speed `rpm`
  block(out, n, rpm, on) {
    // Pinion in while the key is held; after it lets go the motor spins down
    const dt = n / SR;
    if (on) { this.motorRpm = rpm; this.engaged = Math.min(1, this.engaged + dt / 0.015); }
    else { this.motorRpm *= Math.exp(-dt / 0.35); this.engaged *= Math.exp(-dt / 0.25); }
    if (this.engaged < 1e-3) return;
    this.prevSmooth = this.smooth; this.smooth += (this.motorRpm - this.smooth) * Math.min(1, dt / 0.006);
    this.mean = this.mean ? this.mean + (this.motorRpm - this.mean) * Math.min(1, dt / 0.6) : this.motorRpm;
    const mean = Math.max(1, this.mean);
    const decel = -(this.smooth - this.prevSmooth) / dt / mean;
    const load = Math.min(1.5, Math.max(0, decel / 6));
    const slow = Math.min(1, Math.max(0, 1 - this.motorRpm / mean));
    const strain = this.b.strain * (0.5 * load + slow);
    const rps = this.motorRpm / 60, T = this.teeth, R = this.ratio, S = this.seg;
    for (let i = 0; i < n; i++) {
      this.ph += 2 * Math.PI * rps / SR;
      const p = this.ph, mp = R * p;
      const mesh = Math.sin(T * p) + 0.45 * Math.sin(2 * T * p + 1.1) + 0.22 * Math.sin(3 * T * p + 2.3);
      const comm = Math.sin(S * mp) + 0.35 * Math.sin(2 * S * mp + 0.7);
      const thrum = Math.sin(mp) + 0.5 * Math.sin(2 * mp + 0.4);
      const brush = this.brushLp(this.brushHp(Math.random() * 2 - 1)) * (1 + 0.6 * Math.sin(S * mp)) * 2.2;
      const sg = Math.sin(T * p);
      const grit = this.gritLp(this.gritHp(Math.random() * 2 - 1)) * (0.5 + 0.5 * sg * sg) * 1.6;
      let y = 0.55 * mesh * (0.7 + 0.5 * strain) + 0.22 * comm * (0.8 - 0.2 * Math.min(strain, 1))
        + 0.35 * thrum * (0.6 + 0.6 * strain) + 0.2 * brush * (0.6 + 0.8 * strain) + 0.3 * grit * (0.5 + strain);
      y = this.outHp(this.outLp2(this.outLp1(y)));
      out[i] += y * this.engaged * this.level;
    }
    if (this.ph > 1e6) this.ph %= 2 * Math.PI * 1000;
  },
  level: 0
};

onmessage = async e => {
  const d = e.data;
  if (d.type === 'port') {
    player = d.port;
    player.onmessage = m => { played = m.data.played; starved = m.data.starved; };
    return;
  }
  await ready;
  if (d.type === 'load') return load(d);
  if (d.type === 'flush') { produced = played; return; }
  if (d.type === 'key') return turnKey(d.on);
  if (d.type === 'pedal') { pedal = d.value; return; }
  if (d.type === 'hold') { dyno = d.rpm; holdLoad = d.load; M._es_dyno(dyno); return; }
  if (d.type === 'battery') {
    spec.battery = d.value;
    const b = BATTERY[d.value] || BATTERY.good;
    if (loaded) M._es_starter_motor((spec.starterRpm || info.starterRpm) * b.rpm, b.torque);
    return;
  }
};

function load(d) {
  stopLoop();
  spec = d;
  M.FS.writeFile('/engine.mr', d.mr);
  const b = BATTERY[d.battery] || BATTERY.good;
  const ok = M.ccall('es_load', 'number', ['string', 'number', 'number', 'number', 'number'],
    ['/engine.mr', d.simHz || 0, (d.starterRpm || 0) * b.rpm, b.torque, d.listener || 0]);
  if (!ok) { loaded = false; postMessage({ type: 'error', message: M.UTF8ToString(M._es_error()) }); return; }
  info = JSON.parse(M.UTF8ToString(M._es_info()));
  loaded = true; key = 'off'; ignition = false; starter = false; caught = false;
  idleFloor = 0; idleI = 0; idleRpmS = 0; pedal = 0; dyno = 0; holdLoad = 0;
  gain = d.gain || 0; gainSet = !!d.gain; levelSum = 0; levelN = 0; crankRms = 0;
  starterSynth.reset(info.litres, d.battery); starterSynth.level = 0;
  M._es_ignition(0); M._es_starter(0); M._es_dyno(0); M._es_throttle(0);
  produced = played; simCost = 0; simDone = 0; lastStarved = starved;
  postMessage({ type: 'loaded', info });
  startLoop();
}

// The key: a dead battery only clicks (the page plays that); otherwise the
// starter turns the engine over, fuel and spark come on after a moment, and
// when it catches the key is let go
function turnKey(on) {
  if (!loaded) return;
  if (on) {
    starterSynth.reset(info.litres, spec.battery);
    key = 'cranking'; keyT = 0; caught = false; starter = true; ignition = false; idleFloor = 0; idleI = 0; idleRpmS = 0;
    M._es_starter(1); M._es_ignition(0);
    postMessage({ type: 'event', what: 'crank' });
  } else {
    key = 'off'; starter = false; ignition = false; M._es_starter(0); M._es_ignition(0); M._es_throttle(0);
    postMessage({ type: 'event', what: 'off' });
  }
}

function startLoop() { running = true; if (!timer) timer = setInterval(pump, 8); }
function stopLoop() { running = false; clearInterval(timer); timer = null; }

const blockBuf = new Float32Array(Math.ceil(SR * BLOCK) + 4);
let stateT = 0, simTime = 0;
function pump() {
  if (!loaded || !player) return;
  const t0 = performance.now();
  let made = 0;
  // Keep AHEAD seconds queued; never spend more than ~6 ms per tick
  while ((produced - played) / SR < AHEAD && performance.now() - t0 < 6) {
    stepBlock();
    made++;
  }
  if (made) { simCost += performance.now() - t0; simDone += made * BLOCK; }
  if (performance.now() - stateT > 50) {
    stateT = performance.now();
    const rpm = M._es_rpm();
    postMessage({ type: 'state', rpm, throttle: M._es_throttle_applied(), key, caught, starved: starved - lastStarved,
      speed: simDone > 0.5 ? simDone / (simCost / 1000) : 0, gain, idleFloor });
    lastStarved = starved;
    if (simDone > 2) { simDone *= 0.5; simCost *= 0.5; }
  }
}

function stepBlock() {
  const rpmBefore = M._es_rpm();
  keyT += BLOCK;
  // Turning the key: crank 0.6 s on the starter alone, then fuel and spark
  if (key === 'cranking') {
    if (!ignition && keyT > (spec.fuelDelay ?? 0.6)) { ignition = true; M._es_ignition(1); postMessage({ type: 'event', what: 'fuel' }); }
    const s = Math.max(60, (spec.starterRpm || info.starterRpm) * (BATTERY[spec.battery] || BATTERY.good).rpm);
    // Caught: running on its own above cranking speed for a quarter second
    above = ignition && rpmBefore > Math.max(1.6 * s, 0.75 * (spec.idleRpm || 600)) ? above + BLOCK : 0;
    if (above > 0.25) {
      caught = true; key = 'running'; starter = false; M._es_starter(0); postMessage({ type: 'event', what: 'catch' });
    } else if (keyT > (spec.crankLimit || 8)) {
      key = 'failed'; starter = false; M._es_starter(0); postMessage({ type: 'event', what: 'nocatch' });
    }
  }
  below = key === 'running' && rpmBefore < 80 ? below + BLOCK : 0;
  if (below > 0.4) { key = 'stalled'; below = 0; postMessage({ type: 'event', what: 'stall' }); }

  // A petrol engine's idle: hold the idle speed with a little throttle, as an
  // idle air valve would (a diesel's governor does this itself)
  let floor = 0;
  if (spec.fuel !== 'diesel' && ignition && spec.idleRpm && !dyno) {
    // PID on a smoothed speed: the engine answers the throttle slowly, and
    // its speed swings within every cycle
    const prev = idleRpmS || rpmBefore;
    idleRpmS += (rpmBefore - idleRpmS) * Math.min(1, BLOCK / IDLE.tau);
    const err = (spec.idleRpm - idleRpmS) / spec.idleRpm;
    const rate = (idleRpmS - prev) / BLOCK / spec.idleRpm;      // per second
    // learn only once running (no wind-up while cranking or revving)
    if (key === 'running' && pedal < 0.02)
      idleI = Math.min(IDLE.imax, Math.max(0, idleI + err * BLOCK * IDLE.ki));
    // work in idle-valve opening (percent of a 250 cfm throttle body); the
    // throttle's air flow grows with the square of the pedal
    const pct = Math.min(IDLE.fmax, Math.max(0, IDLE.kp * err + idleI - IDLE.kd * rate));
    idleFloor = Math.sqrt(((spec.idleBase || 0) + pct * 250 / (spec.throttleFlow || 250)) / 100 * 0.64);
    floor = key === 'cranking' ? Math.max(idleFloor, 0.06) : idleFloor;
  }
  const thr = dyno ? holdLoad : Math.max(pedal, floor * (1 - pedal));
  M._es_throttle(thr);

  const r = M._es_advance(BLOCK);
  const n = M._es_audio_length();
  const p = M._es_audio() >> 2;
  const out = blockBuf.subarray(0, n);
  out.set(M.HEAPF32.subarray(p, p + n));
  const rpm = M._es_rpm();

  // Level: set once per engine, from its idle, so revs stay louder than idle
  let sq = 0; for (let i = 0; i < n; i++) sq += out[i] * out[i];
  const rms = Math.sqrt(sq / Math.max(1, n));
  if (key === 'cranking' && keyT > 0.2) crankRms = crankRms ? crankRms * 0.97 + rms * 0.03 : rms;
  if (!gainSet) {
    if (caught && keyT > 1.5 && Math.abs(rpm - (spec.idleRpm || rpm)) < 0.2 * (spec.idleRpm || rpm) && pedal < 0.05) {
      levelSum += sq; levelN += n;
      if (levelN > SR * 1.0) { gain = 0.05 / Math.sqrt(levelSum / levelN); gainSet = true; postMessage({ type: 'level', gain }); }
    } else if (rms > 0) {
      // Until then, a guess from what is playing (cranking is about 8 dB under idle)
      const want = 0.05 / ((key === 'cranking' ? rms * 2.5 : rms) + 1e-9);
      gain = gain ? gain + (want - gain) * 0.02 : want;
    }
  }
  starterSynth.level = (BATTERY[spec.battery] || BATTERY.good).level * (crankRms || rms) * 0.5;
  starterSynth.block(out, n, Math.max(rpm, 0), starter);
  for (let i = 0; i < n; i++) out[i] *= gain;
  if (r < 0) { postMessage({ type: 'error', message: 'The simulation became unstable. Try a higher quality setting or a heavier flywheel.' }); loaded = false; }
  const chunk = new Float32Array(out);
  player.postMessage(chunk, [chunk.buffer]);
  produced += n;
}
