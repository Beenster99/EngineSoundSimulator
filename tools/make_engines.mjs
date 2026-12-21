// Writes one Engine Simulator script per engine in engines/characters.json.
//
//   node tools/make_engines.mjs [--only id,id] [--idle-openings engines/idle_openings.json]
//
// The game's facts (game/dead-iron-engines.json) set the cylinder count,
// fuel, idle and governed speed, and the vehicle; engines/characters.json
// sets the build (bore, stroke, compression...). The script itself comes
// from Engine Simulator's own engine builder (engine-sim/tools/engine-builder),
// so it is the same kind of engine the simulator's builder page makes.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const builder = require(join(root, 'engine-sim/tools/engine-builder/generator.js'));

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const only = opt('--only') ? new Set(opt('--only').split(',')) : null;
const idlePath = opt('--idle-openings') || join(root, 'engines/idle_openings.json');
const idleOpenings = existsSync(idlePath) ? JSON.parse(readFileSync(idlePath, 'utf8')) : {};

const game = JSON.parse(readFileSync(join(root, 'game/dead-iron-engines.json'), 'utf8'));
const chars = JSON.parse(readFileSync(join(root, 'engines/characters.json'), 'utf8'));

const LAYOUT_CYLINDERS = id => builder.LAYOUTS[id].bank.length;
const r1 = x => Math.round(x * 10) / 10;

export function engineFacts(c) {
    const v = game.vehicles[c.vehicle];
    if (!v) throw new Error(`${c.id}: no vehicle '${c.vehicle}' in game data`);
    const e = { ...(c.alternative ? v.alternatives[c.alternative] : v.engine), ...(c.override || {}) };
    return { v, e };
}

function values(c) {
    const { v, e } = engineFacts(c);
    const diesel = e.fuel === 'diesel';
    if (LAYOUT_CYLINDERS(c.layout) !== e.cylinders) {
        throw new Error(`${c.id}: layout ${c.layout} has ${LAYOUT_CYLINDERS(c.layout)} cylinders, the game says ${e.cylinders}`);
    }
    const litres = Math.PI / 4 * (c.bore / 10) ** 2 * (c.stroke / 10) * e.cylinders / 1000;
    const maxRpm = e.maxRpm;
    // Air the engine swallows at full speed, in cubic feet per minute, with
    // room to spare so the intake never chokes it
    const airCfm = litres * maxRpm / 2 / 28.317;
    const base = { ...builder.PRESETS.diesel_i4.values, ...(chars.defaults[diesel ? 'diesel' : 'petrol']) };
    const out = {
        ...base,
        name: `Dead Iron ${c.label}`,
        fuel: diesel ? 'diesel' : 'gasoline',
        layout: c.layout,
        bore: c.bore, stroke: c.stroke, rodLength: r1(c.stroke * 1.75),
        redline: maxRpm,
        // A diesel's governor tapers the fuel over the last 6 % below this;
        // a petrol's limiter cuts here
        revLimit: Math.round(maxRpm * (diesel ? 1.04 : 1.06) / 10) * 10,
        limiterTime: diesel ? 0.15 : 0.1,
        // Heavy flywheels on big slow engines
        flywheel: r1(Math.min(100, (diesel ? 8 : 5) + litres * (diesel ? 4 : 2.5))),
        intakeLift: r1(c.bore * 0.11), exhaustLift: r1(c.bore * 0.105),
        throttleFlow: Math.round(Math.max(100, airCfm * (diesel ? 2.2 : 1.6)) / 10) * 10,
        runnerLength: 400, plenumVolume: r1(Math.max(0.8, litres * 0.6)),
        primaryLength: Math.round(500 + litres * 25),
        collectorDiameter: Math.round(Math.min(150, 28 * Math.sqrt(litres))),
        // V8s get an exhaust per bank (their burble), as the stock V8s do
        exhaustRouting: e.cylinders >= 8 ? 'per_bank' : 'single',
        timingMaxRpm: Math.round(maxRpm * 0.7 / 100) * 100,
        // The game's cranking speed (Sim: about 165 rpm healthy)
        starterSpeed: Math.max(100, Math.round(e.starter.freeRpm * 0.65 / 10) * 10),
        idleOpening: idleOpenings[c.id] ?? (diesel ? 0.3 : 0.6),
        dieselIdleSpeed: e.idleRpm,
        mass: v.mass, tireRadius: Math.round(v.wheelRadius * 1000),
        finalDrive: Math.min(10, v.axle), gears: v.gears.join(', '),
        clutchTorque: Math.round(e.peakTorque.nm * 3),
        dragCoefficient: 0.8, frontalArea: v.mass > 5000 ? 6 : 3.5,
        rollingResistance: Math.round(v.mass * 9.81 * 0.015),
        ...Object.fromEntries(Object.entries(c).filter(([k]) =>
            !['id', 'vehicle', 'alternative', 'label', 'style', 'override', 'layout', 'bore', 'stroke', 'knock'].includes(k)))
    };
    return { values: out, litres, e, v };
}

// The builder gives every cylinder an almost equal 12-30 mm primary, an open
// outlet and identical bank pipes, which loses the note the stock engines
// have. Rework it the way the stock ZIL-130 is built: primaries stepping up in
// whole header spacings along each bank, a muffler volume and a restricted
// outlet, and the second bank's pipe a little shorter than the first.
function pipework(text, c, e) {
    const banks = (text.match(/cylinder_bank b\d+\(/g) || []).length || 1;
    const perBank = e.cylinders / banks;
    const spacing = Math.round(c.bore * 1.6);
    let n = 0;
    // (A single keeps its own long header: there is no bank to step along.)
    if (e.cylinders > 1) text = text.replace(/primary_length: [\d.]+ \* units\.mm/g, () => {
        const pos = n++ % perBank;
        return `primary_length: ${spacing * (perBank - pos)} * units.mm`;
    });
    const litres = Math.PI / 4 * (c.bore / 10) ** 2 * (c.stroke / 10) * e.cylinders / 1000;
    text = text.replace(/outlet_flow_rate: k_carb\(1000\.0\)/, `outlet_flow_rate: k_carb(${Math.round(250 + litres * 25)}.0)`);
    text = text.replace(/(primary_flow_rate: k_carb\([\d.]+\)),\n(\s+)collector_cross_section_area: (.*),\n\s+velocity_decay: 1\.0/,
        (m, pf, ind, cs) => `${pf},\n${ind}collector_cross_section_area: ${cs},\n${ind}velocity_decay: 0.8,\n${ind}volume: ${Math.round(8 + litres * 3)}.0 * units.L`);
    text = text.replace(/(exhaust_system exhaust1\(\n\s+es_params,\n\s+length: )([\d.]+)/, (m, a, l) => a + (Number(l) * 0.96).toFixed(1));
    // Our knock tuning travels with the script, so Engine Simulator's own app
    // (LOAD ENGINE) and engine-sim-export without --knock-* use it too
    if (c.knock) {
        const keys = ['hz', 'q', 'level', 'tick', 'body', 'rattle', 'echo', 'jitter', 'tone', 'depth'];
        const line = '// knock-tuning: ' + keys.filter(k => k in c.knock).map(k => `${k}=${c.knock[k]}`).join(' ');
        text = text.replace(/^(\/\/ Made with[^\n]*\n)/, `$1${line}\n`);
    }
    return text;
}

const outDir = join(root, 'engines/mr');
mkdirSync(outDir, { recursive: true });
const summary = [];
for (const c of chars.engines) {
    if (only && !only.has(c.id)) continue;
    const { values: val, litres, e } = values(c);
    const problems = builder.validate(val);
    if (problems.length) throw new Error(`${c.id}: ${JSON.stringify(problems)}`);
    writeFileSync(join(outDir, `${c.id}.mr`), pipework(builder.generate(val), c, e));
    summary.push({ id: c.id, label: c.label, style: c.style, fuel: e.fuel, cylinders: e.cylinders,
        litres: Math.round(litres * 100) / 100, idleRpm: e.idleRpm, maxRpm: e.maxRpm,
        starterRpm: val.starterSpeed, fireTime: e.starter.fireTime, gameTorquePeakNm: e.peakTorque.nm });
    console.log(`${c.id}: ${e.cylinders} cyl ${e.fuel} ${litres.toFixed(2)} L, idle ${e.idleRpm}, max ${e.maxRpm}`);
}
const sumPath = join(root, 'engines/summary.json');
const old = existsSync(sumPath) && !only ? {} : (existsSync(sumPath) ? JSON.parse(readFileSync(sumPath, 'utf8')) : {});
for (const s of summary) old[s.id] = s;
writeFileSync(sumPath, JSON.stringify(old, null, 1) + '\n');
