import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLayout, buildOverlay, type LegendSpan } from '../scene.ts';
import { Formatter } from '../format.ts';

test('legend wraps at the plot edge and never splits a label from its value', () => {
  const m = { charWidth: 7, fontSize: 11 };
  const layout = computeLayout(390, 700, m, 9, true); // a phone
  const pair = (k: string, v: string): LegendSpan[] => [{ text: k, style: 'text2', glue: true }, { text: v, style: 'text' }];
  const legend: LegendSpan[][] = [[...pair('O', '48,265.58'), ...pair('H', '48,265.58'), ...pair('L', '48,265.58'), ...pair('C', '48,265.58'), { text: '▲ +0.01%', style: 'up' }],
    [{ text: 'Incomplete · feed messages lost in transit, backfill pending', style: 'down' }]];
  const ops = buildOverlay({ layout, hit: null, fmt: new Formatter('UTC'), decimals: 2, metrics: m, legend, scaleReady: true });
  const texts = ops.filter((o) => o.op === 'text') as { x: number; y: number; text: string }[];
  for (const t of texts) assert.ok(t.x + t.text.length * m.charWidth <= layout.plot.w - 8, `"${t.text}" stays inside the plot`);
  for (const k of ['O', 'H', 'L', 'C']) {
    const i = texts.findIndex((t) => t.text === k);
    assert.equal(texts[i].y, texts[i + 1].y, `${k} sits on the same row as its value`);
  }
  assert.ok(new Set(texts.map((t) => t.y)).size >= 3, 'OHLC wrapped onto a second row');
  assert.ok(texts.at(-1)!.text.endsWith('…'), 'an over-long note is truncated');
});
