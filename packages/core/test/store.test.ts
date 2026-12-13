import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BarStore } from '../store.ts';
import { Provenance } from '../types.ts';
import type { Bar } from '../types.ts';

const T0 = 1_765_600_000 - (1_765_600_000 % 60); // a minute boundary
const bar = (i: number, o = 100, h = 101, l = 99, c = 100.5, volume?: number): Bar => ({ time: T0 + i * 60, open: o, high: h, low: l, close: c, volume });
const hist = (n: number) => Array.from({ length: n }, (_, i) => bar(i, 100 + i, 101 + i, 99 + i, 100.5 + i));

test('setHistory sorts, floors to the bucket, dedupes (last wins), drops invalid bars', () => {
  const s = new BarStore();
  const r = s.setHistory([
    bar(2),
    { ...bar(0), time: T0 + 17 }, // floored to T0
    bar(1),
    { ...bar(1), close: 100.9 }, // same bucket later in input wins
    { time: T0 + 180, open: 1, high: 0.5, low: 0.9, close: 1 }, // invalid: high < open
    { time: NaN, open: 1, high: 1, low: 1, close: 1 },
  ]);
  assert.equal(r.accepted, 3);
  assert.equal(r.rejected, 2);
  assert.deepEqual(s.series.time, [T0, T0 + 60, T0 + 120]);
  assert.equal(s.series.close[1], 100.9);
});

test('history gaps are reported, never filled', () => {
  const s = new BarStore();
  const r = s.setHistory([bar(0), bar(1), bar(5), bar(6)]);
  assert.deepEqual(r.gaps, [{ from: T0 + 120, to: T0 + 300, bars: 3, reason: 'no-data' }]);
  assert.equal(s.length, 4, 'no candles invented');
});

test('duplicate bar is a no-op', () => {
  const s = new BarStore();
  s.setHistory(hist(5));
  const r = s.upsertBar(hist(5)[3]);
  assert.equal(r.status, 'duplicate');
  assert.equal(s.stats.duplicates, 1);
  assert.equal(s.series.flags[3], Provenance.original);
});

test('same bucket, new values: newest bar is a live update; older bar is a correction', () => {
  const s = new BarStore();
  s.setHistory(hist(5));
  const live = s.upsertBar({ ...hist(5)[4], close: 104.9 });
  assert.equal(live.status, 'applied');
  assert.equal(live.correction, undefined);
  assert.equal(s.series.flags[4], Provenance.original);

  const old = s.upsertBar({ ...hist(5)[2], close: 102.2 });
  assert.equal(old.correction?.kind, 'replaced');
  assert.equal(old.correction?.before?.close, 102.5);
  assert.equal(s.series.flags[2] & Provenance.corrected, Provenance.corrected);
  assert.equal(s.series.close[2], 102.2);
});

test('upsert is idempotent: applying the same bar twice equals applying it once', () => {
  const a = new BarStore();
  const b = new BarStore();
  a.setHistory(hist(5));
  b.setHistory(hist(5));
  const x = { ...bar(7), close: 100.7 };
  a.upsertBar(x);
  b.upsertBar(x);
  b.upsertBar(x);
  assert.deepEqual(a.series.close, b.series.close);
  assert.deepEqual(a.series.time, b.series.time);
});

test('out-of-order bar is inserted in place and flagged, gap closes', () => {
  const s = new BarStore();
  s.setHistory([bar(0), bar(1), bar(3)]);
  const r = s.upsertBar(bar(2));
  assert.equal(r.correction?.kind, 'late-bar');
  assert.deepEqual(s.series.time, [T0, T0 + 60, T0 + 120, T0 + 180]);
  assert.ok(s.series.flags[2] & Provenance.corrected);
  assert.deepEqual(s.gaps(), []);
});

test('appending past a hole reports the gap and draws nothing in it', () => {
  const s = new BarStore();
  s.setHistory(hist(3));
  const r = s.applyTick({ time: T0 + 5 * 60 + 3, price: 110 });
  assert.deepEqual(r.gap, { from: T0 + 180, to: T0 + 300, bars: 2, reason: 'no-data' });
  assert.equal(s.length, 4);
  assert.equal(s.stats.gapsOpened, 1);
});

test('tick into the newest bucket: high/low/close move, no correction', () => {
  const s = new BarStore();
  s.setHistory(hist(3)); // last bar: o102 h103 l101 c102.5
  const t = T0 + 120;
  s.applyTick({ time: t + 10, price: 103.5, receivedAt: (t + 10) * 1000 });
  s.applyTick({ time: t + 20, price: 100.5, receivedAt: (t + 20) * 1000 });
  const r = s.applyTick({ time: t + 30, price: 102, receivedAt: (t + 30) * 1000 });
  assert.equal(r.correction, undefined);
  assert.deepEqual(s.series.bar(2), { time: t, open: 102, high: 103.5, low: 100.5, close: 102, volume: 0 });
});

test('out-of-order tick in the newest bucket: merges high/low, close only if newer', () => {
  const s = new BarStore();
  s.setHistory([]);
  const t = T0;
  s.applyTick({ time: t + 1, price: 100, receivedAt: (t + 1) * 1000 });
  s.applyTick({ time: t + 30, price: 101, receivedAt: (t + 30) * 1000 });
  // arrives late: happened at t+10, lower than anything seen
  const r = s.applyTick({ time: t + 10, price: 99, receivedAt: (t + 10) * 1000 });
  const b = s.series.bar(0);
  assert.equal(b.low, 99);
  assert.equal(b.close, 101, 'close is still the newest tick');
  assert.equal(b.open, 100);
  assert.equal(r.correction?.kind, 'late-tick');
});

test('a tick older than the first tick of its bucket moves the open', () => {
  const s = new BarStore();
  s.applyTick({ time: T0 + 20, price: 100, receivedAt: (T0 + 20) * 1000 });
  s.applyTick({ time: T0 + 5, price: 98, receivedAt: (T0 + 5) * 1000 });
  assert.equal(s.series.open[0], 98);
  assert.equal(s.series.close[0], 100);
});

test('late tick for an older bucket: high/low widen, provider close is kept, correction emitted', () => {
  const s = new BarStore();
  s.setHistory(hist(5)); // bar 2: o102 h103 l101 c102.5
  const r = s.applyTick({ time: T0 + 120 + 30, price: 104, receivedAt: Date.now() });
  assert.equal(r.correction?.kind, 'late-tick');
  assert.equal(s.series.high[2], 104);
  assert.equal(s.series.close[2], 102.5);
  assert.ok(s.series.flags[2] & Provenance.corrected);
});

test('late tick that changes nothing is a no-op and not a correction', () => {
  const s = new BarStore();
  s.setHistory(hist(5));
  const r = s.applyTick({ time: T0 + 120 + 30, price: 102, receivedAt: 1 });
  assert.equal(r.status, 'noop');
  assert.equal(s.series.flags[2], Provenance.original);
});

test('duplicate tick (same receive time and price) is a no-op: volume is not double counted', () => {
  const s = new BarStore();
  const tick = { time: T0 + 3, price: 100, volume: 2, receivedAt: (T0 + 3) * 1000 + 250 };
  s.applyTick(tick);
  const r = s.applyTick(tick);
  assert.equal(r.status, 'duplicate');
  assert.equal(s.series.volume[0], 2);
});

test('tick before the retained window is rejected, not guessed', () => {
  const s = new BarStore();
  s.setHistory(hist(3));
  const r = s.applyTick({ time: T0 - 600, price: 50 });
  assert.equal(r.status, 'rejected');
  assert.equal(s.length, 3);
});

test('invalid inputs are rejected', () => {
  const s = new BarStore();
  assert.equal(s.applyTick({ time: T0, price: NaN }).status, 'rejected');
  assert.equal(s.applyTick({ time: T0, price: -1 }).status, 'rejected');
  assert.equal(s.upsertBar({ time: T0, open: 1, high: 2, low: 3, close: 1 }).status, 'rejected');
  assert.equal(s.stats.rejected, 3);
});

test('reconnect replay: re-sending bars we already have is a no-op; the hole is backfilled and flagged', () => {
  const s = new BarStore();
  const all = hist(10);
  s.setHistory(all.slice(0, 5));
  // disconnected for bars 5..7; live resumed at bar 8
  s.upsertBar(all[8]);
  s.upsertBar(all[9]);
  assert.equal(s.gaps().length, 1);
  // backfill from the last known bucket (4), overlapping both ends
  const results = all.slice(4, 10).map((b) => s.upsertBar(b, 'backfill'));
  assert.deepEqual(
    results.map((r) => r.status),
    ['duplicate', 'applied', 'applied', 'applied', 'duplicate', 'duplicate'],
  );
  assert.deepEqual(s.gaps(), []);
  assert.deepEqual(s.series.time, all.map((b) => b.time));
  assert.deepEqual([5, 6, 7].map((i) => s.series.flags[i]), [Provenance.backfill, Provenance.backfill, Provenance.backfill]);
  // replaying the whole backfill again changes nothing
  const again = all.map((b) => s.upsertBar(b, 'backfill').status);
  assert.ok(again.every((st) => st === 'duplicate'));
});

test('backfill that disagrees with what we built live is a correction, not silent', () => {
  const s = new BarStore();
  s.setHistory(hist(3));
  s.applyTick({ time: T0 + 180 + 5, price: 200 });
  s.applyTick({ time: T0 + 240 + 5, price: 201 }); // bar 3 no longer newest
  const r = s.upsertBar({ time: T0 + 180, open: 199, high: 202, low: 198, close: 200.5 }, 'backfill');
  assert.equal(r.correction?.kind, 'replaced');
  assert.ok(s.series.flags[3] & Provenance.corrected);
});

test('retention cap trims the oldest bars and their ticks', () => {
  const s = new BarStore({ maxBars: 100 });
  s.setHistory(hist(100));
  for (let i = 100; i < 115; i++) s.upsertBar(bar(i));
  assert.ok(s.length <= 110);
  assert.equal(s.series.time[s.length - 1], T0 + 114 * 60);
  assert.ok(s.stats.trimmed > 0);
});

test('ticks are retained per bucket in order, for the newest buckets only', () => {
  const s = new BarStore({ tickBuckets: 2 });
  for (let m = 0; m < 4; m++) {
    for (const k of [30, 10, 20]) s.applyTick({ time: T0 + m * 60 + k, price: 100 + k, receivedAt: (T0 + m * 60 + k) * 1000 });
  }
  assert.equal(s.ticksOf(T0), undefined);
  const last = s.ticksOf(T0 + 180)!;
  assert.deepEqual(last.price, [110, 120, 130]);
});

// ---------- relay sequence numbers ----------

const tk = (sec: number, price: number, seq: number) => ({ time: T0 + sec, price, seq, receivedAt: (T0 + sec) * 1000 });

test('seq: a repeated sequence number is a duplicate', () => {
  const s = new BarStore();
  s.applyTick({ ...tk(1, 100, 41), volume: 1 });
  const r = s.applyTick({ ...tk(1, 100, 41), volume: 1 });
  assert.equal(r.status, 'duplicate');
  assert.equal(s.series.volume[0], 1);
});

test('seq: two real trades at the same price in the same second are both counted', () => {
  // Twelve Data floors timestamps to the minute: time+price cannot tell these apart.
  const s = new BarStore();
  s.applyTick({ time: T0, price: 100, volume: 1, seq: 1 });
  const r = s.applyTick({ time: T0, price: 100, volume: 1, seq: 2 });
  assert.notEqual(r.status, 'duplicate');
  assert.equal(s.series.volume[0], 2);
  // without seq the same pair is (correctly, for that key) collapsed: the reason seq exists
  const t = new BarStore();
  t.applyTick({ time: T0, price: 100, volume: 1 });
  assert.equal(t.applyTick({ time: T0, price: 100, volume: 1 }).status, 'duplicate');
});

test('seq: a jump means messages were dropped: bars flagged, dropped gap reported', () => {
  const s = new BarStore();
  s.applyTick(tk(5, 100, 10));
  s.applyTick(tk(30, 101, 11));
  const r = s.applyTick(tk(60 + 20, 102, 15)); // 12, 13, 14 lost
  assert.deepEqual(r.dropped, { from: T0, to: T0 + 120, bars: 2, reason: 'dropped', missing: 3 });
  assert.ok(s.series.flags[0] & Provenance.dropped);
  assert.ok(s.series.flags[1] & Provenance.dropped);
  assert.equal(s.stats.seqJumps, 1);
});

test('seq: a late (lower, unseen) message is applied, not a jump', () => {
  const s = new BarStore();
  s.applyTick(tk(5, 100, 10));
  s.applyTick(tk(10, 100, 12)); // jump of 1 (11 missing)
  const late = s.applyTick(tk(7, 99, 11));
  assert.equal(late.status, 'applied');
  assert.equal(late.dropped, undefined);
  assert.equal(s.series.low[0], 99);
});

test('seq: relay restart (huge forward jump) is reported with an unknown count', () => {
  const s = new BarStore();
  s.applyTick(tk(5, 100, 1_765_600_000_000_000));
  const r = s.applyTick(tk(10, 100, 1_765_600_900_000_000));
  assert.equal(r.dropped?.missing, null);
});

test('seq: backfill clears the dropped flag (confirmed as backfill, or corrected if it differs)', () => {
  const s = new BarStore();
  s.applyTick(tk(5, 100, 1));
  s.applyTick(tk(65, 101, 5));
  s.applyTick(tk(125, 102, 6)); // bar 0 and 1 flagged dropped, bar 2 not
  const same = s.series.bar(0);
  const r0 = s.upsertBar(same, 'backfill');
  assert.equal(r0.status, 'applied');
  assert.equal(s.series.flags[0], Provenance.backfill);
  const r1 = s.upsertBar({ ...s.series.bar(1), high: 105 }, 'backfill');
  assert.equal(r1.correction?.kind, 'replaced');
  assert.equal(s.series.flags[1] & Provenance.dropped, 0);
  assert.ok(s.series.flags[1] & Provenance.corrected);
});

test('late tick for a closed tick-built bucket: open/close are final, only the range widens', () => {
  const s = new BarStore();
  s.applyTick(tk(5, 100, 1));
  s.applyTick(tk(50, 101, 2));
  s.applyTick(tk(65, 102, 3)); // bucket 0 is now closed
  const r = s.applyTick({ time: T0 + 30, price: 104, receivedAt: (T0 + 70) * 1000, seq: 4 });
  assert.equal(r.correction?.kind, 'late-tick');
  assert.deepEqual(s.series.bar(0), { time: T0, open: 100, high: 104, low: 100, close: 101, volume: 0 });
});

test('seq: reordered messages heal the jump they caused (nothing was lost)', () => {
  const s = new BarStore();
  s.applyTick(tk(1, 100, 1));
  const j = s.applyTick(tk(4, 100.4, 4)); // 2 and 3 not here yet
  assert.equal(j.dropped?.missing, 2);
  assert.ok(s.series.flags[0] & Provenance.dropped);
  assert.equal(s.applyTick(tk(2, 100.2, 2)).healed, undefined, 'one still missing');
  const h = s.applyTick(tk(3, 100.3, 3));
  assert.ok(h.healed);
  assert.equal(s.series.flags[0] & Provenance.dropped, 0);
  assert.equal(s.series.close[0], 100.4, 'close is still the newest by receive time');
  assert.equal(s.stats.seqHealed, 1);
});

test('older bucket: a tick reordered in transit (received before the next bucket began) moves the close; a provider-late one cannot', () => {
  const st = new BarStore({ baseSeconds: 60 });
  const T = 1_800_000_000 - (1_800_000_000 % 60);
  st.applyTick({ time: T + 10, price: 100, receivedAt: (T + 10) * 1000, seq: 1 });
  st.applyTick({ time: T + 50, price: 101, receivedAt: (T + 50) * 1000, seq: 2 });
  // seq 3 (T+59, the minute's real last trade) is overtaken by seq 4, the next minute's first
  st.applyTick({ time: T + 60, price: 103, receivedAt: (T + 60) * 1000, seq: 4 });
  const r = st.applyTick({ time: T + 59, price: 102, receivedAt: (T + 59) * 1000, seq: 3 });
  assert.equal(st.series.bar(0).close, 102, 'transit reorder: receive order proves it was last');
  assert.equal(r.correction?.kind, 'late-tick');
  // a trade the provider delivers late is stamped with a receive time after the next minute began
  st.applyTick({ time: T + 30, price: 99, receivedAt: (T + 61) * 1000, seq: 5 });
  const b = st.series.bar(0);
  assert.equal(b.close, 102, 'close stays final');
  assert.equal(b.low, 99, 'range still widens');
});
