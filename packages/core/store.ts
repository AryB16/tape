import { Series } from './series.ts';
import { Provenance } from './types.ts';
import type { Bar, BarSource, Correction, Gap, StoreStats, Tick } from './types.ts';

/** at value for bars whose intra-bucket tick order is unknown (they came as whole bars) */
const UNKNOWN = -1;

export interface StoreOptions {
  /** base bucket size in seconds (60 for 1m). Higher timeframes are derived from it. */
  baseSeconds: number;
  /** cap on retained base bars; oldest are trimmed beyond it */
  maxBars: number;
  /** how many of the newest base buckets keep their raw ticks (for the tick trail and dedupe) */
  tickBuckets: number;
  /** cap on retained ticks per bucket */
  maxTicksPerBucket: number;
}

export const DEFAULT_STORE_OPTIONS: StoreOptions = {
  baseSeconds: 60,
  maxBars: 50_000,
  tickBuckets: 240,
  maxTicksPerBucket: 600,
};

/** remembered sequence numbers for dedupe (~68 min at 1 msg/s) */
const SEQ_WINDOW = 4096;
/** a jump bigger than this is not a count of lost messages (e.g. the relay restarted) */
const MAX_COUNTABLE_JUMP = 100_000;
/** jumps up to this size are remembered so late (reordered) messages can heal them */
const MAX_TRACKED_HOLE = 256;

/** What an update did. `changedFrom` is the earliest bucket time whose values changed. */
export interface UpdateResult {
  status: 'applied' | 'duplicate' | 'noop' | 'rejected';
  reason?: string;
  changedFrom?: number;
  correction?: Correction;
  gap?: Gap;
  /** set when the tick's seq jumped: messages were lost in transit */
  dropped?: Gap;
  /** set when this (late) message filled the last hole of an earlier jump: nothing was lost after all */
  healed?: Gap;
  /** true when the bar set itself changed (insert/trim), not just values of existing bars */
  structural?: boolean;
}

interface TickBucket {
  at: number[];
  price: number[];
}

/**
 * The base-timeframe bar store and the explicit update rules (DECISIONS.md §5).
 * Pure: no timers, no I/O, no DOM. Every rule has a test in test/store.test.ts.
 */
export class BarStore {
  readonly opts: StoreOptions;
  readonly series = new Series();
  /** ordering keys of the first/last tick applied to each bar (ms), UNKNOWN for whole bars */
  #firstAt: number[] = [];
  #lastAt: number[] = [];
  #ticks = new Map<number, TickBucket>();
  #seen = new Set<number>();
  #seenOrder: number[] = [];
  #maxSeq = -Infinity;
  #maxSeqBucket = 0;
  #holes: { missing: Set<number>; gap: Gap }[] = [];
  readonly stats: StoreStats = {
    bars: 0,
    ticksApplied: 0,
    duplicates: 0,
    corrections: 0,
    gapsOpened: 0,
    rejected: 0,
    trimmed: 0,
    seqJumps: 0,
    seqHealed: 0,
  };

  constructor(opts: Partial<StoreOptions> = {}) {
    this.opts = { ...DEFAULT_STORE_OPTIONS, ...opts };
  }

  bucketOf(t: number): number {
    const s = this.opts.baseSeconds;
    return Math.floor(t / s) * s;
  }

  get length(): number {
    return this.series.length;
  }

  lastTime(): number | undefined {
    const n = this.series.length;
    return n ? this.series.time[n - 1] : undefined;
  }

  firstTime(): number | undefined {
    return this.series.length ? this.series.time[0] : undefined;
  }

  /**
   * Replace everything. Bars are floored to the bucket, sorted, de-duplicated (last one wins),
   * invalid ones dropped. Returns the gaps found inside the history.
   */
  setHistory(bars: readonly Bar[]): { accepted: number; rejected: number; gaps: Gap[] } {
    const s = this.series;
    s.clear();
    this.#firstAt.length = 0;
    this.#lastAt.length = 0;
    this.#ticks.clear();
    this.#seen.clear();
    this.#seenOrder.length = 0;
    this.#maxSeq = -Infinity;
    this.#holes.length = 0;
    for (const k of Object.keys(this.stats) as (keyof StoreStats)[]) this.stats[k] = 0;

    const clean: Bar[] = [];
    let rejected = 0;
    for (const b of bars) {
      if (!isValidBar(b)) {
        rejected++;
        continue;
      }
      clean.push({ ...b, time: this.bucketOf(b.time) });
    }
    clean.sort((a, b) => a.time - b.time);
    for (const b of clean) {
      const n = s.length;
      if (n && s.time[n - 1] === b.time) {
        s.set(n - 1, b.open, b.high, b.low, b.close, b.volume ?? 0);
        continue;
      }
      s.push(b.time, b.open, b.high, b.low, b.close, b.volume ?? 0, Provenance.original);
      this.#firstAt.push(UNKNOWN);
      this.#lastAt.push(UNKNOWN);
    }
    this.stats.rejected = rejected;
    this.#trim();
    this.stats.bars = s.length;
    return { accepted: s.length, rejected, gaps: this.gaps() };
  }

  /**
   * Apply one tick.
   * - Bucket = floor(time / base).
   * - Older than the retained window: rejected (we cannot place it honestly).
   * - Duplicate: with `seq`, a sequence number already seen; without it, same receive time and
   *   price as a retained tick of that bucket. No-op either way.
   * - `seq` jumped past the highest seen + 1: messages were dropped. The bars from the last
   *   received message's bucket to this one are flagged `dropped` and a 'dropped' Gap is returned
   *   (the feed backfills on it). A lower, unseen seq is just a late message: applied normally.
   * - New bucket after the last: new bar O=H=L=C=price. If buckets were skipped, a Gap is reported.
   * - Newest bucket: high/low/volume merge. Close only moves if the tick is newer (by receive
   *   time) than the last tick applied to it; open only if older than the first one. A newest
   *   bar that arrived whole (history returns the forming bar) takes live closes from here on.
   * - Older bucket (a newer one exists), tick received after the next bucket's first tick:
   *   open and close are final; it can only widen high/low and add volume. With minute-floored
   *   provider timestamps such a tick has the newest receive time, so receive order cannot tell
   *   whether it was the last trade.
   * - Older bucket, tick received before the next bucket's first tick: it was only reordered in
   *   transit (relay → client), so receive time still orders it: it moves open/close like a tick
   *   of the newest bucket. Either way the change is a correction.
   * - A `seq` jump that is later filled by the missing (reordered) messages heals: the
   *   `dropped` flag is cleared and `healed` is returned. Holes are tracked up to 256 messages.
   * - Any change to a bucket that is not the newest, or from a tick older than the newest one
   *   in its bucket, is a correction: the bar is flagged and a Correction is returned.
   */
  applyTick(tick: Tick): UpdateResult {
    if (!Number.isFinite(tick.time) || !Number.isFinite(tick.price) || tick.price <= 0) {
      this.stats.rejected++;
      return { status: 'rejected', reason: 'invalid tick' };
    }
    const s = this.series;
    const price = tick.price;
    const vol = tick.volume !== undefined && Number.isFinite(tick.volume) && tick.volume > 0 ? tick.volume : 0;
    const at = tick.receivedAt !== undefined && Number.isFinite(tick.receivedAt) ? tick.receivedAt : tick.time * 1000;
    const bucket = this.bucketOf(tick.time);

    if (s.length && bucket < s.time[0]) {
      this.stats.rejected++;
      return { status: 'rejected', reason: 'before retained window' };
    }
    const seq = tick.seq !== undefined && Number.isFinite(tick.seq) ? tick.seq : undefined;
    if (seq !== undefined ? this.#seen.has(seq) : this.#isDuplicateTick(bucket, at, price)) {
      this.stats.duplicates++;
      return { status: 'duplicate' };
    }
    const r = this.#mergeTick(bucket, at, price, vol);
    if (seq !== undefined) {
      const { dropped, healed } = this.#trackSeq(seq, bucket);
      for (const g of [dropped, healed]) {
        if (!g) continue;
        r.changedFrom = Math.min(r.changedFrom ?? g.from, g.from);
        if (r.status === 'noop') r.status = 'applied';
      }
      if (dropped) r.dropped = dropped;
      if (healed) r.healed = healed;
    }
    return r;
  }

  #mergeTick(bucket: number, at: number, price: number, vol: number): UpdateResult {
    const s = this.series;
    const i = s.indexOf(bucket);
    if (i >= 0) {
      const isLast = i === s.length - 1;
      const before = s.bar(i);
      const fs = this.#firstAt[i];
      const ls = this.#lastAt[i];
      const late = !isLast || (ls !== UNKNOWN && at < ls);

      let open = s.open[i];
      let close = s.close[i];
      // An older bucket's open/close are final unless receive order still proves where the tick
      // belongs: received (at the relay) before the next bucket's first tick means it was only
      // reordered in transit, so it is ordered against this bucket's ticks like any other.
      const nextFirst = isLast ? UNKNOWN : this.#firstAt[i + 1];
      const ordered = isLast || (ls !== UNKNOWN && fs !== UNKNOWN && nextFirst !== UNKNOWN && at < nextFirst);
      if (ordered) {
        if (fs !== UNKNOWN && at < fs) {
          open = price;
          this.#firstAt[i] = at;
        }
        if (ls === UNKNOWN || at >= ls) {
          close = price;
          this.#lastAt[i] = at;
        }
      }
      const high = Math.max(s.high[i], price);
      const low = Math.min(s.low[i], price);
      s.set(i, open, high, low, close, s.volume[i] + vol);
      this.#retainTick(bucket, at, price);
      this.stats.ticksApplied++;

      const changed =
        open !== before.open || high !== before.high || low !== before.low || close !== before.close;
      if (!changed && vol === 0) return { status: 'noop' };
      if (late && changed) {
        s.flags[i] |= Provenance.corrected;
        this.stats.corrections++;
        const correction: Correction = { kind: 'late-tick', time: bucket, before, after: s.bar(i) };
        return { status: 'applied', changedFrom: bucket, correction };
      }
      return { status: 'applied', changedFrom: bucket };
    }

    // new bucket
    const pos = s.lowerBound(bucket);
    const appended = pos === s.length;
    const flags = appended ? Provenance.original : Provenance.corrected;
    s.insertAt(pos, bucket, price, price, price, price, vol, flags);
    this.#firstAt.splice(pos, 0, at);
    this.#lastAt.splice(pos, 0, at);
    this.#retainTick(bucket, at, price);
    this.stats.ticksApplied++;
    const result: UpdateResult = { status: 'applied', changedFrom: bucket, structural: true };
    if (appended) {
      result.gap = this.#gapBefore(pos);
    } else {
      this.stats.corrections++;
      result.correction = { kind: 'gap-filled', time: bucket, after: s.bar(pos) };
    }
    this.#trim();
    this.stats.bars = s.length;
    return result;
  }

  /**
   * Upsert one whole bar.
   * - Invalid (non-finite, high < max(open, close, low), low > min(open, close)): rejected.
   * - Same bucket, same values: duplicate, no-op. This is what makes reconnect replays safe.
   * - Same bucket, new values: replace. On the newest bar this is a normal live update; on an
   *   older bar it is a correction ('replaced').
   * - New bucket after the last: append (gap reported if buckets were skipped). Flagged backfill
   *   if `source` is 'backfill'.
   * - New bucket behind the last: insert in place ('late-bar', or 'gap-filled' for backfill).
   * - New bucket before the first: prepend while under the cap (history extension).
   */
  upsertBar(bar: Bar, source: BarSource = 'live'): UpdateResult {
    if (!isValidBar(bar)) {
      this.stats.rejected++;
      return { status: 'rejected', reason: 'invalid bar' };
    }
    const s = this.series;
    const t = this.bucketOf(bar.time);
    const v = bar.volume ?? 0;
    const i = s.indexOf(t);
    if (i >= 0) {
      const wasDropped = (s.flags[i] & Provenance.dropped) !== 0;
      if (
        s.open[i] === bar.open &&
        s.high[i] === bar.high &&
        s.low[i] === bar.low &&
        s.close[i] === bar.close &&
        (bar.volume === undefined || s.volume[i] === v)
      ) {
        if (wasDropped && source === 'backfill') {
          // backfill confirmed what we had despite the lost messages
          s.flags[i] = (s.flags[i] & ~Provenance.dropped) | Provenance.backfill;
          return { status: 'applied', changedFrom: t };
        }
        this.stats.duplicates++;
        return { status: 'duplicate' };
      }
      // a whole bar supersedes whatever lost messages left behind
      s.flags[i] &= ~Provenance.dropped;
      const isLast = i === s.length - 1;
      const before = s.bar(i);
      s.set(i, bar.open, bar.high, bar.low, bar.close, bar.volume === undefined ? s.volume[i] : v);
      this.#firstAt[i] = UNKNOWN;
      this.#lastAt[i] = UNKNOWN;
      if (isLast && source === 'live') return { status: 'applied', changedFrom: t };
      s.flags[i] |= Provenance.corrected;
      this.stats.corrections++;
      return {
        status: 'applied',
        changedFrom: t,
        correction: { kind: 'replaced', time: t, before, after: s.bar(i) },
      };
    }

    const pos = s.lowerBound(t);
    if (pos === 0 && s.length >= this.opts.maxBars) {
      this.stats.rejected++;
      return { status: 'rejected', reason: 'before retained window' };
    }
    const appended = pos === s.length;
    const prepended = pos === 0 && s.length > 0;
    const backfill = source === 'backfill';
    let flags: number = backfill ? Provenance.backfill : Provenance.original;
    if (!appended && !prepended) flags |= backfill ? 0 : Provenance.corrected;
    s.insertAt(pos, t, bar.open, bar.high, bar.low, bar.close, v, flags);
    this.#firstAt.splice(pos, 0, UNKNOWN);
    this.#lastAt.splice(pos, 0, UNKNOWN);
    const result: UpdateResult = { status: 'applied', changedFrom: t, structural: true };
    if (appended) {
      result.gap = this.#gapBefore(pos);
    } else if (!prepended) {
      this.stats.corrections++;
      result.correction = { kind: backfill ? 'gap-filled' : 'late-bar', time: t, after: s.bar(pos) };
    }
    this.#trim();
    this.stats.bars = s.length;
    return result;
  }

  /** All gaps between the first and last bar. O(n); used for getState and history load. */
  gaps(): Gap[] {
    return this.gapsBetween(-Infinity, Infinity);
  }

  /** Gaps intersecting [from, to). Walks only the bars in that range. */
  gapsBetween(from: number, to: number): Gap[] {
    const s = this.series;
    const step = this.opts.baseSeconds;
    const out: Gap[] = [];
    let i = Math.max(1, s.lowerBound(from));
    for (; i < s.length; i++) {
      const prev = s.time[i - 1];
      if (prev >= to) break;
      const d = s.time[i] - prev;
      if (d > step) out.push({ from: prev + step, to: s.time[i], bars: d / step - 1, reason: 'no-data' });
    }
    return out;
  }

  /** Retained ticks of one base bucket, in ordering-key order. Read-only view. */
  ticksOf(bucket: number): Readonly<TickBucket> | undefined {
    return this.#ticks.get(bucket);
  }

  #trackSeq(seq: number, bucket: number): { dropped?: Gap; healed?: Gap } {
    this.#seen.add(seq);
    this.#seenOrder.push(seq);
    if (this.#seenOrder.length > SEQ_WINDOW) this.#seen.delete(this.#seenOrder.shift()!);
    let dropped: Gap | undefined;
    let healed: Gap | undefined;
    if (seq < this.#maxSeq) {
      // a late message: does it fill a hole we flagged?
      const k = this.#holes.findIndex((h) => h.missing.has(seq));
      if (k >= 0) {
        const h = this.#holes[k];
        h.missing.delete(seq);
        if (h.missing.size === 0) {
          this.#holes.splice(k, 1);
          const s = this.series;
          for (let i = s.lowerBound(h.gap.from); i < s.length && s.time[i] < h.gap.to; i++) {
            const t = s.time[i];
            if (!this.#holes.some((o) => t >= o.gap.from && t < o.gap.to)) s.flags[i] &= ~Provenance.dropped;
          }
          this.stats.seqHealed++;
          healed = { ...h.gap, reason: 'healed', missing: 0 };
        }
      }
    }
    if (this.#maxSeq !== -Infinity && seq > this.#maxSeq + 1) {
      const step = this.opts.baseSeconds;
      const from = Math.min(this.#maxSeqBucket, bucket);
      const to = Math.max(this.#maxSeqBucket, bucket) + step;
      const s = this.series;
      for (let i = s.lowerBound(from); i < s.length && s.time[i] < to; i++) s.flags[i] |= Provenance.dropped;
      const jump = seq - this.#maxSeq - 1;
      this.stats.seqJumps++;
      dropped = { from, to, bars: (to - from) / step, reason: 'dropped', missing: jump <= MAX_COUNTABLE_JUMP ? jump : null };
      if (jump <= MAX_TRACKED_HOLE) {
        const missing = new Set<number>();
        for (let q = this.#maxSeq + 1; q < seq; q++) missing.add(q);
        this.#holes.push({ missing, gap: dropped });
        if (this.#holes.length > 16) this.#holes.shift();
      }
    }
    if (seq > this.#maxSeq) {
      this.#maxSeq = seq;
      this.#maxSeqBucket = bucket;
    }
    return { dropped, healed };
  }

  #gapBefore(pos: number): Gap | undefined {
    if (pos === 0) return undefined;
    const s = this.series;
    const step = this.opts.baseSeconds;
    const d = s.time[pos] - s.time[pos - 1];
    if (d <= step) return undefined;
    this.stats.gapsOpened++;
    return { from: s.time[pos - 1] + step, to: s.time[pos], bars: d / step - 1, reason: 'no-data' };
  }

  #isDuplicateTick(bucket: number, at: number, price: number): boolean {
    const tb = this.#ticks.get(bucket);
    if (!tb) return false;
    for (let k = tb.at.length - 1; k >= 0; k--) {
      if (tb.at[k] === at && tb.price[k] === price) return true;
    }
    return false;
  }

  #retainTick(bucket: number, at: number, price: number): void {
    let tb = this.#ticks.get(bucket);
    if (!tb) {
      // only keep ticks for the newest `tickBuckets` buckets
      const last = this.lastTime() ?? bucket;
      if (bucket < last - this.opts.tickBuckets * this.opts.baseSeconds) return;
      tb = { at: [], price: [] };
      this.#ticks.set(bucket, tb);
      if (this.#ticks.size > this.opts.tickBuckets) this.#evictOldestTicks(last);
    }
    if (tb.at.length >= this.opts.maxTicksPerBucket) return;
    // keep sorted by at; the common case (in order) is a push
    let k = tb.at.length;
    while (k > 0 && tb.at[k - 1] > at) k--;
    tb.at.splice(k, 0, at);
    tb.price.splice(k, 0, price);
  }

  #evictOldestTicks(last: number): void {
    const cutoff = last - this.opts.tickBuckets * this.opts.baseSeconds;
    for (const key of this.#ticks.keys()) if (key < cutoff) this.#ticks.delete(key);
  }

  /** Ring-style cap: let it grow 10% past the cap, then drop the oldest back to the cap. */
  #trim(): void {
    const s = this.series;
    const cap = this.opts.maxBars;
    if (s.length <= cap + Math.max(1, Math.floor(cap / 10))) return;
    const drop = s.length - cap;
    const cutoff = s.time[drop];
    s.removeFront(drop);
    this.#firstAt.splice(0, drop);
    this.#lastAt.splice(0, drop);
    for (const key of this.#ticks.keys()) if (key < cutoff) this.#ticks.delete(key);
    this.stats.trimmed += drop;
  }
}

export function isValidBar(b: Bar): boolean {
  if (!b) return false;
  const { time, open, high, low, close } = b;
  if (![time, open, high, low, close].every(Number.isFinite)) return false;
  if (b.volume !== undefined && !Number.isFinite(b.volume)) return false;
  if (high < low) return false;
  if (high < Math.max(open, close) || low > Math.min(open, close)) return false;
  return true;
}
