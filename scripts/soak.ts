// Memory soak for the core: weeks of 1 tick/s through the model, a scene every simulated second.
// Run: node --expose-gc scripts/soak.ts [days] [maxBars]
import { ChartModel } from '../packages/core/model.ts';

const days = Number(process.argv[2] ?? 14);
const maxBars = Number(process.argv[3] ?? 5000);
const gc = (globalThis as { gc?: () => void }).gc;
const m = new ChartModel({ maxBars });
m.setMetrics({ charWidth: 7, fontSize: 11 });
m.setSize(1024, 668);

const t0 = 1_797_000_000;
let p = 48_000;
let seq = 1;
const heap = (): number => { gc?.(); return +(process.memoryUsage().heapUsed / 1e6).toFixed(1); };
const samples: string[] = [];
const total = days * 86_400;
const start = performance.now();
for (let s = 0; s < total; s++) {
  p += (Math.random() - 0.5) * 4;
  m.pushTick({ time: t0 + s, price: p, receivedAt: (t0 + s) * 1000, seq: seq++ });
  m.scene();
  if (s % (2 * 86_400) === 0 || s === total - 1) samples.push(`day ${(s / 86_400).toFixed(0)}: ${heap()} MB, ${m.getState().baseBars} bars`);
}
const ms = performance.now() - start;
console.log(samples.join('\n'));
console.log(`${total.toLocaleString()} ticks + scenes in ${(ms / 1000).toFixed(1)} s (${((ms * 1000) / total).toFixed(1)} µs per tick+scene)`);
