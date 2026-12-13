import type { Bar, Tick } from '../../../packages/chart/index.ts';

/** Deterministic random walk so offline mode looks like a market, not noise. */
export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function simHistory(minutes: number, endTime: number, start = 90_000, seed = 7): Bar[] {
  const rnd = mulberry32(seed);
  const bars: Bar[] = [];
  let price = start;
  const t0 = Math.floor(endTime / 60) * 60 - minutes * 60;
  for (let i = 0; i < minutes; i++) {
    const open = price;
    let hi = open;
    let lo = open;
    for (let k = 0; k < 12; k++) {
      price *= 1 + (rnd() - 0.5) * 0.0009;
      hi = Math.max(hi, price);
      lo = Math.min(lo, price);
    }
    bars.push({ time: t0 + i * 60, open: r2(open), high: r2(hi), low: r2(lo), close: r2(price) });
  }
  return bars;
}

export function simTicker(lastPrice: number, seed = 11) {
  const rnd = mulberry32(seed);
  let price = lastPrice;
  return (): Tick => {
    price *= 1 + (rnd() - 0.5) * 0.0006;
    const now = Date.now();
    return { time: Math.floor(now / 1000), price: r2(price), receivedAt: now };
  };
}

const r2 = (v: number) => Math.round(v * 100) / 100;
