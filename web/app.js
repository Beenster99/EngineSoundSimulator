// Engine Sound Simulator: design an engine, build it with Engine Simulator's
// engine builder, run it live (engine-worker.js) and play it (engine-worklet.js)
{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const B = window.EngineBuilder, PW = window.Pipework;
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};

let PRESETS = null, CLIPS = null, FX = null;
let cur = null;          // the engine being designed: {id, label, values, knock, idleRpm, stepped, flyK}
let built = null;        // what the worker has loaded: {sig, mr, cur}
let worker = null, workerReady = false;
let ctx = null, master = null, vol = null, limiter = null, analyser = null, engineBus = null, playerNode = null;
let eqF = [], noteEq = null, misG = null, fxBus = null;
let running = false, keyState = 'off', rpm = 0, rpmShown = 0, thr = 0, pedal = 0, held = false, mode = 'free', autoT = 0;
let lastPedalSent = -1, buildBusy = false, dirty = false;

// ---------- engine maths ----------
const cylOf = v => B.LAYOUTS[v.layout].bank.length;
const litresOf = v => Math.PI / 4 * (v.bore / 10) ** 2 * (v.stroke / 10) * cylOf(v) / 1000;
const diesel = v => v.fuel === 'diesel';
const r1 = x => Math.round(x * 10) / 10;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const CAMS = {
  mild: { label: 'Mild: smooth, pulls low (old trucks)', intakeDuration: 200, exhaustDuration: 204, lobeSeparation: 114 },
  road: { label: 'Road: everyday car', intakeDuration: 214, exhaustDuration: 212, lobeSeparation: 112 },
  sport: { label: 'Sport: lumpy idle, more top end', intakeDuration: 236, exhaustDuration: 232, lobeSeparation: 110 },
  race: { label: 'Race: rough idle, screams at the top', intakeDuration: 268, exhaustDuration: 262, lobeSeparation: 106 }
};
const camOf = v => Object.keys(CAMS).find(k => CAMS[k].intakeDuration === v.intakeDuration && CAMS[k].exhaustDuration === v.exhaustDuration && CAMS[k].lobeSeparation === v.lobeSeparation) || 'custom';
const FLY = { light: 0.5, normal: 1, heavy: 2, vheavy: 3.5 };
const flyBase = v => (diesel(v) ? 8 : 5) + litresOf(v) * (diesel(v) ? 4 : 2.5);

// Fields that follow the engine's size and speed, as tools/make_engines.mjs sets them
function deriveSize(v) {
  const L = litresOf(v);
  v.rodLength = r1(v.stroke * 1.75);
  v.intakeLift = r1(clamp(v.bore * 0.11, 2, 20)); v.exhaustLift = r1(clamp(v.bore * 0.105, 2, 20));
  v.plenumVolume = r1(clamp(Math.max(0.8, L * 0.6), 0.1, 20));
  deriveSpeed(v);
}
function deriveSpeed(v) {
  const L = litresOf(v);
  v.throttleFlow = Math.round(clamp(L * v.redline / 2 / 28.317 * (diesel(v) ? 2.2 : 1.6), 50, 3000) / 10) * 10;
  v.revLimit = Math.round(v.redline * (diesel(v) ? 1.04 : 1.06) / 10) * 10;
  v.timingMaxRpm = Math.round(clamp(v.redline * 0.7, 1000, 15000) / 100) * 100;
}
function deriveFly() { cur.values.flywheel = r1(clamp(flyBase(cur.values) * (FLY[cur.flyK] || 1), 0.5, 100)); }
function setCapacity(L, ratio) {
  const v = cur.values, n = cylOf(v);
  ratio = ratio || v.bore / v.stroke;
  // litres = pi/4 * b^2 * s * n / 1e6 (mm), b = ratio * s
  const s = Math.cbrt(L * 1e6 / (Math.PI / 4 * ratio * ratio * n));
  v.stroke = r1(clamp(s, 30, 250)); v.bore = r1(clamp(ratio * s, 30, 200));
  deriveSize(v); deriveFly();
}
function setFuel(f) {
  const v = cur.values, was = v.fuel; v.fuel = f;
  if (f === 'diesel' && was !== 'diesel') {
    Object.assign(v, { compression: Math.max(v.compression, 18), timingIdle: 4, timingMax: 16, injection: v.injection || 'mechanical', dieselNoise: v.dieselNoise || 1.3, limiterTime: 0.15 });
    v.dieselIdleSpeed = cur.idleRpm = clamp(cur.idleRpm || 650, 300, 2000);
    if (v.redline > 5000) v.redline = 4500;
    cur.knock = cur.knock || PW.defaultKnock(v.bore);
  } else if (f !== 'diesel' && was === 'diesel') {
    Object.assign(v, { compression: Math.min(v.compression, 10.5), timingIdle: 12, timingMax: 34, limiterTime: 0.08 });
    cur.knock = null;
  }
  deriveSpeed(v); deriveFly();
}

// ---------- the basic settings ----------
const IR_GROUPS = () => {
  const all = Object.entries(B.IMPULSE_RESPONSES);
  return [['Exhausts', all.filter(([k]) => !k.startsWith('smooth_'))], ['Softer exhausts', all.filter(([k]) => k.startsWith('smooth_'))]];
};
const BASICS = [
  { id: 'cap', label: 'Capacity', unit: 'litres', min: 0.1, max: 30, step: 0.05,
    get: () => litresOf(cur.values), set: x => setCapacity(x), show: x => x.toFixed(2) + ' L' },
  { id: 'layout', label: 'Cylinders and layout', type: 'select',
    opts: () => Object.entries(B.LAYOUTS).map(([k, l]) => [k, `${l.bank.length} cyl: ${l.label}`]),
    get: () => cur.values.layout, set: x => { const L = litresOf(cur.values); cur.values.layout = x; setCapacity(L); } },
  { id: 'fuel', label: 'Fuel', type: 'select', opts: () => Object.entries(B.FUELS).map(([k, f]) => [k, f.label]),
    get: () => cur.values.fuel, set: x => setFuel(x) },
  { id: 'valves', label: 'Valves per cylinder', type: 'select', opts: () => Object.entries(B.VALVES).map(([k, t]) => [k, t.split(' (')[0]]),
    get: () => String(cur.values.valves), set: x => { cur.values.valves = x; } },
  { id: 'ratio', label: 'Bore and stroke', help: 'Long stroke pulls low and sounds lazier; short stroke revs higher', min: 0.7, max: 1.4, step: 0.01,
    get: () => cur.values.bore / cur.values.stroke, set: x => setCapacity(litresOf(cur.values), x),
    show: x => (x < 0.93 ? 'long stroke' : x > 1.07 ? 'short stroke' : 'square') + `, ${cur.values.bore} x ${cur.values.stroke} mm` },
  { id: 'cam', label: 'Camshafts', type: 'select', opts: () => [...Object.entries(CAMS).map(([k, c]) => [k, c.label]), ['custom', 'Custom (see every setting)']],
    get: () => camOf(cur.values), set: x => { if (CAMS[x]) { const { label, ...c } = CAMS[x]; Object.assign(cur.values, c); } } },
  { id: 'compression', label: 'Compression ratio', min: 6, max: 25, step: 0.1, get: () => cur.values.compression, set: x => { cur.values.compression = x; }, show: x => x.toFixed(1) + ' : 1' },
  { id: 'idle', label: 'Idle speed', min: 300, max: 1500, step: 10, get: () => cur.idleRpm, set: x => { cur.idleRpm = x; cur.values.dieselIdleSpeed = clamp(x, 300, 2000); }, show: x => x + ' rpm' },
  { id: 'redline', label: 'Redline (diesel: governed speed)', min: 1000, max: 16000, step: 50, get: () => cur.values.redline, set: x => { cur.values.redline = x; deriveSpeed(cur.values); }, show: x => x + ' rpm' },
  { id: 'fly', label: 'Flywheel', type: 'select', opts: () => [['light', 'Light: revs up and drops fast'], ['normal', 'Normal'], ['heavy', 'Heavy: slow to rev, smooth'], ['vheavy', 'Very heavy: lorry or tractor']],
    get: () => cur.flyK || 'normal', set: x => { cur.flyK = x; deriveFly(); } },
  { id: 'routing', label: 'Exhaust pipes', type: 'select', opts: () => Object.entries(B.EXHAUST_ROUTING),
    get: () => cur.values.exhaustRouting, set: x => { cur.values.exhaustRouting = x; } },
  { id: 'headers', label: 'Exhaust manifold', type: 'select', opts: () => [['stepped', 'Stepped pipes and a silencer box (old truck)'], ['equal', 'Equal pipes, open (builder standard)']],
    get: () => cur.stepped ? 'stepped' : 'equal', set: x => { cur.stepped = x === 'stepped'; } },
  { id: 'pipe', label: 'Exhaust pipe length', min: 0.3, max: 10, step: 0.1, get: () => cur.values.pipeLength / 1000, set: x => { cur.values.pipeLength = Math.round(x * 1000); }, show: x => x.toFixed(1) + ' m' },
  { id: 'dia', label: 'Exhaust pipe diameter', min: 20, max: 200, step: 1, get: () => cur.values.collectorDiameter, set: x => { cur.values.collectorDiameter = x; }, show: x => x + ' mm' },
  { id: 'ir', label: 'Exhaust character', type: 'select', groups: IR_GROUPS, get: () => cur.values.impulseResponse, set: x => { cur.values.impulseResponse = x; } },
  { id: 'exvol', label: 'Exhaust loudness', min: 0.1, max: 10, step: 0.05, get: () => cur.values.exhaustVolume, set: x => { cur.values.exhaustVolume = x; }, show: x => x.toFixed(2) + ' x' },
  { id: 'starter', label: 'Starter cranking speed', min: 100, max: 600, step: 10, get: () => cur.values.starterSpeed, set: x => { cur.values.starterSpeed = x; }, show: x => x + ' rpm' },
  { id: 'inj', label: 'Diesel injection', type: 'select', diesel: true, opts: () => Object.entries(B.INJECTION).map(([k, t]) => [k, t.split(' (')[0] + (k === 'mechanical' ? ', harder knock' : ', quieter')]),
    get: () => cur.values.injection, set: x => { cur.values.injection = x; } },
  { id: 'clatter', label: 'Diesel clatter', diesel: true, min: 0, max: 5, step: 0.05, get: () => cur.values.dieselNoise, set: x => { cur.values.dieselNoise = x; }, show: x => x.toFixed(2) + ' x' },
  { id: 'kLevel', label: 'Block knock (the clunk)', diesel: true, min: 0, max: 1.2, step: 0.01, get: () => (cur.knock || {}).level ?? 0, set: x => { knockSet({ level: x }); }, show: x => x ? Math.round(x * 100) + '%' : 'off' },
  { id: 'kDepth', label: 'Knock depth', diesel: true, min: 0, max: 6, step: 0.1, get: () => (cur.knock || {}).depth ?? 3, set: x => { knockSet({ depth: x }); }, show: x => x.toFixed(1) },
  { id: 'kHz', label: 'Knock ring (lower is a bigger block)', diesel: true, min: 120, max: 900, step: 5, get: () => (cur.knock || {}).hz ?? 400, set: x => { knockSet({ hz: x }); }, show: x => x + ' Hz' }
];
function knockSet(o) { cur.knock = Object.assign(cur.knock || PW.defaultKnock(cur.values.bore), o); }

function renderBasics() {
  $('basics').innerHTML = BASICS.map(f => {
    const id = 'b_' + f.id;
    if (f.type === 'select') {
      const body = f.groups ? f.groups().map(([g, list]) => `<optgroup label="${esc(g)}">${list.map(([k, t]) => `<option value="${esc(k)}">${esc(t)}</option>`).join('')}</optgroup>`).join('')
        : f.opts().map(([k, t]) => `<option value="${esc(k)}">${esc(t)}</option>`).join('');
      return `<div data-b="${f.id}"><label for="${id}">${esc(f.label)}</label><select id="${id}">${body}</select></div>`;
    }
    return `<div data-b="${f.id}"><label for="${id}">${esc(f.label)} <output id="${id}o"></output>${f.help ? `<small>${esc(f.help)}</small>` : ''}</label><input type="range" id="${id}" min="${f.min}" max="${f.max}" step="${f.step}"></div>`;
  }).join('');
  for (const f of BASICS) {
    const el = $('b_' + f.id);
    el.addEventListener(f.type === 'select' ? 'change' : 'input', () => { f.set(f.type === 'select' ? el.value : +el.value); changed(f.id); });
  }
}
function syncBasics() {
  const d = diesel(cur.values);
  for (const f of BASICS) {
    const el = $('b_' + f.id); const box = el.closest('[data-b]');
    box.hidden = !!f.diesel && !d;
    const v = f.get();
    el.value = v;
    if (f.show) $('b_' + f.id + 'o').textContent = f.show(+v);
  }
  const v = cur.values, L = litresOf(v), n = cylOf(v);
  $('sum').innerHTML = `${esc(L.toFixed(2))} L ${n === 1 ? 'single' : n + '-cylinder'} ${esc(d ? 'diesel' : v.fuel === 'e85' ? 'E85' : 'petrol')}<span>bore ${esc(v.bore)} mm, stroke ${esc(v.stroke)} mm, ${esc(v.valves)} valves a cylinder, fires ${esc((n / 2).toString())} times a turn, ${esc(Math.round(cur.idleRpm / 120 * n))} firings a second at idle</span>`;
  $('ename').value = v.name;
}

// Every builder field, section by section
function renderAdvanced() {
  $('adv').innerHTML = B.SECTIONS.map(s => `<h3>${esc(s.title)}</h3><div class="grid">` + s.fields.filter(f => f.id !== 'name').map(f => {
    const id = 'a_' + f.id;
    if (f.type === 'select') return `<div><label for="${id}">${esc(f.label)}</label><select id="${id}" data-a="${f.id}">${Object.entries(f.options()).map(([k, t]) => `<option value="${esc(k)}">${esc(t)}</option>`).join('')}</select></div>`;
    if (f.type === 'text') return `<div><label for="${id}">${esc(f.label)}</label><input type="text" id="${id}" data-a="${f.id}"></div>`;
    return `<div><label for="${id}">${esc(f.label)}${f.unit ? ` <small>${esc(f.unit)}</small>` : ''}</label><input type="number" id="${id}" data-a="${f.id}" min="${f.min}" max="${f.max}" step="${f.step}"></div>`;
  }).join('') + '</div>').join('');
  $('adv').addEventListener('change', e => {
    const el = e.target.closest('[data-a]'); if (!el) return;
    const f = el.dataset.a, num = el.type === 'number';
    cur.values[f] = num ? +el.value : el.value;
    if (f === 'dieselIdleSpeed' && diesel(cur.values)) cur.idleRpm = +el.value;
    changed('adv');
  });
}
function syncAdvanced() {
  for (const el of $('adv').querySelectorAll('[data-a]')) { const v = cur.values[el.dataset.a]; if (v !== undefined) el.value = v; }
}

function changed(what) {
  if (what !== 'adv') syncAdvanced();
  syncBasics();
  const problems = B.validate(cur.values);
  dirty = true;
  $('bstatus').className = 'status pending';
  $('bstatus').textContent = problems.length ? 'Check: ' + problems.map(p => p.message).join(' ') : 'Changed: press Build this engine to hear it.';
  $('build').classList.add('hot');
}

// ---------- presets and my engines ----------
function mine() { return store.get('ess-mine', []); }
function renderPresets(sel) {
  const g = (label, list, src) => `<optgroup label="${esc(label)}">${list.map(e => `<option value="${src}:${esc(e.id)}">${esc(e.label)}</option>`).join('')}</optgroup>`;
  const m = mine();
  $('preset').innerHTML = (m.length ? g('My engines', m, 'mine') : '') + g('Dead Iron vehicles', PRESETS.deadIron, 'dead') + g('Common engines', PRESETS.common, 'common');
  if (sel) $('preset').value = sel;
}
function pickPreset(key) {
  const [src, id] = key.split(':');
  const list = src === 'mine' ? mine() : src === 'dead' ? PRESETS.deadIron : PRESETS.common;
  const p = list.find(e => e.id === id) || PRESETS.deadIron[0];
  cur = JSON.parse(JSON.stringify({ id: p.id, src, label: p.label, values: p.values, knock: p.knock || null,
    idleRpm: p.idleRpm || (diesel(p.values) ? p.values.dieselIdleSpeed : 750), stepped: !!p.stepped, flyK: p.flyK || 'normal' }));
  if (!cur.values.name) cur.values.name = p.label;
  store.set('ess-engine', `${src}:${p.id}`);
  $('del').hidden = src !== 'mine';
  syncAdvanced(); syncBasics();
  fxForEngine(); eqForEngine(); clipsForEngine();
  build();
}
$('preset').onchange = () => pickPreset($('preset').value);
$('ename').oninput = () => { cur.values.name = $('ename').value.slice(0, 60) || 'My engine'; dirty = true; };
$('save').onclick = () => {
  const m = mine();
  const id = cur.src === 'mine' ? cur.id : 'm' + Date.now().toString(36);
  const entry = { id, label: cur.values.name || 'My engine', values: cur.values, knock: cur.knock, idleRpm: cur.idleRpm, stepped: cur.stepped, flyK: cur.flyK };
  const i = m.findIndex(e => e.id === id); if (i >= 0) m[i] = entry; else m.push(entry);
  store.set('ess-mine', m); cur.src = 'mine'; cur.id = id;
  renderPresets('mine:' + id); store.set('ess-engine', 'mine:' + id); $('del').hidden = false;
  $('bstatus').className = 'status'; $('bstatus').textContent = `Saved as "${entry.label}" in My engines, in this browser.`;
};
$('del').onclick = () => {
  store.set('ess-mine', mine().filter(e => e.id !== cur.id));
  renderPresets(); pickPreset($('preset').value);
};

// ---------- building and the live engine ----------
const sig = () => JSON.stringify([cur.values, cur.knock, cur.stepped, $('listener').value, simHz()]);
function makeScript(forFile) {
  // A petrol engine's idle is held by the page's idle valve, so the throttle
  // stop is shut here (else a fast stop holds the idle too high). The engine
  // file keeps the stop, for Engine Simulator's own app, which has no valve.
  const v = diesel(cur.values) || forFile ? cur.values : { ...cur.values, idleOpening: 0 };
  return PW.rework(B.generate(v), v.bore, cylOf(v), litresOf(v), { stepped: cur.stepped, knock: diesel(v) ? cur.knock : null });
}
// Simulation steps a second: what this device keeps up with (measured on
// earlier engines), more for high revs
function simHz() {
  const q = $('quality').value;
  if (q !== 'auto') return +q;
  const df = store.get('ess-speed', 1.3);
  const n = cylOf(cur.values);
  const fit = 0.65 / (0.012 * n * df) * 1000;
  const need = cur.values.redline * 1.6;
  return Math.round(clamp(Math.max(fit, Math.min(need, fit * 1.4)), 5000, 20000) / 500) * 500;
}
function build() {
  if (!workerReady || !cur) return;
  const problems = B.validate(cur.values);
  if (problems.length) { $('bstatus').className = 'status pending'; $('bstatus').textContent = 'Check: ' + problems.map(p => p.message).join(' '); return; }
  if (running) switchOff(true);
  const mr = makeScript();
  $('mr').value = makeScript(true);
  buildBusy = true; dirty = false;
  $('build').classList.remove('hot'); $('build').disabled = true; $('start').disabled = true;
  $('bstatus').className = 'status'; $('bstatus').textContent = 'Building the engine…';
  $('status').textContent = 'Building the engine…';
  const s = sig();
  built = { sig: s, mr, hz: simHz() };
  worker.postMessage({ type: 'load', mr, simHz: built.hz, fuel: cur.values.fuel, idleRpm: cur.idleRpm, throttleFlow: cur.values.throttleFlow, idleBase: diesel(cur.values) ? 0 : cur.values.idleOpening * 0.5, starterRpm: cur.values.starterSpeed,
    battery: batteryVal(), listener: +$('listener').value, gain: store.get('ess-gain-' + hash(s), 0) });
}
const batteryVal = () => $('battery').value === 'dead' ? 'flat' : $('battery').value;
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
$('build').onclick = () => build();
$('listener').onchange = () => { if (cur) build(); };
$('quality').onchange = () => { if (cur) build(); };

function startWorker() {
  worker = new Worker('engine-worker.js');
  worker.onmessage = e => {
    const d = e.data;
    if (d.type === 'ready') { workerReady = true; if (cur) build(); return; }
    if (d.type === 'error') { buildBusy = false; $('build').disabled = false; $('status').textContent = d.message; $('bstatus').textContent = d.message; running = false; return; }
    if (d.type === 'loaded') {
      buildBusy = false; $('build').disabled = false; $('start').disabled = false;
      $('bstatus').className = 'status';
      $('bstatus').textContent = `Built: ${d.info.cylinders} cylinder${d.info.cylinders === 1 ? "" : "s"}, ${d.info.litres.toFixed(2)} L, ${Math.round(built.hz / 1000)} thousand steps a second.`;
      $('status').textContent = 'Ready. Turn the key.';
      $('rpmSet').max = Math.round(cur.values.redline * 1.05); $('rpmSet').min = Math.max(300, Math.round(cur.idleRpm * 0.8));
      if (playerNode) connectPlayer();
      return;
    }
    if (d.type === 'level') { store.set('ess-gain-' + hash(built.sig), d.gain); return; }
    if (d.type === 'state') {
      rpm = d.rpm; thr = d.throttle;
      if (d.speed > 0 && d.speed < 50) {
        const cost = 1 / d.speed, n = cylOf(cur.values), per = cost / (0.012 * n * built.hz / 1000);
        store.set('ess-speed', clamp(store.get('ess-speed', 1.3) * 0.7 + per * 0.3, 0.2, 8));
      }
      if (d.starved > 30 && running && $('quality').value === 'auto') $('status').textContent = 'This device is struggling to keep up: the next build will use a lighter setting (or choose Fast).';
      return;
    }
    if (d.type === 'event') keyEvent(d.what);
  };
}

function connectPlayer() {
  const ch = new MessageChannel();
  playerNode.port.postMessage({ port: ch.port1 }, [ch.port1]);
  worker.postMessage({ type: 'port', port: ch.port2 }, [ch.port2]);
}

// ---------- audio ----------
function makeCtx() {
  if (ctx) return;
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start(0);
  if (ctx.state !== 'running') ctx.resume();
}
['touchend', 'pointerdown', 'mousedown', 'keydown'].forEach(t => document.addEventListener(t, () => { if (!ctx) makeCtx(); else if (ctx.state !== 'running') ctx.resume(); }, { capture: true, passive: true }));
const EQ_HZ = [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
async function audio() {
  if (!master) {
    makeCtx();
    master = ctx.createGain();
    vol = ctx.createGain(); vol.gain.value = volGain();
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3; limiter.knee.value = 4; limiter.ratio.value = 12; limiter.attack.value = 0.002; limiter.release.value = 0.15;
    analyser = ctx.createAnalyser(); analyser.fftSize = 8192; analyser.smoothingTimeConstant = 0.5;
    master.connect(vol).connect(limiter).connect(ctx.destination); limiter.connect(analyser);
    engineBus = ctx.createGain();
    let node = engineBus;
    eqF = EQ_HZ.map((f, i) => { const b = ctx.createBiquadFilter(); b.type = i === 0 ? 'lowshelf' : i === EQ_HZ.length - 1 ? 'highshelf' : 'peaking'; b.frequency.value = f; b.Q.value = 1.4; node.connect(b); node = b; return b; });
    noteEq = ctx.createBiquadFilter(); noteEq.type = 'peaking'; noteEq.Q.value = 1.4; noteEq.frequency.value = 40;
    misG = ctx.createGain();
    node.connect(noteEq).connect(misG).connect(master);
    fxBus = ctx.createGain(); fxBus.connect(master);
    applyEq(); applyTone();
    await ctx.audioWorklet.addModule('engine-worklet.js');
    playerNode = new AudioWorkletNode(ctx, 'engine-player', { numberOfInputs: 0, outputChannelCount: [1] });
    playerNode.connect(engineBus);
    connectPlayer();
  }
  if (ctx.state !== 'running') await ctx.resume();
}
const volGain = () => { const v = +$('vol').value / 100; return v * v * 1.6; };
$('vol').oninput = () => { $('volOut').textContent = $('vol').value + '%'; if (vol) vol.gain.setTargetAtTime(volGain(), ctx.currentTime, 0.03); };
$('volOut').textContent = $('vol').value + '%';

// Small recorded sounds (effects, solenoid)
const bufs = {};
async function loadBuf(path) {
  if (bufs[path]) return bufs[path];
  const r = await fetch(path);
  return (bufs[path] = await ctx.decodeAudioData(await r.arrayBuffer()));
}
async function playShot(path, gain = 1, rate = 1, when = 0) {
  try {
    const b = await loadBuf(path);
    const s = ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    const g = ctx.createGain(); g.gain.value = gain; s.connect(g).connect(fxBus); s.start(ctx.currentTime + when);
  } catch (e) {}
}

// ---------- driving ----------
$('start').onclick = async () => {
  await audio();
  if (buildBusy) return;
  if (dirty) { build(); return; }
  if ($('battery').value === 'dead') {
    for (let i = 0; i < 3; i++) playShot(`fx/solenoid_click_0${i}.mp3`, 0.5, 1, i * 0.55);
    $('status').textContent = 'Click… click. The battery is dead: nothing turns.'; return;
  }
  worker.postMessage({ type: 'flush' });
  playerNode.port.postMessage('flush');
  worker.postMessage({ type: 'key', on: true });
  running = true; keyState = 'cranking';
  $('start').disabled = true; $('stop').disabled = false; $('pedal').disabled = false; $('auto').disabled = false;
  setMode(mode);
};
function switchOff(quiet) {
  worker.postMessage({ type: 'key', on: false });
  worker.postMessage({ type: 'hold', rpm: 0, load: 0 });
  running = false; keyState = 'off'; autoT = 0; held = false; pd.classList.remove('down');
  $('start').disabled = buildBusy; $('stop').disabled = true; $('pedal').disabled = true; $('auto').disabled = true;
  $('rpmSet').disabled = true; $('loadSet').disabled = true;
  fxSilence();
  if (!quiet) $('status').textContent = 'Switched off.';
}
$('stop').onclick = () => switchOff();
function keyEvent(w) {
  if (w === 'crank') { playShot('fx/solenoid_clunk_00.mp3', 0.45); $('status').textContent = 'Cranking on the starter…'; }
  if (w === 'fuel') $('status').textContent = diesel(cur.values) ? 'Fuel on…' : 'Fuel and spark on…';
  if (w === 'catch') { keyState = 'running'; $('status').textContent = mode === 'free' ? 'It caught. Hold the pedal (or Space) to rev it.' : 'It caught. Set the rpm and load.'; }
  if (w === 'nocatch') { $('status').textContent = 'It won\'t catch. Try again, or check the battery.'; switchOff(true); $('status').textContent = 'It won\'t catch. Try again, or check the battery.'; }
  if (w === 'stall') { $('status').textContent = 'It stalled.'; switchOff(true); $('status').textContent = 'It stalled.'; }
}
$('battery').onchange = () => { if (worker && $('battery').value !== 'dead') worker.postMessage({ type: 'battery', value: $('battery').value }); };

const pd = $('pedal');
const down = v => { held = v; pd.classList.toggle('down', v); };
pd.addEventListener('pointerdown', e => { e.preventDefault(); pd.setPointerCapture(e.pointerId); down(true); });
pd.addEventListener('pointerup', () => down(false)); pd.addEventListener('pointercancel', () => down(false));
addEventListener('keydown', e => { if (e.code === 'Space' && running && mode === 'free' && !e.repeat && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); down(true); } });
addEventListener('keyup', e => { if (e.code === 'Space' && held) { e.preventDefault(); down(false); } });
$('pedalAmt').oninput = () => $('pedalOut').textContent = $('pedalAmt').value + '%';
$('auto').onclick = () => { if (running) { autoT = performance.now(); setMode('free'); } };
function setMode(m) {
  mode = m;
  $('mFree').setAttribute('aria-pressed', m === 'free'); $('mHold').setAttribute('aria-pressed', m === 'hold');
  $('rpmSet').disabled = !(running && m === 'hold'); $('loadSet').disabled = !(running && m === 'hold');
  if (m === 'hold') { $('rpmSet').value = Math.round(Math.max(rpm, cur.idleRpm * 1.2)); autoT = 0; sendHold(); }
  else if (worker) worker.postMessage({ type: 'hold', rpm: 0, load: 0 });
  $('rpmOut').textContent = $('rpmSet').value + ' rpm';
}
const sendHold = () => { if (running && mode === 'hold') worker.postMessage({ type: 'hold', rpm: +$('rpmSet').value, load: +$('loadSet').value / 100 }); };
$('mFree').onclick = () => setMode('free'); $('mHold').onclick = () => setMode('hold');
$('rpmSet').oninput = () => { $('rpmOut').textContent = $('rpmSet').value + ' rpm'; sendHold(); };
$('loadSet').oninput = () => { $('loadOut').textContent = $('loadSet').value + '%'; sendHold(); };

let last = performance.now(), crank = 0;
function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (running && mode === 'free') {
    let p = held ? +$('pedalAmt').value / 100 : 0;
    if (autoT) { const t = (now - autoT) / 1000; p = t < 2.5 ? 1 : t < 5 ? 0 : t < 6 ? 0.5 : t < 8 ? 0 : t < 8.5 ? 1 : t < 11 ? 0 : (autoT = 0, 0); }
    pedal = p;
    if (Math.abs(pedal - lastPedalSent) > 0.005) { worker.postMessage({ type: 'pedal', value: pedal }); lastPedalSent = pedal; }
  }
  rpmShown += (rpm - rpmShown) * Math.min(1, dt * 12);
  crank = (crank + rpmShown / 60 * 360 * dt) % 720;
  if (cur && running) fxUpdate(keyState === 'running' ? rpmShown : 0, mode === 'hold' ? +$('loadSet').value / 100 : thr, dt);
  draw(dt);
  requestAnimationFrame(tick);
}

// ---------- displays ----------
const tbuf = new Float32Array(8192), fbuf = new Float32Array(4096);
function fit(c) { const w = c.clientWidth, h = c.clientHeight, r = devicePixelRatio || 1; if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); } const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); return [g, w, h]; }
function drawTach() {
  const [g, w, h] = fit($('tach')); g.clearRect(0, 0, w, h);
  const red = cur.values.redline, cx = w / 2, cy = h * 0.58, R = Math.min(w / 2, h * 0.55) - 8;
  const stepK = red > 9000 ? 2000 : 1000, top = Math.ceil(red * 1.15 / stepK) * stepK;
  const ang = v => Math.PI * 0.75 + (v / top) * Math.PI * 1.5;
  g.lineWidth = 2; g.strokeStyle = '#3a3f43'; g.beginPath(); g.arc(cx, cy, R, ang(0), ang(top)); g.stroke();
  g.strokeStyle = '#d9503f'; g.lineWidth = 6; g.beginPath(); g.arc(cx, cy, R - 3, ang(red), ang(top)); g.stroke();
  g.fillStyle = '#b9b29c'; g.font = '12px Barlow,sans-serif'; g.textAlign = 'center';
  for (let v = 0; v <= top; v += stepK / 2) { const a = ang(v); g.strokeStyle = '#8a8574'; g.lineWidth = v % stepK ? 1 : 2; g.beginPath(); g.moveTo(cx + Math.cos(a) * (R - 12), cy + Math.sin(a) * (R - 12)); g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); g.stroke(); if (v % stepK === 0) g.fillText(v / 1000, cx + Math.cos(a) * (R - 26), cy + Math.sin(a) * (R - 26) + 4); }
  const a = ang(Math.min(rpmShown, top)); g.strokeStyle = '#f2a33a'; g.lineWidth = 3; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * (R - 6), cy + Math.sin(a) * (R - 6)); g.stroke();
  // Throttle arc
  g.strokeStyle = '#6f7a3a'; g.lineWidth = 5; g.beginPath(); g.arc(cx, cy, R * 0.3, Math.PI * 0.75, Math.PI * 0.75 + thr * Math.PI * 1.5); g.stroke();
  g.fillStyle = '#8a8574'; g.font = '12px Barlow,sans-serif'; g.fillText('x1000 rpm', cx, cy + R * 0.55 + 16); g.fillText('throttle ' + Math.round(thr * 100) + '%', cx, cy + R * 0.55 + 32);
}
function drawWheel() {
  const [g, w, h] = fit($('wheel')); g.clearRect(0, 0, w, h);
  const L = B.LAYOUTS[cur.values.layout], n = L.bank.length;
  const angles = L.angles || L.firing.map((_, j) => j * 720 / n);
  const glow = {};
  // How long ago (crank degrees) each cylinder fired
  L.firing.forEach((c, j) => { const since = ((crank - angles[j]) % 720 + 720) % 720; glow[c] = running && rpmShown > 30 ? Math.exp(-since / 60) : 0; });
  const pos = [];
  if (/^radial/.test(cur.values.layout)) {
    const R = Math.min(w, h) * 0.36;
    for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + i / n * Math.PI * 2; pos.push([w / 2 + Math.cos(a) * R, h / 2 + Math.sin(a) * R]); }
  } else {
    const banks = L.banks.length, rows = Array.from({ length: banks }, () => []);
    for (let i = 0; i < n; i++) rows[L.bank[i]].push(i);
    const per = Math.max(...rows.map(r => r.length));
    rows.forEach((r, b) => r.forEach((ci, k) => pos[ci] = [w * (k + 1) / (per + 1), h * (b + 1) / (banks + 1)]));
  }
  const rad = Math.min(30, Math.min(w, h) / (Math.max(4, n) * 0.9));
  for (let i = 0; i < n; i++) {
    const [x, y] = pos[i], k = glow[i + 1] || 0;
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2);
    g.fillStyle = `rgba(242,163,58,${0.08 + 0.92 * k})`; g.fill();
    g.strokeStyle = k > 0.3 ? '#ffd08a' : '#4a4f53'; g.lineWidth = 2; g.stroke();
    g.fillStyle = k > 0.5 ? '#1a1a1a' : '#b9b29c'; g.font = `600 ${Math.max(11, rad * 0.7)}px Barlow,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(i + 1, x, y + 1);
  }
  g.textBaseline = 'alphabetic'; g.fillStyle = '#8a8574'; g.font = '12px Barlow,sans-serif'; g.textAlign = 'left';
  g.fillText('Firing order ' + L.firing.join('-'), 8, h - 8);
}
let peakDb = -90, peakT = 0, rmsDb = -90;
function drawMeter() {
  const [g, w, h] = fit($('meter')); g.clearRect(0, 0, w, h);
  if (analyser) {
    analyser.getFloatTimeDomainData(tbuf);
    let s = 0, p = 0; for (let i = tbuf.length - 2048; i < tbuf.length; i++) { s += tbuf[i] * tbuf[i]; p = Math.max(p, Math.abs(tbuf[i])); }
    const r = 20 * Math.log10(Math.sqrt(s / 2048) + 1e-6), pk = 20 * Math.log10(p + 1e-6);
    rmsDb += (r - rmsDb) * 0.3;
    if (pk > peakDb || performance.now() - peakT > 1500) { peakDb = pk; peakT = performance.now(); }
  }
  const y = db => h - 24 - clamp((db + 60) / 60, 0, 1) * (h - 40);
  const bx = w * 0.3, bw = w * 0.4;
  g.fillStyle = '#1c1f22'; g.fillRect(bx, y(0), bw, y(-60) - y(0));
  const grd = g.createLinearGradient(0, y(-60), 0, y(0)); grd.addColorStop(0, '#6f7a3a'); grd.addColorStop(0.75, '#f2a33a'); grd.addColorStop(1, '#d9503f');
  g.fillStyle = grd; g.fillRect(bx, y(rmsDb), bw, y(-60) - y(rmsDb));
  g.fillStyle = '#ffd08a'; g.fillRect(bx, y(peakDb) - 1, bw, 3);
  g.fillStyle = '#8a8574'; g.font = '11px Barlow,sans-serif'; g.textAlign = 'right';
  for (const d of [0, -12, -24, -36, -48, -60]) g.fillText(d, bx - 6, y(d) + 4);
  g.textAlign = 'center'; g.fillStyle = '#f2a33a'; g.font = '700 20px "Barlow Condensed",sans-serif';
  g.fillText((rmsDb > -89 ? Math.round(rmsDb) : '-') + ' dB', w / 2, h - 4);
}
// Spectrogram: one new column a frame, scrolling left
const sgOff = document.createElement('canvas');
function heat(t) { // dark blue, purple, orange, pale yellow
  t = clamp(t, 0, 1);
  const s = [[5, 6, 12], [48, 18, 84], [150, 40, 90], [235, 110, 40], [252, 220, 140]];
  const x = t * (s.length - 1), i = Math.min(s.length - 2, Math.floor(x)), f = x - i;
  return s[i].map((c, k) => Math.round(c + (s[i + 1][k] - c) * f));
}
function drawSgram() {
  const c = $('sgram'), [g, w, h] = fit(c);
  if (!analyser) { g.fillStyle = '#050606'; g.fillRect(0, 0, w, h); return; }
  const r = devicePixelRatio || 1, W = c.width, H = c.height;
  if (sgOff.width !== W || sgOff.height !== H) { sgOff.width = W; sgOff.height = H; const o = sgOff.getContext('2d'); o.fillStyle = '#050606'; o.fillRect(0, 0, W, H); }
  const o = sgOff.getContext('2d'), col = Math.max(1, Math.round(2 * r));
  o.drawImage(sgOff, -col, 0);
  analyser.getFloatFrequencyData(fbuf);
  const sr = ctx.sampleRate, bin = sr / analyser.fftSize, lo = Math.log10(25), hi = Math.log10(12000);
  const img = o.createImageData(col, H);
  for (let yy = 0; yy < H; yy++) {
    const f = 10 ** (hi - yy / H * (hi - lo)), v = fbuf[Math.min(fbuf.length - 1, Math.round(f / bin))];
    const [cr, cg, cb] = heat((v + 100) / 75);
    for (let x = 0; x < col; x++) { const k = (yy * col + x) * 4; img.data[k] = cr; img.data[k + 1] = cg; img.data[k + 2] = cb; img.data[k + 3] = 255; }
  }
  o.putImageData(img, W - col, 0);
  g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(sgOff, 0, 0); g.setTransform(r, 0, 0, r, 0, 0);
  g.fillStyle = 'rgba(232,226,208,.8)'; g.font = '11px Barlow,sans-serif';
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const yy = (hi - Math.log10(f)) / (hi - lo) * h; g.fillText(f >= 1000 ? f / 1000 + 'k' : f, 4, yy + 4); }
  // The firing frequency, drawn as a thin line
  if (running && rpmShown > 50) { const ff = rpmShown / 120 * cylOf(cur.values); const yy = (hi - Math.log10(ff)) / (hi - lo) * h; g.strokeStyle = 'rgba(127,211,107,.7)'; g.setLineDash([4, 6]); g.beginPath(); g.moveTo(40, yy); g.lineTo(w, yy); g.stroke(); g.setLineDash([]); g.fillStyle = '#7fd36b'; g.fillText('firing ' + Math.round(ff) + ' Hz', w - 90, yy - 4); }
}
function drawScope() {
  const [g, w, h] = fit($('scope')); g.clearRect(0, 0, w, h);
  if (!analyser) return;
  analyser.getFloatTimeDomainData(tbuf);
  const sr = ctx.sampleRate, n = cylOf(cur.values), r = Math.max(rpmShown, 100), cyc = Math.min(tbuf.length - 1, Math.round(sr * 120 / r) * 2);
  let start = 0, peak = 0; for (let i = 0; i < tbuf.length - cyc; i++) if (tbuf[i] > peak) { peak = tbuf[i]; start = i; }
  g.strokeStyle = '#22272b'; g.lineWidth = 1; for (let k = 0; k <= n * 2; k++) { const x = k / (n * 2) * w; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  let m = 1e-4; for (let i = 0; i < cyc; i++) m = Math.max(m, Math.abs(tbuf[start + i] || 0));
  g.strokeStyle = '#7fd36b'; g.lineWidth = 1.5; g.beginPath();
  for (let x = 0; x < w; x++) { const v = tbuf[start + Math.floor(x / w * cyc)] || 0; const y = h / 2 - v / m * h * 0.45; x ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
}
function drawEqSpec() {
  const c = $('eqSpec'); const [g, w, h] = fit(c); g.clearRect(0, 0, w, h);
  const lo = Math.log10(20), hi = Math.log10(20000), X = f => (Math.log10(f) - lo) / (hi - lo) * w;
  if (analyser) {
    const bin = ctx.sampleRate / analyser.fftSize;
    g.fillStyle = 'rgba(242,163,58,.22)'; g.beginPath(); g.moveTo(0, h);
    for (let x = 0; x <= w; x += 2) { const f = 10 ** (lo + x / w * (hi - lo)); const v = fbuf[Math.min(fbuf.length - 1, Math.round(f / bin))]; g.lineTo(x, h - clamp((v + 110) / 100, 0, 1) * h); }
    g.lineTo(w, h); g.fill();
  }
  if (eqF.length) {
    const N = 200, fr = new Float32Array(N), mag = new Float32Array(N), ph = new Float32Array(N), tot = new Float32Array(N);
    for (let i = 0; i < N; i++) fr[i] = 10 ** (lo + i / (N - 1) * (hi - lo));
    for (const f of eqF) { f.getFrequencyResponse(fr, mag, ph); for (let i = 0; i < N; i++) tot[i] += 20 * Math.log10(mag[i]); }
    g.strokeStyle = '#7fd36b'; g.lineWidth = 2; g.beginPath();
    for (let i = 0; i < N; i++) { const x = i / (N - 1) * w, y = h / 2 - tot[i] / 24 * h * 0.9; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
    g.strokeStyle = 'rgba(232,226,208,.2)'; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  }
}
function draw(dt) {
  if (!cur) return;
  $('rpm').textContent = Math.round(rpmShown);
  drawTach(); drawWheel(); drawMeter(); drawSgram(); drawScope(); drawEqSpec();
}

// ---------- graphic equaliser ----------
const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  cab: [3, 4, 3, 1, 0, -2, -4, -6, -8, -10],
  yard: [-2, 0, 1, 1, 0, -1, -3, -6, -9, -12],
  deep: [5, 6, 4, 1, -1, -2, -3, -4, -5, -6],
  raw: [-2, -1, 0, 1, 2, 3, 4, 4, 3, 1],
  radio: [-12, -12, -8, -2, 3, 4, 2, -6, -12, -12]
};
let eqVal = EQ_PRESETS.flat.slice();
function renderEq() {
  $('eq').innerHTML = EQ_HZ.map((f, i) => `<div><b id="eqo${i}">0</b><input type="range" id="eq${i}" min="-12" max="12" step="0.5" value="0" aria-label="${f >= 1000 ? f / 1000 + ' kHz' : f + ' Hz'}"><i>${f >= 1000 ? f / 1000 + 'k' : f}</i></div>`).join('');
  EQ_HZ.forEach((f, i) => $('eq' + i).oninput = () => { eqVal[i] = +$('eq' + i).value; syncEq(); applyEq(); saveEq(); $('eqPreset').value = ''; });
  $('eqPreset').onchange = () => { if (EQ_PRESETS[$('eqPreset').value]) { eqVal = EQ_PRESETS[$('eqPreset').value].slice(); syncEq(); applyEq(); saveEq(); } };
}
function syncEq() { eqVal.forEach((v, i) => { $('eq' + i).value = v; $('eqo' + i).textContent = (v > 0 ? '+' : '') + v; }); }
function applyEq() { if (!eqF.length) return; eqF.forEach((b, i) => b.gain.setTargetAtTime(eqVal[i], ctx.currentTime, 0.03)); }
function saveEq() { if (cur) store.set('ess-eq-' + cur.src + ':' + cur.id, eqVal); }
function eqForEngine() { eqVal = store.get('ess-eq-' + cur.src + ':' + cur.id, EQ_PRESETS.flat).slice(); syncEq(); applyEq(); $('eqPreset').value = eqVal.every(v => !v) ? 'flat' : ''; }

// ---------- effects over the engine ----------
const fxBufs = {}, fxLoops = {};
let fxVal = {}, gearIdx = 0, braking = false, speedMph = 0, misT = 0;
const TONE = [
  { id: 'note', label: 'Exhaust note (the firing beat)', min: 0, max: 12, def: 0, unit: ' dB' },
  { id: 'misfire', label: 'Misfires', min: 0, max: 30, def: 0, unit: ' a minute' }];
const MECH = [
  { id: 'mech_knock', label: 'Diesel knock and clatter (recorded)' },
  { id: 'mech_tap', label: 'Tappets' },
  { id: 'idle_rattle', label: 'Tin and glass buzz at idle' }];
const CHASSIS = [
  { id: 'gear_whine', label: 'Gearbox whine' }, { id: 'axle_whine', label: 'Differential whine' },
  { id: 'brake_squeal', label: 'Brake squeak (hold to brake)' }, { id: 'bang', label: 'Suspension thumps over bumps' },
  { id: 'creak', label: 'Spring squeaks and body creaks' }, { id: 'groan', label: 'Frame groans under load' }, { id: 'rattle', label: 'Body rattles' }];
const ALLFX = [...TONE, ...MECH, ...CHASSIS];
function fxUi() {
  const slider = f => `<div><label for="fx_${f.id}">${esc(f.label)} <output id="fxo_${f.id}"></output></label><input type="range" id="fx_${f.id}" min="${f.min ?? 0}" max="${f.max ?? 100}" value="${f.def ?? 0}" data-fx="${f.id}"></div>`;
  $('fxTone').innerHTML = TONE.map(slider).join(''); $('fxMech').innerHTML = MECH.map(slider).join(''); $('fxChassis').innerHTML = CHASSIS.map(slider).join('');
  document.querySelectorAll('input[data-fx]').forEach(el => el.oninput = () => { fxVal[el.dataset.fx] = +el.value; fxShow(); fxSave(); applyTone(); });
  $('gear').onchange = () => { gearIdx = +$('gear').value; fxSave(); };
  const br = $('brake');
  br.addEventListener('pointerdown', e => { e.preventDefault(); braking = true; br.classList.add('down'); });
  const up = () => { braking = false; br.classList.remove('down'); };
  br.addEventListener('pointerup', up); br.addEventListener('pointercancel', up); br.addEventListener('pointerleave', up);
  $('bump').onclick = async () => { await audio(); bumpHit(1); };
  $('fxReset').onclick = () => { for (const f of ALLFX) fxVal[f.id] = f.def ?? 0; fxSync(); fxSave(); applyTone(); };
}
function drive() {
  const v = cur.values;
  return { gears: B.parseGears(String(v.gears)) || [4, 2.5, 1.6, 1.2, 1], axle: v.finalDrive || 4, wheelRadius: (v.tireRadius || 350) / 1000 };
}
function fxForEngine() {
  const d = drive();
  $('gear').innerHTML = ['<option value="0">Neutral (standing)</option>', ...d.gears.map((g, i) => `<option value="${i + 1}">Gear ${i + 1}</option>`)].join('');
  const saved = store.get('ess-fx-' + cur.src + ':' + cur.id, store.get('esb-fx-' + cur.id, {}));
  fxVal = {}; for (const f of ALLFX) fxVal[f.id] = saved.fx?.[f.id] ?? (f.def ?? 0);
  gearIdx = Math.min(d.gears.length, saved.gear ?? 0); $('gear').value = gearIdx;
  fxSync(); applyTone();
}
function fxSync() { for (const f of ALLFX) { const el = $('fx_' + f.id); if (el) el.value = fxVal[f.id]; } fxShow(); }
function fxShow() { for (const f of ALLFX) { const o = $('fxo_' + f.id); if (o) o.textContent = f.unit ? fxVal[f.id] + f.unit : (fxVal[f.id] ? fxVal[f.id] + '%' : 'off'); } }
function fxSave() { store.set('ess-fx-' + cur.src + ':' + cur.id, { gear: gearIdx, fx: fxVal }); }
function applyTone() { if (noteEq) noteEq.gain.setTargetAtTime(fxVal.note || 0, ctx.currentTime, 0.05); }
async function fxLoad(file) { return loadBuf('fx/' + file); }
async function fxLoop(name) {
  if (fxLoops[name]) return fxLoops[name];
  const m = FX.loops[name]; fxLoops[name] = { pending: true };
  const buf = await fxLoad(m.file);
  const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true;
  const extra = buf.duration - m.seconds; const a = extra > 0.005 ? Math.min(extra, 1105 / 44100) : 0;
  s.loopStart = a; s.loopEnd = a + m.seconds;
  const g = ctx.createGain(); g.gain.value = 0; s.connect(g).connect(fxBus); s.start(0, a + Math.random() * m.seconds * 0.9);
  return (fxLoops[name] = { s, g });
}
function fxSilence() { if (!master) return; for (const l of Object.values(fxLoops)) if (l.g) l.g.gain.setTargetAtTime(0, ctx.currentTime, 0.08); }
async function fxShot(kind, strength) {
  if (kind === 'bang') return bumpHit(strength);
  const list = FX.shots[kind]; if (!list || !list.length) return;
  const buf = await fxLoad(list[Math.floor(Math.random() * list.length)]);
  const s = ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = 0.85 + Math.random() * 0.3;
  const g = ctx.createGain(); g.gain.value = strength * (0.6 + Math.random() * 0.4);
  s.connect(g).connect(fxBus); s.start();
}
// A wheel hitting a bump: a deep falling thump, a dull low clank, loose metal after
async function bumpHit(strength) {
  const t = ctx.currentTime, k = strength * (0.7 + Math.random() * 0.3);
  const o = ctx.createOscillator(); o.type = 'sine'; const f0 = 70 + Math.random() * 15;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * 0.55, t + 0.18);
  const og = ctx.createGain(); og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(1.1 * k, t + 0.008); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
  o.connect(og).connect(fxBus); o.start(t); o.stop(t + 0.35);
  const n = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.25), ctx.sampleRate), d = n.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.04));
  const ns = ctx.createBufferSource(); ns.buffer = n; const nf = ctx.createBiquadFilter(); nf.type = 'lowpass'; nf.frequency.value = 220;
  const ng = ctx.createGain(); ng.gain.value = 0.9 * k; ns.connect(nf).connect(ng).connect(fxBus); ns.start(t);
  if (FX.shots.bang?.length) {
    const buf = await fxLoad(FX.shots.bang[Math.floor(Math.random() * FX.shots.bang.length)]);
    const s = ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = 0.55 + Math.random() * 0.15;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; const g = ctx.createGain(); g.gain.value = 0.55 * k;
    s.connect(lp).connect(g).connect(fxBus); s.start(t + 0.01);
  }
  if (FX.shots.rattle?.length && Math.random() < 0.7) {
    const rb = await fxLoad(FX.shots.rattle[Math.floor(Math.random() * FX.shots.rattle.length)]);
    const r = ctx.createBufferSource(); r.buffer = rb; r.playbackRate.value = 0.7;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1500; const g = ctx.createGain(); g.gain.value = 0.25 * k;
    r.connect(lp).connect(g).connect(fxBus); r.start(t + 0.06 + Math.random() * 0.05);
  }
}
function fxUpdate(r, load, dt) {
  if (!FX || !master) return;
  const idle = cur.idleRpm, top = cur.values.redline, t = ctx.currentTime, n = cylOf(cur.values);
  const rn = r > 0 ? clamp((r - idle) / (top - idle), 0, 1) : 0;
  const d = drive(), g = gearIdx > 0 ? d.gears[gearIdx - 1] : 0;
  const target = (g && r > 0) ? r / (g * d.axle) * 2 * Math.PI * d.wheelRadius * 60 / 1609.34 : 0;
  speedMph += (target - speedMph) * Math.min(1, dt * (target < speedMph && braking ? 3 : 1.5));
  if (!g) speedMph *= braking ? 0.9 : 0.995;
  $('speed').textContent = Math.round(speedMph) + ' mph';
  const nearIdle = r > 0 ? Math.max(0, 1 - (r - idle) / 200) : 0, moving = Math.min(1, speedMph / 10);
  if (r > 0) noteEq.frequency.setTargetAtTime(Math.max(25, r / 120 * n), t, 0.03);
  const loops = {
    mech_knock: [r > 0 ? 1 - 0.4 * rn : 0, clamp(r / idle * 0.9, 0.5, 2)], mech_tap: [r > 0 ? 0.8 : 0, clamp(r / idle, 0.5, 2.5)],
    idle_rattle: [nearIdle, 1], gear_whine: [g && r > 0 ? (0.25 + 0.75 * load) * (0.35 + 0.65 * rn) : 0, 0.6 + 0.9 * rn],
    axle_whine: [moving * (0.6 + 0.4 * (1 - load)), 0.5 + speedMph / 45], brake_squeal: [braking && speedMph > 2 ? Math.min(1, speedMph / 15) : 0, 0.85 + speedMph / 120] };
  for (const [name, [w, rate]] of Object.entries(loops)) {
    const v = (fxVal[name] || 0) / 100;
    if (v <= 0 && !fxLoops[name]) continue;
    if (!fxLoops[name]) { fxLoop(name); continue; }
    const l = fxLoops[name]; if (l.pending) continue;
    l.g.gain.setTargetAtTime(v * w * 1.2, t, 0.06); l.s.playbackRate.setTargetAtTime(rate, t, 0.06);
  }
  if (r > 0 && fxVal.misfire > 0) {
    misT -= dt;
    if (misT <= 0) {
      const gap = 120 / r / n;
      misG.gain.cancelScheduledValues(t); misG.gain.setValueAtTime(1, t);
      misG.gain.linearRampToValueAtTime(0.2, t + 0.004); misG.gain.setValueAtTime(0.2, t + gap * 1.1); misG.gain.linearRampToValueAtTime(1, t + gap * 1.6);
      misT = (60 / fxVal.misfire) * (0.4 + Math.random() * 1.2);
    }
  }
  const rates = { bang: moving * (0.3 + speedMph / 30) / 6, creak: (moving * 0.8 + load * 0.3) / 4, groan: load * moving / 7, rattle: (moving + nearIdle * 0.3 + rn * 0.5) / 4 };
  for (const [k, per] of Object.entries(rates)) { const v = (fxVal[k] || 0) / 100; if (v > 0 && r > 0 && Math.random() < per * v * 2 * dt) fxShot(k, 0.4 + 0.6 * v); }
}

// ---------- recorded clips (Dead Iron renders) ----------
let preview = null;
function clipsForEngine() {
  const e = CLIPS && cur.src === 'dead' ? CLIPS.engines.find(x => x.id === cur.id) : null;
  if (!e) { $('clipsNote').textContent = 'Pre-rendered clips (at in-game levels) exist for the Dead Iron vehicles only. Pick one under Start from to hear them.'; $('cliplist').innerHTML = ''; return; }
  $('clipsNote').textContent = `${e.label}: rendered offline at the highest quality, at their in-game levels (louder with revs). Loops repeat until pressed again.`;
  const groups = [['Starting and stopping', c => /^(crank|startup|shutdown|idle|dead_battery)/.test(c.name)], ['Full load loops', c => c.layer === 'full'], ['Part load loops', c => c.layer === 'part'], ['Coasting loops', c => c.layer === 'coast']];
  const nice = { crank: 'Crank, good battery', crank_weak: 'Crank, weak battery', crank_flat: 'Crank, nearly flat battery', startup: 'Start, good battery', startup_weak: 'Start, weak battery', startup_flat: 'Start, nearly flat battery', dead_battery: 'Dead battery: clicks only', shutdown: 'Switch off', idle: 'Idle' };
  $('cliplist').innerHTML = groups.filter(([, f]) => e.clips.some(f)).map(([t, f]) => `<h4>${t}</h4><div class="clips">` + e.clips.filter(f).map(c =>
    `<div class="clip"><button data-c="${esc(c.name)}" aria-label="Play ${esc(nice[c.name] || c.name)}">▶</button><span>${esc(nice[c.name] || Math.round(c.rpm) + ' rpm')}<small>${c.kind === 'loop' ? 'loop' : c.seconds + ' s'}</small></span></div>`).join('') + '</div>').join('');
  $('cliplist').onclick = async ev => {
    const b = ev.target.closest('button[data-c]'); if (!b) return;
    await audio();
    const was = b.classList.contains('on'); stopPreview(); if (was) return;
    const c = e.clips.find(x => x.name === b.dataset.c);
    const buf = await loadBuf(e.dir + c.file);
    const s = ctx.createBufferSource(); s.buffer = buf;
    if (c.loop) { const n = c.loop.length * buf.sampleRate / 44100, extra = buf.length - n, dl = extra > 200 ? Math.min(extra, 1105 * buf.sampleRate / 44100) : 0; s.loop = true; s.loopStart = dl / buf.sampleRate; s.loopEnd = (dl + n) / buf.sampleRate; }
    s.connect(master); s.start(0, s.loop ? s.loopStart : 0);
    b.classList.add('on'); b.textContent = '■'; preview = { s, b };
    s.onended = () => { if (preview && preview.s === s) stopPreview(); };
  };
}
function stopPreview() { if (!preview) return; try { preview.s.stop(); } catch (e) {} preview.b.classList.remove('on'); preview.b.textContent = '▶'; preview = null; }
function knockUi() {
  const names = [['a', 'As before: the sharp tick'], ['v2', 'Deeper and further back (now on every diesel)'], ['v3', 'Deeper, rattlier'], ['v4', 'Heavy banging']];
  $('knocktest').innerHTML = names.map(([f, l]) => `<div class="clip"><button data-k="${f}" aria-label="Play ${esc(l)}">▶</button><span>${esc(l)}<small>Ranger idle, 8 s</small></span></div>`).join('');
  $('knocktest').onclick = async ev => {
    const b = ev.target.closest('button[data-k]'); if (!b) return;
    await audio(); const was = b.classList.contains('on'); stopPreview(); if (was) return;
    const s = ctx.createBufferSource(); s.buffer = await loadBuf('knocktest/' + b.dataset.k + '.mp3'); s.connect(master); s.start();
    b.classList.add('on'); b.textContent = '■'; preview = { s, b }; s.onended = () => { if (preview && preview.s === s) stopPreview(); };
  };
}

// ---------- tabs and the engine file ----------
document.querySelector('.tabs').addEventListener('click', e => {
  const t = e.target.closest('[role=tab]'); if (!t) return;
  for (const b of document.querySelectorAll('[role=tab]')) { const on = b === t; b.setAttribute('aria-selected', on); $(b.getAttribute('aria-controls')).hidden = !on; }
});
$('mrCopy').onclick = async () => { try { await navigator.clipboard.writeText($('mr').value); $('mrCopy').textContent = 'Copied'; setTimeout(() => $('mrCopy').textContent = 'Copy', 1500); } catch (e) { $('mr').select(); } };
$('mrDl').onclick = async () => {
  const filename = (cur.values.name || 'engine').replace(/[^a-z0-9]+/gi, '_').toLowerCase() + '.mr';
  const dl = window.claude && window.claude.use ? await window.claude.use('downloads').catch(() => null) : null;
  if (dl) { try { await dl.save({ filename, data: $('mr').value }); } catch (e) {} return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([$('mr').value], { type: 'text/plain' })); a.download = filename; a.click();
};

// ---------- start ----------
async function boot() {
  renderBasics(); renderAdvanced(); renderEq(); fxUi(); knockUi();
  const [p, fx, clips] = await Promise.all([
    fetch('presets.json').then(r => r.json()), fetch('fx/fx.json').then(r => r.json()),
    fetch('data/engines.json').then(r => r.ok ? r.json() : null).catch(() => null)]);
  PRESETS = p; FX = fx; CLIPS = clips;
  if (clips && clips.about) $('foot').textContent = 'Engine Simulator (community edition) by AngeTheGreat and contributors, MIT licence. Effects from Dead Iron UE.';
  renderPresets();
  let key = store.get('ess-engine', 'dead:scout');
  const h = location.hash.slice(1); if (h && [...PRESETS.deadIron, ...PRESETS.common].some(e => e.id === h)) key = (PRESETS.deadIron.some(e => e.id === h) ? 'dead:' : 'common:') + h;
  if (![...$('preset').options].some(o => o.value === key)) key = 'dead:scout';
  $('preset').value = key;
  startWorker();
  pickPreset(key);
}
boot().catch(e => { $('status').textContent = 'Could not start: ' + e.message; });
requestAnimationFrame(tick);
}
