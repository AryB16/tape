import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChartModel } from '../../core/model.ts';
import { createFaultyFeed, syntheticTicks } from '../index.ts';

const bars = (m: ChartModel) => Array.from({ length: m.store.series.length }, (_, i) => m.store.series.bar(i));
const model = () => new ChartModel({ timeZone: 'UTC' });
const ticks = syntheticTicks(1800, { price: 48_000, seed: 3 }); // 30 minutes at 1 tick/s

test('testing: duplicates and reordering leave the chart exactly as a clean feed would', () => {
  const clean = model();
  for (const t of ticks) clean.pushTick(t);

  const faulty = model();
  const feed = createFaultyFeed(ticks, { duplicateRate: 0.2, reorderRate: 0.2, seed: 42 });
  feed.pipe(faulty);

  assert.ok(feed.stats.duplicated > 250 && feed.stats.reordered > 200, JSON.stringify(feed.stats));
  assert.deepEqual(bars(faulty), bars(clean));
  assert.equal(faulty.getState().stats.duplicates, feed.stats.duplicated);
  assert.equal(faulty.getState().stats.seqJumps, faulty.getState().stats.seqHealed, 'every reorder hole healed');
});

test('testing: drops are seen as sequence jumps; bars stay sorted and consistent', () => {
  const m = model();
  const feed = createFaultyFeed(ticks, { dropRate: 0.05, seed: 9 });
  feed.pipe(m);
  const s = m.getState();
  assert.ok(feed.stats.dropped > 50);
  assert.ok(s.stats.seqJumps > 0);
  const b = bars(m);
  for (let i = 0; i < b.length; i++) {
    assert.ok(b[i].low <= Math.min(b[i].open, b[i].close) && b[i].high >= Math.max(b[i].open, b[i].close));
    if (i) assert.ok(b[i].time > b[i - 1].time);
  }
});

test('testing: disconnects swallow ticks and report where to backfill from', () => {
  const events: string[] = [];
  let resumeFrom: number | null = null;
  const feed = createFaultyFeed(ticks.slice(0, 100), { disconnectEvery: 40, disconnectFor: 5 });
  feed.subscribe({
    tick: () => {},
    disconnect: () => events.push('down'),
    reconnect: ({ lastTime, missed }) => {
      events.push(`up:${missed}`);
      resumeFrom ??= lastTime;
    },
  });
  assert.deepEqual(events, ['down', 'up:5', 'down', 'up:5']);
  assert.equal(resumeFrom, ticks[38].time, 'last delivered before the first drop');
  assert.equal(feed.stats.disconnects, 2);
  assert.equal(feed.stats.dropped, 10);
});

test('testing: same seed, same faults; live sources unsubscribe on stop', () => {
  const run = (seed: number) => {
    const out: number[] = [];
    createFaultyFeed(ticks.slice(0, 300), { duplicateRate: 0.3, reorderRate: 0.3, dropRate: 0.1, seed }).subscribe((t) => out.push(t.seq!));
    return out.join(',');
  };
  assert.equal(run(5), run(5));
  assert.notEqual(run(5), run(6));

  let unsubscribed = false;
  let push: (t: (typeof ticks)[number]) => void = () => {};
  const got: number[] = [];
  const stop = createFaultyFeed((emit) => ((push = emit), () => (unsubscribed = true))).subscribe((t) => got.push(t.seq!));
  push(ticks[0]);
  stop();
  push(ticks[1]);
  assert.deepEqual(got, [0]);
  assert.ok(unsubscribed);
  assert.throws(() => createFaultyFeed([], { dropRate: 2 }), RangeError);
});
