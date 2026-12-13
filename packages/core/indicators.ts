import type { Series } from './series.ts';

/**
 * Incremental EMA over a series' closes. Seeded with the SMA of the first `period` closes
 * (NaN before that). `invalidateFrom(i)` drops values from index i; `sync` recomputes only
 * the dropped tail, so a live tick costs one multiply-add and a corrected bar costs the
 * bars after it.
 */
export class Ema {
  readonly period: number;
  readonly values: number[] = [];
  readonly #alpha: number;

  constructor(period: number) {
    if (!(period >= 1)) throw new Error('EMA period must be >= 1');
    this.period = Math.floor(period);
    this.#alpha = 2 / (this.period + 1);
  }

  invalidateFrom(index: number): void {
    if (index < this.values.length) this.values.length = Math.max(0, index);
  }

  sync(s: Series): void {
    const v = this.values;
    const p = this.period;
    const a = this.#alpha;
    const c = s.close;
    for (let i = v.length; i < s.length; i++) {
      if (i < p - 1) {
        v.push(NaN);
      } else if (i === p - 1) {
        let sum = 0;
        for (let k = 0; k < p; k++) sum += c[k];
        v.push(sum / p);
      } else {
        v.push(a * c[i] + (1 - a) * v[i - 1]);
      }
    }
  }
}

/** Reference implementation, used by tests to check the incremental one. */
export function emaFull(closes: readonly number[], period: number): number[] {
  const out: number[] = [];
  const a = 2 / (period + 1);
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) out.push(NaN);
    else if (i === period - 1) out.push(closes.slice(0, period).reduce((x, y) => x + y, 0) / period);
    else out.push(a * closes[i] + (1 - a) * out[i - 1]);
  }
  return out;
}
