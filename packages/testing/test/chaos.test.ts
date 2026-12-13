// Chaos convergence: whatever the network does, once the feed's healing has run, the chart holds
// exactly the candles a clean feed would have produced. 200 random fault mixes, every timeframe.
//
// "Healing" is the same protocol packages/feed runs against the relay: watch for sequence jumps
// and reconnects; when one happens, backfill closed bars from REST starting one bucket before the
// last tick seen before the loss; retry once the minute has closed if messages are still missing.
// Here "REST" is the clean run of the same ticks: the provider's truth.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChartModel } from '../../core/model.ts';
import { TIMEFRAMES } from '../../core/types.ts';
import type { Bar, Tick } from '../../core/types.ts';
import { createFaultyFeed, syntheticTicks } from '../index.ts';

const SEEDS = 200;
const TICKS = 1800; // 30 minutes at 1 tick/s
const TAIL = 30; // the stream carries on cleanly after the chaos, so the last loss is detectable

const model = () => new ChartModel({ timeZone: 'UTC' });
const ohlc = (m: ChartModel, tf: (typeof TIMEFRAMES)[number]) => {
  const s = m.series(tf);
  return Array.from({ length: s.length }, (_, i) => {
    const b = s.bar(i);
    return [b.time, b.open, b.high, b.low, b.close].join(' ');
  });
};

function dice(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The feed adapter's loss bookkeeping and backfill, driven by tick time instead of timers. */
function healingSink(target: ChartModel, truth: Bar[]) {
  const bucket = (t: number) => Math.floor(t / 60) * 60;
  let lastSeq: number | null = null;
  const missing = new Set<number>();
  let lossFrom: number | null = null;
  /** when the most recent loss was noticed: if it is in the still-open minute, retry later */
  let lossSeenAt = 0;
  let lastTickTime: number | null = null;
  let backfills = 0;

  /** REST: closed bars from `from` up to (not including) `until`'s bucket */
  const rest = (from: number, until: number) => {
    for (const b of truth) if (b.time >= from && b.time < until) target.pushBar(b, 'backfill');
    backfills++;
  };
  const markLoss = (at: number | null, now: number) => {
    const start = at ?? truth[0].time;
    lossFrom = lossFrom === null ? start : Math.min(lossFrom, start);
    lossSeenAt = Math.max(lossSeenAt, now);
  };
  const tryHeal = (now: number, final = false) => {
    if (lossFrom === null) return;
    // the feed waits before fetching, and REST has a minute only once it has closed
    if (!final && bucket(now) < bucket(lossFrom) + 120) return;
    const needed = missing.size > 0;
    missing.clear();
    const from = bucket(lossFrom) - 60;
    lossFrom = null;
    if (!needed) return; // reordered, not lost: nothing to fetch
    rest(from, final ? Infinity : bucket(now));
    // the loss reached into the minute still open: REST doesn't have it yet, retry once it closes
    if (!final && lossSeenAt >= bucket(now)) {
      lossFrom = bucket(now);
      missing.add(-1);
    }
  };

  return {
    tick(t: Tick) {
      if (t.seq !== undefined) {
        if (lastSeq !== null && t.seq > lastSeq + 1) {
          for (let q = lastSeq + 1; q < t.seq; q++) missing.add(q);
          markLoss(lastTickTime, t.time);
        }
        missing.delete(t.seq);
        if (lastSeq === null || t.seq > lastSeq) lastSeq = t.seq;
      }
      if (lastTickTime === null || t.time > lastTickTime) lastTickTime = t.time;
      target.pushTick(t);
      tryHeal(t.time);
    },
    reconnect(lastTime: number | null) {
      missing.add(-1); // a reconnect always backfills
      markLoss(lastTime, lastTickTime ?? 0);
    },
    finish() {
      tryHeal(lastTickTime ?? 0, true);
    },
    get backfills() {
      return backfills;
    },
  };
}

test(`chaos: ${SEEDS} random fault mixes all converge to the clean feed's candles, on every timeframe`, (t) => {
  const totals = { duplicated: 0, reordered: 0, dropped: 0, disconnects: 0, backfills: 0 };
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = dice(seed * 7919);
    const ticks = syntheticTicks(TICKS, { price: 48_000, seed });
    const opts = {
      duplicateRate: r() * 0.3,
      reorderRate: r() * 0.3,
      dropRate: r() * 0.05,
      disconnectEvery: 200 + Math.floor(r() * 400),
      disconnectFor: 3 + Math.floor(r() * 40),
      seed,
    };

    const clean = model();
    for (const t of ticks) clean.pushTick(t);
    const truth = Array.from({ length: clean.store.series.length }, (_, i) => clean.store.series.bar(i));

    const chart = model();
    const sink = healingSink(chart, truth);
    const feed = createFaultyFeed(ticks.slice(0, -TAIL), opts);
    feed.subscribe({ tick: (t) => sink.tick(t), reconnect: ({ lastTime }) => sink.reconnect(lastTime) });
    for (const t of ticks.slice(-TAIL)) sink.tick(t);
    sink.finish();

    for (const tf of TIMEFRAMES) {
      assert.deepEqual(ohlc(chart, tf), ohlc(clean, tf), `seed ${seed}, ${tf}, faults ${JSON.stringify(opts)}`);
    }
    // bars that were patched are marked as such (the integrity lane has something true to show)
    if (feed.stats.dropped > 0) assert.ok(chart.getState().stats.corrections + sink.backfills > 0, `seed ${seed}: losses left no trace`);

    totals.duplicated += feed.stats.duplicated;
    totals.reordered += feed.stats.reordered;
    totals.dropped += feed.stats.dropped;
    totals.disconnects += feed.stats.disconnects;
    totals.backfills += sink.backfills;
  }
  // the dice really did throw a lot at it
  assert.ok(totals.duplicated > 20_000 && totals.reordered > 20_000 && totals.dropped > 5_000 && totals.disconnects > 500, JSON.stringify(totals));
  t.diagnostic(`chaos-summary ${JSON.stringify({ seeds: SEEDS, ticks: SEEDS * TICKS, ...totals })}`);
});
