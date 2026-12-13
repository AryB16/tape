import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slotToX, xToSlot, zoomAt, pan, clampToData, visibleSlots, inertiaStep } from '../timescale.ts';
import { autoscale, niceTicks, niceStep, priceToY, yToPrice, quantile, priceDecimals } from '../pricescale.ts';
import { Series } from '../series.ts';
import { timeTicks, Formatter } from '../format.ts';

test('slot ↔ x round-trips', () => {
  const ts = { barSpacing: 7, rightSlot: 1000.3 };
  for (const x of [0, 13.5, 400, 799]) assert.ok(Math.abs(slotToX(xToSlot(x, ts, 800), ts, 800) - x) < 1e-9);
});

test('zoom keeps the slot under the anchor fixed', () => {
  const ts = { barSpacing: 8, rightSlot: 500 };
  const anchor = 321;
  const before = xToSlot(anchor, ts, 800);
  for (const f of [1.25, 0.8, 3, 0.1]) {
    const z = zoomAt(ts, f, anchor, 800);
    assert.ok(Math.abs(xToSlot(anchor, z, 800) - before) < 1e-9);
  }
});

test('zoom respects spacing limits', () => {
  const z = zoomAt({ barSpacing: 8, rightSlot: 0 }, 1000, 100, 800, { min: 2, max: 50 });
  assert.equal(z.barSpacing, 50);
});

test('pan moves by dx/spacing slots; clamp keeps data on screen', () => {
  const p = pan({ barSpacing: 10, rightSlot: 100 }, 50);
  assert.equal(p.rightSlot, 95);
  const far = clampToData({ barSpacing: 10, rightSlot: -1e6 }, 800, 0, 99);
  assert.ok(far.rightSlot >= 2);
  const future = clampToData({ barSpacing: 10, rightSlot: 1e6 }, 800, 0, 99);
  const { from } = visibleSlots(future, 800);
  assert.ok(from <= 99, 'last bar still visible');
});

test('inertia distance is frame-rate independent', () => {
  const run = (dt: number) => {
    let v = 2;
    let x = 0;
    for (let t = 0; t < 3000; t += dt) {
      const s = inertiaStep(v, dt);
      x += s.dx;
      v = s.velocity;
    }
    return x;
  };
  assert.ok(Math.abs(run(16.67) - run(8.33)) < 2);
});

test('price ↔ y round-trips', () => {
  const ps = { min: 100, max: 200 };
  assert.equal(priceToY(200, ps, 0, 400), 0);
  assert.equal(priceToY(100, ps, 0, 400), 400);
  assert.ok(Math.abs(yToPrice(priceToY(137.5, ps, 0, 400), ps, 0, 400) - 137.5) < 1e-9);
});

test('nice steps are 1/2/2.5/5 × 10^k', () => {
  assert.equal(niceStep(0.7), 1);
  assert.equal(niceStep(1.7), 2);
  assert.equal(niceStep(2.3), 2.5);
  assert.equal(niceStep(37), 50);
  assert.equal(niceStep(0.0031), 0.005);
  const t = niceTicks({ min: 47_501.3, max: 47_612.9 }, 480);
  assert.ok(t.ticks.length >= 4 && t.ticks.length <= 11);
  for (let i = 1; i < t.ticks.length; i++) assert.ok(Math.abs(t.ticks[i] - t.ticks[i - 1] - t.step) < 1e-6);
});

const series = (rows: [number, number, number, number][]) => {
  const s = new Series();
  rows.forEach(([o, h, l, c], i) => s.push(i * 60, o, h, l, c, 0, 0));
  return s;
};

test('strict autoscale = min low … max high (plus padding)', () => {
  const s = series([[10, 12, 9, 11], [11, 13, 10, 12]]);
  const r = autoscale(s, 0, 2, [], { robust: false, padding: 0, k: 8 })!;
  assert.deepEqual(r.scale, { min: 9, max: 13 });
});

test('robust autoscale clips one bad-print wick and marks it; bodies are never clipped', () => {
  const rows: [number, number, number, number][] = [];
  for (let i = 0; i < 60; i++) rows.push([100 + i * 0.1, 100.5 + i * 0.1, 99.5 + i * 0.1, 100.2 + i * 0.1]);
  rows[30] = [103, 180, 102.5, 103.2]; // bad print
  const s = series(rows);
  const strict = autoscale(s, 0, 60, [], { robust: false, padding: 0, k: 8 })!;
  const robust = autoscale(s, 0, 60, [], { robust: true, padding: 0, k: 8 })!;
  assert.equal(strict.scale.max, 180);
  assert.ok(robust.scale.max < 120, `robust max ${robust.scale.max}`);
  assert.ok(robust.clippedHigh);
  assert.equal(robust.dataMax, 180, 'true value still reported');
  // a bad *close* is a body: it stays visible
  rows[30] = [103, 180, 102.5, 179];
  const body = autoscale(series(rows), 0, 60, [], { robust: true, padding: 0, k: 8 })!;
  assert.ok(body.scale.max >= 179);
});

test('robust autoscale leaves a normal trending range alone', () => {
  const rows: [number, number, number, number][] = [];
  for (let i = 0; i < 100; i++) rows.push([100 + i, 101.5 + i, 99.5 + i, 101 + i]);
  const s = series(rows);
  const r = autoscale(s, 0, 100, [], { robust: true, padding: 0, k: 8 })!;
  assert.equal(r.clippedHigh, false);
  assert.equal(r.clippedLow, false);
  assert.deepEqual(r.scale, { min: 99.5, max: 200.5 });
});

test('flat data does not divide by zero', () => {
  const r = autoscale(series([[5, 5, 5, 5]]), 0, 1)!;
  assert.ok(r.scale.max > r.scale.min);
});

test('quantile interpolates', () => {
  assert.equal(quantile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(quantile([0, 10], 0.25), 2.5);
});

test('time ticks are aligned to the time zone and spaced for labels', () => {
  const t0 = 1_765_584_000; // 2025-12-13 00:00 UTC
  const r = timeTicks(t0, t0 + 6 * 3600, 60, 2, 4 * 3600);
  assert.ok(r.interval >= 2700 / 60 * 60);
  for (const t of r.ticks) assert.equal((t + 4 * 3600) % r.interval, 0);
});

test('formatter: time zone offset and labels', () => {
  const f = new Formatter('Asia/Dubai', 'en-GB');
  const t = 1_765_584_000;
  assert.equal(f.offsetSeconds(t), 14_400);
  assert.equal(f.zoneLabel(t), 'UTC+4');
  assert.equal(f.hm(t), '04:00');
  assert.equal(f.price(-1234.5, 2), '−1,234.50');
});

test('price decimals keep four significant digits for small prices', () => {
  assert.equal(priceDecimals(48_000), 2);
  assert.equal(priceDecimals(150.25), 2);
  assert.equal(priceDecimals(99.99), 2); // a stock stays at cents
  assert.equal(priceDecimals(1.0842), 4); // FX
  assert.equal(priceDecimals(0.5), 4);
  assert.equal(priceDecimals(0.0042), 6);
  assert.equal(priceDecimals(0.00001234), 8);
  assert.equal(priceDecimals(0), 2);
  assert.equal(priceDecimals(Number.NaN), 2);
});
