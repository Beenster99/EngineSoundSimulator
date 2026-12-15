// Our exhaust and knock rework on top of Engine Simulator's engine builder,
// shared by tools/make_engines.mjs (Node) and the sound bench (browser).
//
// The builder gives every cylinder an almost equal 12-30 mm primary, an open
// outlet and identical bank pipes, which loses the note the stock engines
// have. Rework it the way the stock ZIL-130 is built: primaries stepping up in
// whole header spacings along each bank, a muffler volume and a restricted
// outlet, and the second bank's pipe a little shorter than the first.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.Pipework = api;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const KNOCK_KEYS = ['hz', 'q', 'level', 'tick', 'body', 'rattle', 'echo', 'jitter', 'tone', 'depth'];

// text: the builder's script; bore in mm; cylinders; litres;
// opts.stepped (default true): stepped primaries and muffler volume;
// opts.knock: knock tuning (written as a "// knock-tuning:" line)
function rework(text, bore, cylinders, litres, opts = {}) {
    if (opts.stepped !== false) {
        const banks = (text.match(/cylinder_bank b\d+\(/g) || []).length || 1;
        const perBank = cylinders / banks;
        const spacing = Math.round(bore * 1.6);
        let n = 0;
        text = text.replace(/primary_length: [\d.]+ \* units\.mm/g, () => {
            const pos = n++ % perBank;
            return `primary_length: ${spacing * (perBank - pos)} * units.mm`;
        });
        text = text.replace(/outlet_flow_rate: k_carb\(1000\.0\)/, `outlet_flow_rate: k_carb(${Math.round(250 + litres * 25)}.0)`);
        text = text.replace(/(primary_flow_rate: k_carb\([\d.]+\)),\n(\s+)collector_cross_section_area: (.*),\n\s+velocity_decay: 1\.0/,
            (m, pf, ind, cs) => `${pf},\n${ind}collector_cross_section_area: ${cs},\n${ind}velocity_decay: 0.8,\n${ind}volume: ${Math.round(8 + litres * 3)}.0 * units.L`);
        text = text.replace(/(exhaust_system exhaust1\(\n\s+es_params,\n\s+length: )([\d.]+)/, (m, a, l) => a + (Number(l) * 0.96).toFixed(1));
    }
    // Our knock tuning travels with the script, so Engine Simulator's own app
    // (LOAD ENGINE) and engine-sim-export without --knock-* use it too
    if (opts.knock) {
        const line = '// knock-tuning: ' + KNOCK_KEYS.filter(k => k in opts.knock).map(k => `${k}=${opts.knock[k]}`).join(' ');
        text = text.replace(/^(\/\/ Made with[^\n]*\n)/, `$1${line}\n`);
    }
    return text;
}

// A diesel's default knock (characters.json defaults): the block's ring
// scales with the bore, deep body, some rattle and echo
function defaultKnock(bore, level = 0.33) {
    return { hz: Math.round(420 * Math.pow(98.4 / bore, 1.5)), q: 0.8, level, tick: 0.1, body: 1, rattle: 0.8, echo: 0.5, depth: 3, tone: 2500 };
}

return { rework, defaultKnock, KNOCK_KEYS };
});
