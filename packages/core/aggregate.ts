import { Series } from './series.ts';
import { Provenance } from './types.ts';

/**
 * A higher timeframe derived from the base series. Never stored independently, so 5m/15m/1h
 * can never disagree with 1m. Kept incrementally: `invalidateFrom(t)` drops derived buckets
 * from the one containing t, `sync()` rebuilds only those. A live tick costs one bucket
 * (≤ 60 base bars for 1h); a late bar costs the buckets from that point on.
 */
export class DerivedSeries {
  readonly series = new Series();
  readonly tfSeconds: number;
  readonly baseSeconds: number;
  #dirty = true;

  constructor(tfSeconds: number, baseSeconds: number) {
    if (tfSeconds % baseSeconds !== 0) throw new Error(`timeframe ${tfSeconds}s is not a multiple of base ${baseSeconds}s`);
    this.tfSeconds = tfSeconds;
    this.baseSeconds = baseSeconds;
  }

  bucketOf(t: number): number {
    return Math.floor(t / this.tfSeconds) * this.tfSeconds;
  }

  /** Mark everything from the bucket containing `t` as stale. */
  invalidateFrom(t: number): void {
    // also rebuild the bucket before: its 'partial' flag depends on whether it is still the newest
    const keep = Math.max(0, this.series.lowerBound(this.bucketOf(t)) - 1);
    if (keep < this.series.length) this.series.truncate(keep);
    this.#dirty = true;
  }

  invalidateAll(): void {
    this.series.clear();
    this.#dirty = true;
  }

  /** Rebuild stale buckets from the base. Returns the index of the first rebuilt bucket. */
  sync(base: Series): number {
    const out = this.series;
    const from = out.length;
    if (!this.#dirty) return from;
    this.#dirty = false;
    const start = from ? out.time[from - 1] + this.tfSeconds : -Infinity;
    let i = base.lowerBound(start);
    const n = base.length;
    const expected = this.tfSeconds / this.baseSeconds;
    while (i < n) {
      const bucket = this.bucketOf(base.time[i]);
      const end = bucket + this.tfSeconds;
      let o = base.open[i];
      let h = base.high[i];
      let l = base.low[i];
      let c = base.close[i];
      let v = base.volume[i];
      let f = base.flags[i];
      let count = 1;
      let j = i + 1;
      for (; j < n && base.time[j] < end; j++) {
        if (base.high[j] > h) h = base.high[j];
        if (base.low[j] < l) l = base.low[j];
        c = base.close[j];
        v += base.volume[j];
        f |= base.flags[j];
        count++;
      }
      // A bucket missing base bars in its interior is 'partial'. The first and the newest
      // bucket are allowed to be incomplete (history start / still forming).
      const isFirst = i === 0;
      const isNewest = j === n;
      if (count < expected && !isFirst && !isNewest) f |= Provenance.partial;
      out.push(bucket, o, h, l, c, v, f);
      i = j;
    }
    return from;
  }
}

/** One-shot aggregation (used by tests and by anyone who just wants the numbers). */
export function aggregate(base: Series, tfSeconds: number, baseSeconds: number): Series {
  const d = new DerivedSeries(tfSeconds, baseSeconds);
  d.sync(base);
  return d.series;
}
