import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BarStore } from '../store.ts';
import { DerivedSeries, aggregate } from '../aggregate.ts';
import { Ema, emaFull } from '../indicators.ts';
import { Provenance } from '../types.ts';

const T0 = 1_765_600_200; // divisible by 300 and 60
const store = (n: number) => {
  const s = new BarStore();
  s.setHistory(
    Array.from({ length: n }, (_, i) => ({ time: T0 + i * 60, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 1 })),
  );
  return s;
};

test('1m → 5m: open of first, close of last, max high, min low, summed volume', () => {
  const s = store(10);
  const d = aggregate(s.series, 300, 60);
  assert.equal(d.length, 2);
  assert.deepEqual(d.bar(0), { time: T0, open: 100, high: 106, low: 99, close: 105, volume: 5 });
  assert.deepEqual(d.bar(1), { time: T0 + 300, open: 105, high: 111, low: 104, close: 110, volume: 5 });
});

test('derived series updates incrementally and matches a full rebuild', () => {
  const s = store(30);
  const d = new DerivedSeries(300, 60);
  d.sync(s.series);
  // live tick in the newest bucket
  const r1 = s.applyTick({ time: T0 + 29 * 60 + 10, price: 500 });
  d.invalidateFrom(r1.changedFrom!);
  d.sync(s.series);
  // late bar inside an older bucket
  const r2 = s.upsertBar({ time: T0 + 7 * 60, open: 107, high: 300, low: 50, close: 108 });
  d.invalidateFrom(r2.changedFrom!);
  const from = d.sync(s.series);
  assert.ok(from <= 1, 'rebuilt from the affected bucket, not from scratch');
  assert.deepEqual(d.series.close, aggregate(s.series, 300, 60).close);
  assert.deepEqual(d.series.high, aggregate(s.series, 300, 60).high);
  assert.equal(d.series.high[1], 300);
  assert.ok(d.series.flags[1] & Provenance.corrected, 'correction propagates to the derived bucket');
});

test('derived bucket with a missing interior minute is partial; an empty bucket is a gap', () => {
  const s = new BarStore();
  const mk = (i: number) => ({ time: T0 + i * 60, open: 1, high: 1, low: 1, close: 1 });
  // bucket 0 complete, bucket 1 missing minute 7, bucket 2 empty, bucket 3 has data
  s.setHistory([0, 1, 2, 3, 4, 5, 6, 8, 9, 15, 16].map(mk));
  const d = aggregate(s.series, 300, 60);
  assert.deepEqual(d.time, [T0, T0 + 300, T0 + 900]);
  assert.equal(d.flags[0] & Provenance.partial, 0);
  assert.ok(d.flags[1] & Provenance.partial);
});

test('incremental EMA equals full recompute after a correction in the middle', () => {
  const s = store(60);
  const e = new Ema(20);
  e.sync(s.series);
  const r = s.upsertBar({ time: T0 + 40 * 60, open: 140, high: 400, low: 130, close: 390 });
  e.invalidateFrom(s.series.lowerBound(r.changedFrom!));
  e.sync(s.series);
  const ref = emaFull(s.series.close, 20);
  e.values.forEach((v, i) => {
    if (Number.isNaN(ref[i])) assert.ok(Number.isNaN(v));
    else assert.ok(Math.abs(v - ref[i]) < 1e-9);
  });
});
