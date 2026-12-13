// A fixed, deterministic chart state for golden snapshots: no clock, no randomness.
// It exercises every feature the lane and scales show: a gap, backfilled bars, a corrected
// bar, an outlier wick clipped by the robust scale, and a live candle with a tick trail.
import { ChartModel } from '../../core/model.ts';
import type { Bar } from '../../core/types.ts';

export const T0 = 1_765_584_000; // 2025-12-13 00:00 UTC

export function fixtureBars(n = 240): Bar[] {
  const out: Bar[] = [];
  let p = 48_000;
  for (let i = 0; i < n; i++) {
    const o = p;
    const c = o + Math.sin(i / 9) * 18 + Math.cos(i / 4) * 9;
    out.push({ time: T0 + i * 60, open: o, high: Math.max(o, c) + 6 + (i % 5), low: Math.min(o, c) - 6 - (i % 3), close: c, volume: 0 });
    p = c;
  }
  return out;
}

export function fixtureModel(opts: { width?: number; height?: number; pointer?: boolean } = {}): ChartModel {
  const m = new ChartModel({ timeZone: 'UTC', locale: 'en-GB' });
  m.setMetrics({ charWidth: 7.2, fontSize: 12 });
  m.setSize(opts.width ?? 960, opts.height ?? 480);
  const bars = fixtureBars();
  const spike = bars[200];
  bars[200] = { ...spike, high: spike.high + 900 }; // one bad print
  const missing = new Set([150, 151, 152, 153, 154]);
  m.setHistory(bars.filter((_, i) => !missing.has(i)));
  m.pushBar(bars[151], 'backfill'); // two of the five missing minutes come back from REST
  m.pushBar(bars[152], 'backfill');
  const late = bars[180];
  m.pushBar({ ...late, close: late.close + 4, high: Math.max(late.high, late.close + 4) }); // provider correction
  // the live candle: ticks in receive order; high comes before low
  const live = T0 + 240 * 60;
  const last = bars[239].close;
  [0, 7, 12, 3, -9, -4, 2].forEach((d, k) => m.pushTick({ time: live, price: last + d, receivedAt: live * 1000 + k * 900, seq: 1000 + k }));
  m.stepFlashes(10_000); // highlights are animation, not state: settle them for a still image
  if (opts.pointer) m.setPointer({ x: 560, y: 200 });
  return m;
}
