import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChartModel } from '../model.ts';
import type { ModelEvent } from '../model.ts';
import type { DrawOp } from '../types.ts';

// These tests run the whole chart minus the screen in plain Node: the portability claim.

const T0 = 1_765_584_000; // 00:00 UTC, divisible by 3600
const hist = (n: number) =>
  Array.from({ length: n }, (_, i) => {
    const o = 100 + Math.sin(i / 7) * 3;
    const c = o + Math.cos(i / 3);
    return { time: T0 + i * 60, open: o, high: Math.max(o, c) + 0.5, low: Math.min(o, c) - 0.5, close: c };
  });

const make = () => {
  const events: ModelEvent[] = [];
  const m = new ChartModel({ timeZone: 'UTC', locale: 'en-GB' }, (e) => events.push(e));
  m.setSize(800, 400);
  return { m, events };
};

const countRects = (ops: DrawOp[], style: string) =>
  ops.filter((o) => o.op === 'rects' && o.style === style).reduce((n, o) => n + (o as { xywh: number[] }).xywh.length / 4, 0);

test('scene contains only the visible bars, however much history is loaded', () => {
  const { m } = make();
  m.setHistory(hist(20_000));
  const sc = m.scene();
  const candles = countRects(sc.base, 'up') + countRects(sc.base, 'down');
  const st = m.getState();
  assert.ok(candles > 50 && candles < 200, `drew ${candles}`);
  assert.equal(st.baseBars, 20_000);
  assert.ok(st.visible.bars < 200);
});

test('follows live: new bars keep the newest bar on screen; scrolled away, the view stays put', () => {
  const { m } = make();
  m.setHistory(hist(500));
  m.scene();
  const r0 = m.viewport.time.rightSlot;
  m.pushTick({ time: T0 + 500 * 60 + 5, price: 101 });
  assert.equal(m.viewport.time.rightSlot, r0 + 1);
  m.pan(400); // look into the past
  assert.equal(m.viewport.followLive, false);
  const r1 = m.viewport.time.rightSlot;
  m.pushTick({ time: T0 + 501 * 60 + 5, price: 101 });
  assert.equal(m.viewport.time.rightSlot, r1, 'no jump while reading history');
  m.scrollToLive();
  assert.equal(m.viewport.followLive, true);
});

test('timeframe switch keeps candle size and stays live; derived bars agree with base', () => {
  const { m } = make();
  m.setHistory(hist(600));
  const spacing = m.viewport.time.barSpacing;
  m.setTimeframe('5m');
  assert.equal(m.viewport.time.barSpacing, spacing);
  assert.equal(m.getState().bars, 120);
  const s5 = m.series('5m');
  const s1 = m.series('1m');
  assert.equal(s5.high[3], Math.max(...s1.high.slice(15, 20)));
  m.setTimeframe('1h');
  assert.equal(m.getState().bars, 10);
  assert.equal(m.viewport.followLive, true);
});

test('resize keeps the right edge; price axis never shrinks (no layout jump)', () => {
  const { m } = make();
  m.setHistory(hist(300));
  const w0 = m.layout.priceAxis.w;
  const right = m.viewport.time.rightSlot;
  m.setSize(500, 300);
  assert.equal(m.viewport.time.rightSlot, right);
  m.pushTick({ time: T0 + 300 * 60, price: 99_999.99 });
  const w1 = m.layout.priceAxis.w;
  assert.ok(w1 >= w0);
  m.pushTick({ time: T0 + 300 * 60 + 1, price: 100 });
  assert.equal(m.layout.priceAxis.w, w1);
});

test('events: gap, correction, error, crosshair', () => {
  const { m, events } = make();
  m.setHistory(hist(100));
  m.pushBar({ time: T0 + 103 * 60, open: 1, high: 2, low: 0.5, close: 1.5 });
  m.pushBar({ time: T0 + 101 * 60, open: 1, high: 2, low: 0.5, close: 1.5 });
  m.pushBar({ time: T0 + 102 * 60, open: 1, high: 0, low: 0.5, close: 1.5 });
  m.scene();
  m.setPointer({ x: 400, y: 100 });
  m.setPointer(null);
  const types = events.map((e) => e.type);
  assert.ok(types.includes('gap'));
  assert.ok(types.includes('correction'));
  assert.ok(types.includes('error'));
  const ch = events.filter((e) => e.type === 'crosshair');
  assert.ok(ch.length === 2 && ch[0].data && ch[1].data === null);
});

test('hovering a corrected bar explains what changed', () => {
  const { m } = make();
  m.setHistory(hist(100));
  m.pushBar({ ...hist(100)[90], close: hist(100)[90].close + 0.25 });
  assert.match(m.provenanceOf(90) ?? '', /^Corrected · replaced by provider · close/);
});

test('integrity lane draws gaps and corrected bars; no lane when disabled', () => {
  const { m } = make();
  const h = hist(200).filter((_, i) => i < 180 || i > 185);
  m.setHistory(h);
  m.pushBar({ ...h[170], close: h[170].close + 0.1 });
  const sc = m.scene();
  assert.ok(countRects(sc.base, 'laneGap') >= 1);
  assert.equal(countRects(sc.base, 'laneCorrected'), 1);
  assert.ok(countRects(sc.base, 'gapFill') >= 1, 'gap shaded in the plot');
  m.setFeatures({ integrityLane: false });
  assert.equal(countRects(m.scene().base, 'laneGap'), 0);
});

test('scene is plain data (serialisable): what a non-browser painter receives', () => {
  const { m } = make();
  m.setHistory(hist(100));
  const sc = m.scene();
  const round = JSON.parse(JSON.stringify(sc));
  assert.equal(round.base.length, sc.base.length);
});

test('integrity lane: runs merge into solid bands, and a corrected bar breaks the run', () => {
  const { m } = make();
  m.setHistory(hist(400));
  const before = countRects(m.scene().base, 'laneOriginal');
  assert.equal(before, 1, 'all-original visible range is one band, not one dash per bar');
  const b = hist(400)[390];
  m.pushBar({ ...b, high: b.high + 1 });
  const sc = m.scene().base;
  assert.equal(countRects(sc, 'laneCorrected'), 1);
  assert.equal(countRects(sc, 'laneOriginal'), 2, 'band split around the corrected bar');
  assert.ok(sc.some((o) => o.op === 'text' && o.text === 'DATA'), 'lane is labelled in the axis gutter');
});

test('change flash: a corrected bar is highlighted on the overlay, then fades out without a clock in core', () => {
  const { m } = make();
  m.setHistory(hist(400));
  m.scene();
  assert.equal(m.flashing, false, 'loading history does not flash');
  const b = hist(400)[395];
  m.pushBar({ ...b, close: b.close + 0.2, high: Math.max(b.high, b.close + 0.2) });
  assert.equal(m.flashing, true);
  const flash = (ops: DrawOp[]) => ops.filter((o) => o.op === 'rects' && o.style === 'laneCorrected');
  const a0 = (flash(m.scene().overlay)[0] as { alpha: number }).alpha;
  assert.ok(m.stepFlashes(700));
  const a1 = (flash(m.scene().overlay)[0] as { alpha: number }).alpha;
  assert.ok(a1 < a0, 'fades');
  assert.equal(m.stepFlashes(800), false, 'gone after FLASH_MS');
  assert.equal(flash(m.scene().overlay).length, 0);
});

test('price axis: a tick label under the last-price label is hidden', () => {
  const { m } = make();
  m.setHistory(hist(400));
  const sc = m.scene();
  const lab = sc.base.find((o) => o.op === 'label' && (o.bg === 'up' || o.bg === 'down')) as { y: number; h: number };
  const ly = lab.y + lab.h / 2;
  const axisX = sc.layout.priceAxis.x + 8;
  const ticks = sc.base.filter((o) => o.op === 'text' && o.x === axisX && o.text !== 'DATA') as { y: number }[];
  assert.ok(ticks.length > 3);
  for (const t of ticks) assert.ok(Math.abs(t.y - ly) >= 20, `tick at ${t.y} collides with last price at ${ly}`);
});

test('empty chart draws no time labels until data arrives', () => {
  const { m } = make();
  const sc = m.scene();
  const ta = sc.layout.timeAxis;
  const labels = sc.base.filter((o) => o.op === 'text' && o.y === ta.y + ta.h / 2 && o.x < ta.w);
  assert.equal(labels.length, 0);
});

test('describe(): a text alternative with label, timeframe, last price, move and gaps', () => {
  const m = new ChartModel({ timeZone: 'UTC', locale: 'en-GB' });
  assert.match(m.describe('BTC/USD'), /^BTC\/USD candlestick chart, 1m candles, no data yet\./);
  const T = 1_765_600_000 - (1_765_600_000 % 60);
  m.setHistory([
    { time: T, open: 100, high: 101, low: 99, close: 100 },
    { time: T + 60, open: 100, high: 102, low: 100, close: 101 },
    { time: T + 600, open: 101, high: 101, low: 99, close: 99.99 },
  ]);
  const d = m.describe('BTC/USD');
  assert.match(d, /1m candles\. Last 99\.99, down 1\.00% on the previous candle/);
  assert.match(d, /1 gap in the data\./);
  assert.match(d, /Arrow keys pan/);
  m.setTimeframe('5m');
  assert.match(m.describe(), /^Candlestick chart, 5m candles\./);
});
