// Plays the live engine: the worker posts chunks of samples (44.1 kHz mono)
// straight to this processor's port; it plays them in order and tells the
// worker how much it has played, so the worker keeps about 0.15 s ahead.
class EnginePlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = []; this.head = null; this.pos = 0; this.played = 0; this.starved = 0;
    this.step = 44100 / sampleRate;   // source samples per output sample
    this.frac = 0; this.prev = 0; this.cur = 0;
    this.port.onmessage = e => {
      const d = e.data;
      if (d === 'flush') { this.queue = []; this.head = null; this.pos = 0; return; }
      if (d && d.port) { this.worker = d.port; this.worker.onmessage = m => this.queue.push(m.data); return; }
    };
    this.lastReport = 0;
  }
  next() {
    while (!this.head || this.pos >= this.head.length) {
      if (!this.queue.length) return null;
      this.head = this.queue.shift(); this.pos = 0;
    }
    this.played++;
    return this.head[this.pos++];
  }
  process(inputs, outputs) {
    const out = outputs[0][0];
    for (let i = 0; i < out.length; i++) {
      // Linear resampling from 44.1 kHz to the device rate
      out[i] = this.prev + (this.cur - this.prev) * this.frac;
      this.frac += this.step;
      while (this.frac >= 1) {
        this.frac -= 1;
        const v = this.next();
        this.prev = this.cur;
        if (v === null) { this.starved++; this.cur *= 0.98; } else this.cur = v;
      }
    }
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    if (this.worker && currentTime - this.lastReport > 0.02) {
      this.lastReport = currentTime;
      this.worker.postMessage({ played: this.played, starved: this.starved });
    }
    return true;
  }
}
registerProcessor('engine-player', EnginePlayer);
