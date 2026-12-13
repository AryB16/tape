import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { sceneToSvg } from '../index.ts';
import { fixtureModel } from './fixture.ts';

// Golden snapshots: a fixed dataset must produce byte-identical SVG. Regenerate on purpose
// with UPDATE_GOLDEN=1 npm test, and review the diff like code.
const golden = (name: string, svg: string) => {
  const file = new URL(`./golden/${name}.svg`, import.meta.url);
  if (process.env.UPDATE_GOLDEN || !existsSync(file)) writeFileSync(file, svg);
  assert.equal(svg, readFileSync(file, 'utf8'), `${name}.svg changed; if intended, rerun with UPDATE_GOLDEN=1`);
};

test('svg: the same Scene the canvas paints renders to a stable SVG string in plain Node', () => {
  const svg = sceneToSvg(fixtureModel().scene());
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="480"'));
  assert.ok(!svg.includes('NaN') && !svg.includes('undefined'));
  assert.equal((svg.match(/<g/g) ?? []).length, (svg.match(/<\/g>/g) ?? []).length, 'groups balanced');
  for (const colour of ['#5AB8FF', '#F2B33D', '#FF5A6E']) assert.ok(svg.includes(colour), `lane shows ${colour}`);
  assert.ok(svg.includes('>DATA</text>'));
  assert.ok(svg.includes('↑'), 'clipped outlier wick is labelled on the axis');
  golden('chart', svg);
});

test('svg: overlay (crosshair + legend) and light theme', () => {
  const m = fixtureModel({ pointer: true });
  const svg = sceneToSvg(m.scene(), { theme: 'light' });
  assert.ok(svg.includes('stroke-dasharray="3 3"'), 'crosshair');
  assert.ok(/>O<\/text>/.test(svg), 'OHLC legend');
  golden('chart-crosshair-light', svg);
});

test('svg: output is deterministic across runs', () => {
  assert.equal(sceneToSvg(fixtureModel().scene()), sceneToSvg(fixtureModel().scene()));
});

test('svg: short plots (small embeds) keep only the OHLC legend line', () => {
  const legend = (w: number, h: number) =>
    fixtureModel({ width: w, height: h }).scene().overlay.filter((o) => o.op === 'text' && o.font === 'legend').map((o) => (o as { text: string }).text);
  assert.ok(legend(960, 480).includes('EMA 20'));
  assert.ok(legend(390, 700).includes('EMA 20'), 'a phone keeps the full legend');
  const small = legend(296, 200);
  assert.ok(small.includes('O') && small.includes('C'));
  assert.ok(!small.includes('EMA 20') && !small.includes('Path'));
});
