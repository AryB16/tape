import type { Bar } from './types.ts';

/**
 * Columnar OHLC storage: one plain array per field, sorted by `time`.
 * Columnar because the hot loops (visible range, autoscale, aggregation) read one or two
 * fields across many bars, and because it maps directly to Float64List in Dart.
 */
export class Series {
  time: number[] = [];
  open: number[] = [];
  high: number[] = [];
  low: number[] = [];
  close: number[] = [];
  volume: number[] = [];
  /** Provenance bit flags, see types.ts */
  flags: number[] = [];

  get length(): number {
    return this.time.length;
  }

  clear(): void {
    this.truncate(0);
  }

  truncate(n: number): void {
    this.time.length = n;
    this.open.length = n;
    this.high.length = n;
    this.low.length = n;
    this.close.length = n;
    this.volume.length = n;
    this.flags.length = n;
  }

  /** first index with time >= t (binary search) */
  lowerBound(t: number): number {
    const a = this.time;
    let lo = 0;
    let hi = a.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (a[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** index of the bar with exactly this time, or -1 */
  indexOf(t: number): number {
    const i = this.lowerBound(t);
    return i < this.time.length && this.time[i] === t ? i : -1;
  }

  push(time: number, o: number, h: number, l: number, c: number, v: number, flags: number): void {
    this.time.push(time);
    this.open.push(o);
    this.high.push(h);
    this.low.push(l);
    this.close.push(c);
    this.volume.push(v);
    this.flags.push(flags);
  }

  insertAt(i: number, time: number, o: number, h: number, l: number, c: number, v: number, flags: number): void {
    this.time.splice(i, 0, time);
    this.open.splice(i, 0, o);
    this.high.splice(i, 0, h);
    this.low.splice(i, 0, l);
    this.close.splice(i, 0, c);
    this.volume.splice(i, 0, v);
    this.flags.splice(i, 0, flags);
  }

  removeFront(n: number): void {
    this.time.splice(0, n);
    this.open.splice(0, n);
    this.high.splice(0, n);
    this.low.splice(0, n);
    this.close.splice(0, n);
    this.volume.splice(0, n);
    this.flags.splice(0, n);
  }

  set(i: number, o: number, h: number, l: number, c: number, v: number): void {
    this.open[i] = o;
    this.high[i] = h;
    this.low[i] = l;
    this.close[i] = c;
    this.volume[i] = v;
  }

  bar(i: number): Bar {
    return {
      time: this.time[i],
      open: this.open[i],
      high: this.high[i],
      low: this.low[i],
      close: this.close[i],
      volume: this.volume[i],
    };
  }
}
