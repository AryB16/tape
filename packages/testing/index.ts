// tape-chart/testing: break a tick stream on purpose, reproducibly, to test a chart against it.
// Pure TypeScript, no DOM, no timers of its own: it runs in Node tests and in the browser.
import type { Tick } from '../core/types.ts';

/** Anything that produces ticks: an array/iterable (replayed synchronously on subscribe) or a
 *  live subscribe function that returns its own unsubscribe. */
export type TickSource = Iterable<Tick> | ((emit: (t: Tick) => void) => () => void);

export interface FaultyFeedOptions {
  /** probability a tick is delivered twice (same seq), 0–1 */
  duplicateRate?: number;
  /** probability a tick is held back and delivered after the next one, 0–1 */
  reorderRate?: number;
  /** probability a tick is lost in transit, 0–1 */
  dropRate?: number;
  /** every N source ticks, simulate a disconnect (0 = never) */
  disconnectEvery?: number;
  /** ticks swallowed per disconnect (default 3) */
  disconnectFor?: number;
  /** seed for the fault dice: the same seed gives the same faults (default 1) */
  seed?: number;
}

export interface FaultStats {
  received: number;
  delivered: number;
  duplicated: number;
  reordered: number;
  dropped: number;
  disconnects: number;
}

export interface FaultyFeedHandlers {
  tick: (t: Tick) => void;
  /** connection lost: ticks are being swallowed */
  disconnect?: () => void;
  /** back: `lastTime` is the last delivered tick's time, so a harness can backfill from it */
  reconnect?: (info: { lastTime: number | null; missed: number }) => void;
}

export interface FaultyFeed {
  /** start delivering; returns stop() (which also flushes nothing: held ticks are lost, as on a real close) */
  subscribe(handlers: FaultyFeedHandlers | ((t: Tick) => void)): () => void;
  /** shorthand: deliver into anything with pushTick (a Chart, or a ChartModel in Node) */
  pipe(target: { pushTick(t: Tick): void }): () => void;
  readonly stats: Readonly<FaultStats>;
}

/** Small, fast, seedable PRNG (mulberry32): fault patterns must be reproducible in a test. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Wrap a tick source and inject the faults real networks produce. Ticks without a `seq` get
 * one from their position in the source, so (as with our relay) a duplicate carries the same
 * seq and a drop leaves a seq hole the chart can see.
 */
export function createFaultyFeed(source: TickSource, opts: FaultyFeedOptions = {}): FaultyFeed {
  const o = { duplicateRate: 0, reorderRate: 0, dropRate: 0, disconnectEvery: 0, disconnectFor: 3, seed: 1, ...opts };
  for (const k of ['duplicateRate', 'reorderRate', 'dropRate'] as const) {
    if (!(o[k] >= 0 && o[k] <= 1)) throw new RangeError(`${k} must be between 0 and 1`);
  }
  const stats: FaultStats = { received: 0, delivered: 0, duplicated: 0, reordered: 0, dropped: 0, disconnects: 0 };

  const subscribe = (h: FaultyFeedHandlers | ((t: Tick) => void)): (() => void) => {
    const on: FaultyFeedHandlers = typeof h === 'function' ? { tick: h } : h;
    const roll = rng(o.seed);
    let held: Tick | null = null;
    let offline = 0;
    let missed = 0;
    let lastTime: number | null = null;
    let index = 0;
    let stopped = false;

    const deliver = (t: Tick): void => {
      stats.delivered++;
      lastTime = lastTime === null ? t.time : Math.max(lastTime, t.time);
      on.tick(t);
      if (roll() < o.duplicateRate) {
        stats.duplicated++;
        stats.delivered++;
        on.tick({ ...t });
      }
    };

    const accept = (raw: Tick): void => {
      if (stopped) return;
      stats.received++;
      const t: Tick = raw.seq === undefined ? { ...raw, seq: index } : raw;
      index++;
      if (o.disconnectEvery > 0 && index % o.disconnectEvery === 0 && offline === 0) {
        stats.disconnects++;
        offline = o.disconnectFor;
        missed = 0;
        held = null; // a held message dies with the socket
        on.disconnect?.();
      }
      if (offline > 0) {
        offline--;
        missed++;
        stats.dropped++;
        if (offline === 0) on.reconnect?.({ lastTime, missed });
        return;
      }
      if (roll() < o.dropRate) {
        stats.dropped++;
        return;
      }
      if (held) {
        const late = held;
        held = null;
        deliver(t);
        deliver(late);
        return;
      }
      if (roll() < o.reorderRate) {
        stats.reordered++;
        held = t;
        return;
      }
      deliver(t);
    };

    let unsubscribe: () => void = () => {};
    if (typeof source === 'function') unsubscribe = source(accept);
    else {
      for (const t of source) accept(t);
      if (held && !stopped) {
        const late: Tick = held;
        held = null;
        deliver(late); // end of a finite replay: release what was held
      }
    }
    return () => {
      stopped = true;
      held = null;
      unsubscribe();
    };
  };

  return { subscribe, pipe: (target) => subscribe((t) => target.pushTick(t)), stats };
}

export interface SyntheticTicksOptions {
  /** first tick time, UTC seconds (default 2025-01-01 00:00) */
  start?: number;
  /** seconds between ticks (default 1) */
  every?: number;
  price?: number;
  /** step size of the random walk, in price units (default 0.05% of price) */
  step?: number;
  seed?: number;
}

/** A deterministic random-walk tick stream, for harnesses that have no live feed. */
export function syntheticTicks(count: number, opts: SyntheticTicksOptions = {}): Tick[] {
  const start = opts.start ?? 1_735_689_600;
  const every = opts.every ?? 1;
  let price = opts.price ?? 100;
  const step = opts.step ?? price * 0.0005;
  const roll = rng(opts.seed ?? 7);
  const out: Tick[] = [];
  for (let i = 0; i < count; i++) {
    price = Math.max(step, price + (roll() - 0.5) * 2 * step);
    const t = start + i * every;
    out.push({ time: t, price: Math.round(price * 100) / 100, receivedAt: t * 1000, seq: i });
  }
  return out;
}
