// Writes web/presets.json for the sound bench: the Dead Iron engines
// (web/dead-iron-engines.json, from tools/make_engines.mjs --values-out) and
// common engines (Engine Simulator's builder presets plus a few of ours), and
// copies the builder itself to web/builder/.
//
//   node tools/web_presets.mjs
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const genPath = join(root, 'engine-sim/tools/engine-builder/generator.js');
const builder = require(genPath);
const pipework = require(join(root, 'web/pipework.js'));
mkdirSync(join(root, 'web/builder'), { recursive: true });
copyFileSync(genPath, join(root, 'web/builder/generator.js'));

// The Thane left the game on 14 Dec 2026
const gone = new Set(['thane']);
const dead = JSON.parse(readFileSync(join(root, 'web/dead-iron-engines.json'), 'utf8'))
    .filter(e => !gone.has(e.id))
    .map(e => ({ id: e.id, label: e.label, note: e.style, values: e.values, knock: e.knock,
        idleRpm: e.idleRpm, stepped: true }));

const P = builder.PRESETS;
const litres = v => Math.PI / 4 * (v.bore / 10) ** 2 * (v.stroke / 10) * builder.LAYOUTS[v.layout].bank.length / 1000;
const ours = {
    v8_60: { label: 'V8, 6.0 liters, cross-plane (muscle car)', from: 'v8_57', idleRpm: 700, v: {
        name: 'Bench 6.0 V8', layout: 'v8_cross_classic', bore: 101.6, stroke: 92, rodLength: 156, redline: 6000, revLimit: 6300,
        throttleFlow: 1000, flywheel: 13, intakeDuration: 224, exhaustDuration: 230, lobeSeparation: 110 } },
    v8_74: { label: 'V8, 7.4 liters, big-block (old truck and muscle car)', from: 'v8_57', idleRpm: 650, v: {
        name: 'Bench 7.4 V8', layout: 'v8_cross_classic', bore: 107.95, stroke: 101.6, rodLength: 171, compression: 8.5,
        redline: 5000, revLimit: 5300, throttleFlow: 900, flywheel: 18, intakeDuration: 208, exhaustDuration: 214,
        lobeSeparation: 114, valves: '2', exhaustRouting: 'per_bank' } },
    i6_42: { label: 'Inline 6, 4.2 liters, petrol, long stroke (old truck)', from: 'i6_30', idleRpm: 550, v: {
        name: 'Bench 4.2 I6 truck', bore: 92, stroke: 106, rodLength: 185, compression: 7.5, redline: 4000, revLimit: 4200,
        valves: '2', intakeDuration: 200, exhaustDuration: 206, lobeSeparation: 114, flywheel: 16, throttleFlow: 450,
        timingIdle: 6, timingMax: 28, timingMaxRpm: 3000, exhaustRouting: 'single' } },
    diesel_v8_62: { label: 'Diesel V8, 6.2 liters (1980s pickup)', from: 'diesel_i4', idleRpm: 650, knock: true, v: {
        name: 'Bench 6.2 diesel V8', layout: 'v8_cross_classic', bore: 101, stroke: 97, rodLength: 165, compression: 21.3,
        redline: 3600, revLimit: 3750, dieselIdleSpeed: 650, injection: 'mechanical', dieselNoise: 1.3, flywheel: 25,
        throttleFlow: 700, exhaustRouting: 'per_bank', valves: '2', mass: 2600 } },
    diesel_i6_12: { label: 'Diesel inline 6, 12 liters (lorry)', from: 'diesel_i4', idleRpm: 600, knock: true, v: {
        name: 'Bench 12 L diesel I6', layout: 'inline6', bore: 130, stroke: 150, rodLength: 262, compression: 17,
        redline: 2100, revLimit: 2200, dieselIdleSpeed: 600, injection: 'mechanical', dieselNoise: 1.3, flywheel: 60,
        throttleFlow: 900, exhaustRouting: 'single', valves: '4', mass: 18000, tireRadius: 520, finalDrive: 4.1,
        gears: '9.5, 6.8, 4.9, 3.5, 2.4, 1.6, 1.0', clutchTorque: 6000 } },
    diesel_v12_27: { label: 'Diesel V12, 27 liters (tank)', from: 'diesel_i4', idleRpm: 600, knock: true, v: {
        name: 'Bench 27 L diesel V12', layout: 'v12', bore: 150, stroke: 127, rodLength: 230, compression: 15,
        redline: 2100, revLimit: 2200, dieselIdleSpeed: 600, injection: 'mechanical', dieselNoise: 1.4, flywheel: 100,
        throttleFlow: 2400, exhaustRouting: 'per_bank', valves: '4', mass: 50000, tireRadius: 400, finalDrive: 6,
        gears: '8, 5, 3, 2, 1.4, 1.0', clutchTorque: 9000 } }
};
const common = Object.entries(P).map(([id, p]) => ({ id, label: p.label, values: p.values,
    idleRpm: p.values.fuel === 'diesel' ? p.values.dieselIdleSpeed : 750, stepped: false,
    knock: null }));
for (const [id, o] of Object.entries(ours)) {
    const values = { ...P[o.from].values, ...o.v };
    const problems = builder.validate(values);
    if (problems.length) throw new Error(`${id}: ${JSON.stringify(problems)}`);
    common.push({ id, label: o.label, values, idleRpm: o.idleRpm, stepped: true,
        knock: o.knock ? pipework.defaultKnock(values.bore) : null });
}
for (const c of common) c.litres = Math.round(litres(c.values) * 100) / 100;
common.sort((a, b) => a.label.localeCompare(b.label));
writeFileSync(join(root, 'web/presets.json'), JSON.stringify({ deadIron: dead, common }, null, 1) + '\n');
console.log(`${dead.length} Dead Iron engines, ${common.length} common engines`);
