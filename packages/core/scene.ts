import { priceToY, niceTicks } from './pricescale.ts';
import type { AutoscaleResult } from './pricescale.ts';
import { slotToX, xToSlot } from './timescale.ts';
import { timeTicks } from './format.ts';
import type { Formatter } from './format.ts';
import type { Series } from './series.ts';
import type { Viewport } from './viewport.ts';
import type { Hit } from './hit.ts';
import { Provenance } from './types.ts';
import type { DrawOp, FontMetrics, Layout, StyleToken } from './types.ts';

export const TIME_AXIS_HEIGHT = 24;
export const LANE_HEIGHT = 8;

/**
 * Where everything goes. The price-axis width only depends on `priceChars`, which the model
 * only ever grows, so a price gaining a digit never shifts the plot (no layout jumps).
 */
export function computeLayout(width: number, height: number, m: FontMetrics, priceChars: number, lane: boolean): Layout {
  const paw = Math.ceil(Math.max(56, priceChars * m.charWidth + 20));
  const laneH = lane ? LANE_HEIGHT : 0;
  const pw = Math.max(0, width - paw);
  const ph = Math.max(0, height - TIME_AXIS_HEIGHT - laneH);
  return {
    width,
    height,
    plot: { x: 0, y: 0, w: pw, h: ph },
    priceAxis: { x: pw, y: 0, w: paw, h: ph },
    lane: lane ? { x: 0, y: ph, w: pw, h: laneH } : null,
    timeAxis: { x: 0, y: ph + laneH, w: pw, h: TIME_AXIS_HEIGHT },
  };
}

export interface TickPath {
  /** receive or event times in ms, in order */
  at: readonly number[];
  price: readonly number[];
}

export interface BaseInput {
  layout: Layout;
  viewport: Viewport;
  tfSeconds: number;
  series: Series;
  /** index range [from, to) of bars in view (already includes one extra each side) */
  from: number;
  to: number;
  scale: AutoscaleResult | null;
  ema: readonly number[] | null;
  fmt: Formatter;
  decimals: number;
  metrics: FontMetrics;
  /** tick path of a bucket for the intrabar trail; undefined if not retained */
  ticksOf?: (bucketTime: number) => TickPath | undefined;
}

/**
 * Build the base layer for the visible range only. Cost is O(visible bars), independent of
 * how much history is loaded.
 */
export function buildBase(p: BaseInput): DrawOp[] {
  const { layout: L, viewport: v, series: s, tfSeconds: tf, fmt } = p;
  const W = L.plot.w;
  const H = L.plot.h;
  const ops: DrawOp[] = [];
  ops.push({ op: 'rects', style: 'surface', xywh: [0, 0, L.width, L.height] });
  if (W <= 0 || H <= 0) return ops;

  const sp = v.time.barSpacing;
  const ps = p.scale?.scale ?? null;
  const X = (slot: number) => slotToX(slot, v.time, W);
  const Y = (price: number) => priceToY(price, ps!, 0, H);

  // --- grid: time ---
  const leftTime = xToSlot(0, v.time, W) * tf;
  const rightTime = v.time.rightSlot * tf;
  const off = fmt.offsetSeconds(rightTime);
  const tt = timeTicks(leftTime, rightTime, tf, sp, off);
  const vgrid: number[] = [];
  for (const t of tt.ticks) {
    const x = Math.round(X(t / tf)) + 0.5;
    vgrid.push(x, 0, x, H);
  }
  // --- grid: price ---
  const hgrid: number[] = [];
  const pt = ps ? niceTicks(ps, H) : null;
  if (pt) {
    for (const val of pt.ticks) {
      const y = Math.round(Y(val)) + 0.5;
      if (y < 0 || y > H) continue;
      hgrid.push(0, y, W, y);
    }
  }
  ops.push({ op: 'segments', style: 'grid', width: 1, xy: vgrid });
  ops.push({ op: 'segments', style: 'grid', width: 1, xy: hgrid });

  ops.push({ op: 'clip', x: 0, y: 0, w: W, h: H });
  if (ps && s.length && p.to > p.from) {
    // --- explicit gaps: empty slots between bars are shaded, never filled with fake candles ---
    const gapRects: number[] = [];
    for (let i = Math.max(1, p.from); i < p.to; i++) {
      const a = s.time[i - 1] / tf;
      const b = s.time[i] / tf;
      if (b - a > 1) {
        const x0 = X(a + 0.5);
        const x1 = X(b - 0.5);
        gapRects.push(x0, 0, x1 - x0, H);
      }
    }
    if (gapRects.length) ops.push({ op: 'rects', style: 'gapFill', xywh: gapRects });

    // --- candles ---
    let bodyW = sp >= 3 ? Math.max(1, Math.round(sp * 0.72)) : 1;
    if (bodyW > 2 && bodyW % 2 === 0) bodyW -= 1;
    const half = (bodyW - 1) / 2;
    const upBodies: number[] = [];
    const downBodies: number[] = [];
    const upWicks: number[] = [];
    const downWicks: number[] = [];
    const clipMarks: number[] = [];
    for (let i = p.from; i < p.to; i++) {
      const cx = Math.round(X(s.time[i] / tf));
      const o = s.open[i];
      const c = s.close[i];
      const up = c >= o;
      const yo = Y(o);
      const yc = Y(c);
      let yh = Y(s.high[i]);
      let yl = Y(s.low[i]);
      if (yh < 0) {
        yh = 0;
        clipMarks.push(cx - 3, 7, cx + 0.5, 3, cx + 0.5, 3, cx + 4, 7);
      }
      if (yl > H) {
        yl = H;
        clipMarks.push(cx - 3, H - 7, cx + 0.5, H - 3, cx + 0.5, H - 3, cx + 4, H - 7);
      }
      (up ? upWicks : downWicks).push(cx + 0.5, Math.round(yh), cx + 0.5, Math.round(yl));
      if (bodyW >= 2) {
        const top = Math.round(Math.min(yo, yc));
        const h = Math.max(1, Math.round(Math.max(yo, yc)) - top);
        (up ? upBodies : downBodies).push(cx - half, top, bodyW, h);
      }
    }
    ops.push({ op: 'segments', style: 'up', width: 1, xy: upWicks });
    ops.push({ op: 'segments', style: 'down', width: 1, xy: downWicks });
    ops.push({ op: 'rects', style: 'up', xywh: upBodies });
    ops.push({ op: 'rects', style: 'down', xywh: downBodies });
    if (clipMarks.length) ops.push({ op: 'segments', style: 'text', width: 1.5, xy: clipMarks });

    // --- intrabar tick trail: the real path inside each candle ---
    if (p.ticksOf && sp >= 5) {
      const pts: number[] = [];
      const span = sp * 0.42;
      for (let i = p.from; i < p.to; i++) {
        const tp = p.ticksOf(s.time[i]);
        if (!tp || tp.at.length < 2) continue;
        const cx = X(s.time[i] / tf);
        const t0 = s.time[i] * 1000;
        const dur = tf * 1000;
        for (let k = 0; k < tp.at.length; k++) {
          const f = Math.min(1, Math.max(0, (tp.at[k] - t0) / dur));
          pts.push(cx - span + f * 2 * span, Y(tp.price[k]));
        }
        pts.push(NaN, NaN);
      }
      if (pts.length) ops.push({ op: 'polyline', style: 'trail', width: 1, alpha: 0.9, xy: pts });
    }

    // --- EMA ---
    if (p.ema) {
      const pts: number[] = [];
      let prevSlot = NaN;
      for (let i = p.from; i < p.to; i++) {
        const val = p.ema[i];
        const slot = s.time[i] / tf;
        if (!Number.isFinite(val) || slot - prevSlot > 1) pts.push(NaN, NaN);
        if (Number.isFinite(val)) pts.push(X(slot), Y(val));
        prevSlot = slot;
      }
      ops.push({ op: 'polyline', style: 'accent', width: 1.5, xy: pts });
    }

    // --- last price line ---
    const n = s.length - 1;
    const last = s.close[n];
    const ly = Math.round(Y(last)) + 0.5;
    if (ly >= 0 && ly <= H) {
      ops.push({
        op: 'segments',
        style: last >= s.open[n] ? 'up' : 'down',
        width: 1,
        dash: [2, 3],
        alpha: 0.8,
        xy: [0, ly, W, ly],
      });
    }
  }
  ops.push({ op: 'unclip' });

  // --- data-integrity lane ---
  if (L.lane && s.length && p.to > p.from) {
    const lane = L.lane;
    const w = Math.max(1, sp > 4 ? sp - 1 : sp);
    const y = lane.y + 2;
    const h = lane.h - 3;
    const buckets: Partial<Record<StyleToken, number[]>> = {};
    const add = (style: StyleToken, x: number, ww: number, yy = y, hh = h) => {
      (buckets[style] ??= []).push(x, yy, ww, hh);
    };
    for (let i = p.from; i < p.to; i++) {
      const slot = s.time[i] / tf;
      const cx = X(slot);
      if (i > 0) {
        const prev = s.time[i - 1] / tf;
        if (slot - prev > 1) {
          const x0 = X(prev + 0.5);
          add('laneGap', x0, X(slot - 0.5) - x0);
        }
      }
      const f = s.flags[i];
      const style: StyleToken =
        f & Provenance.dropped
          ? 'laneDropped'
          : f & Provenance.corrected
          ? 'laneCorrected'
          : f & Provenance.backfill
            ? 'laneBackfill'
            : f & Provenance.partial
              ? 'laneGap'
              : 'laneOriginal';
      if (style === 'laneGap') add(style, cx - w / 2, w, y + h / 2, h / 2);
      else add(style, cx - w / 2, w);
    }
    for (const [style, xywh] of Object.entries(buckets)) ops.push({ op: 'rects', style: style as StyleToken, xywh: xywh! });
  }

  // --- axes ---
  const pa = L.priceAxis;
  const ta = L.timeAxis;
  ops.push({ op: 'segments', style: 'border', width: 1, xy: [pa.x + 0.5, 0, pa.x + 0.5, L.height, 0, H + 0.5, L.width, H + 0.5] });
  if (pt && ps) {
    for (const val of pt.ticks) {
      const y = Y(val);
      if (y < 8 || y > H - 8) continue;
      ops.push({ op: 'text', style: 'text3', font: 'axis', x: pa.x + 8, y, text: fmt.price(val, Math.max(pt.decimals, 0)), align: 'left', baseline: 'middle' });
    }
  }
  for (const t of tt.ticks) {
    const x = X(t / tf);
    if (x < 20 || x > W - 20) continue;
    const local = t + off;
    const label = local % 86400 === 0 ? fmt.dayMonth(t) : fmt.hm(t);
    ops.push({ op: 'text', style: 'text3', font: 'axis', x, y: ta.y + ta.h / 2, text: label, align: 'center', baseline: 'middle' });
  }
  ops.push({ op: 'text', style: 'text3', font: 'axis', x: pa.x + pa.w / 2, y: ta.y + ta.h / 2, text: fmt.zoneLabel(rightTime), align: 'center', baseline: 'middle' });

  if (ps && s.length) {
    const n = s.length - 1;
    const last = s.close[n];
    const y = Y(last);
    if (y >= -10 && y <= H + 10) {
      const ly = Math.min(H - 10, Math.max(10, y));
      ops.push({ op: 'label', bg: last >= s.open[n] ? 'up' : 'down', style: 'bg', font: 'label', x: pa.x, y: ly - 10, w: pa.w, h: 20, text: fmt.price(last, p.decimals), align: 'left' });
    }
    if (p.scale?.clippedHigh) {
      ops.push({ op: 'label', bg: 'surface2', style: 'text2', font: 'label', x: pa.x, y: 0, w: pa.w, h: 18, text: '↑' + fmt.price(p.scale.dataMax, p.decimals), align: 'left' });
    }
    if (p.scale?.clippedLow) {
      ops.push({ op: 'label', bg: 'surface2', style: 'text2', font: 'label', x: pa.x, y: H - 18, w: pa.w, h: 18, text: '↓' + fmt.price(p.scale.dataMin, p.decimals), align: 'left' });
    }
  }
  return ops;
}

export interface LegendSpan {
  text: string;
  style: StyleToken;
  /** keep on the same row as the next span (a label and its value never split) */
  glue?: boolean;
}

export interface OverlayInput {
  layout: Layout;
  hit: Hit | null;
  fmt: Formatter;
  decimals: number;
  metrics: FontMetrics;
  legend: LegendSpan[][];
  scaleReady: boolean;
}

/** Crosshair + legend. Rebuilt on pointer move without touching the base layer. */
export function buildOverlay(p: OverlayInput): DrawOp[] {
  const { layout: L, hit, fmt, metrics: m } = p;
  const ops: DrawOp[] = [];
  const W = L.plot.w;
  const H = L.plot.h;
  if (hit && p.scaleReady && hit.x >= 0 && hit.x <= W) {
    const x = Math.round(hit.x) + 0.5;
    const y = Math.round(hit.y) + 0.5;
    const bottom = L.lane ? L.lane.y + L.lane.h : H;
    ops.push({ op: 'segments', style: 'crosshair', width: 1, dash: [3, 3], xy: [x, 0, x, bottom, 0, y, W, y] });
    if (hit.y >= 0 && hit.y <= H && Number.isFinite(hit.price)) {
      ops.push({ op: 'label', bg: 'surface2', style: 'text', font: 'label', x: L.priceAxis.x, y: Math.min(H - 20, Math.max(0, hit.y - 10)), w: L.priceAxis.w, h: 20, text: fmt.price(hit.price, p.decimals), align: 'left' });
    }
    const t = fmt.full(hit.time);
    const tw = t.length * m.charWidth + 16;
    const tx = Math.min(W - tw, Math.max(0, hit.x - tw / 2));
    ops.push({ op: 'label', bg: 'surface2', style: 'text', font: 'label', x: tx, y: L.timeAxis.y + 2, w: tw, h: L.timeAxis.h - 4, text: t, align: 'center' });
  }

  // legend, top-left; spans wrap to a new row instead of running under the price axis
  const lineH = 18;
  const right = W - 8;
  let maxW = 0;
  let row = 0;
  const textOps: DrawOp[] = [];
  p.legend.forEach((line, k) => {
    if (k > 0) row++;
    let x = 10;
    const maxChars = Math.max(4, Math.floor((right - 10) / m.charWidth));
    line.forEach((span, j) => {
      const text = span.text.length > maxChars ? span.text.slice(0, maxChars - 1) + '…' : span.text;
      const w = text.length * m.charWidth;
      const next = span.glue && line[j + 1] ? (line[j + 1].text.length + 1) * m.charWidth : 0;
      if (x > 10 && x + w + next > right) {
        row++;
        x = 10;
      }
      const y = 10 + row * lineH + lineH / 2;
      textOps.push({ op: 'text', style: span.style, font: 'legend', x, y, text, align: 'left', baseline: 'middle' });
      x += w + m.charWidth;
      maxW = Math.max(maxW, x);
    });
  });
  if (textOps.length) {
    ops.push({ op: 'rects', style: 'surface', alpha: 0.82, xywh: [4, 6, Math.min(W - 8, maxW), (row + 1) * lineH + 8] });
    ops.push(...textOps);
  }
  return ops;
}
