import { priceToY, niceTicks } from './pricescale.ts';
import type { AutoscaleResult } from './pricescale.ts';
import { slotToX, xToSlot } from './timescale.ts';
import { timeTicks } from './format.ts';
import type { Formatter } from './format.ts';
import type { Series } from './series.ts';
import type { Viewport } from './viewport.ts';
import type { Hit } from './hit.ts';
import { Provenance } from './types.ts';
import type { DrawOp, FontMetrics, Layout, LegendSpan, StyleToken } from './types.ts';

export const TIME_AXIS_HEIGHT = 24;
/** lane row: a 6px band with 3px of air above and below */
export const LANE_HEIGHT = 12;
const LANE_BAND = 6;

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
  // Runs of bars with the same provenance merge into one solid band, so the lane reads as a
  // status strip rather than a dashed line; a 1px break separates different statuses.
  if (L.lane && s.length && p.to > p.from) {
    const lane = L.lane;
    const y = lane.y + (lane.h - LANE_BAND) / 2;
    const brk = sp > 3 ? 1 : 0;
    const buckets: Partial<Record<StyleToken, number[]>> = {};
    let runStyle: StyleToken | null = null;
    let runFrom = 0;
    let runTo = 0;
    const flush = () => {
      if (runStyle === null) return;
      const x0 = X(runFrom - 0.5);
      const x1 = X(runTo + 0.5);
      (buckets[runStyle] ??= []).push(x0, y, Math.max(1, x1 - x0 - brk), LANE_BAND);
      runStyle = null;
    };
    const extend = (style: StyleToken, from: number, to: number) => {
      if (runStyle === style && from === runTo + 1) {
        runTo = to;
        return;
      }
      flush();
      runStyle = style;
      runFrom = from;
      runTo = to;
    };
    for (let i = p.from; i < p.to; i++) {
      const slot = s.time[i] / tf;
      if (i > 0) {
        const prev = s.time[i - 1] / tf;
        if (slot - prev > 1) extend('laneGap', prev + 1, slot - 1);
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
                ? 'lanePartial'
                : 'laneOriginal';
      extend(style, slot, slot);
    }
    flush();
    for (const [style, xywh] of Object.entries(buckets)) ops.push({ op: 'rects', style: style as StyleToken, xywh: xywh! });
    // row label in the price-axis gutter, so the strip reads as a feature with a name
    ops.push({ op: 'text', style: 'text3', font: 'tag', x: L.priceAxis.x + 8, y: lane.y + lane.h / 2, text: 'DATA', align: 'left', baseline: 'middle' });
  }

  // --- axes ---
  const pa = L.priceAxis;
  const ta = L.timeAxis;
  ops.push({ op: 'segments', style: 'border', width: 1, xy: [pa.x + 0.5, 0, pa.x + 0.5, L.height, 0, H + 0.5, L.width, H + 0.5] });
  // labels pinned to the price axis; a tick label under one of them is hidden, not overdrawn
  const pinned: number[] = [];
  if (ps && s.length) {
    const yl = Y(s.close[s.length - 1]);
    if (yl >= -10 && yl <= H + 10) pinned.push(Math.min(H - 10, Math.max(10, yl)));
    if (p.scale?.clippedHigh) pinned.push(9);
    if (p.scale?.clippedLow) pinned.push(H - 9);
  }
  if (pt && ps) {
    for (const val of pt.ticks) {
      const y = Y(val);
      if (y < 8 || y > H - 8) continue;
      if (pinned.some((py) => Math.abs(py - y) < 20)) continue;
      ops.push({ op: 'text', style: 'text3', font: 'axis', x: pa.x + 8, y, text: fmt.price(val, Math.max(pt.decimals, 0)), align: 'left', baseline: 'middle' });
    }
  }
  // no data yet: no time labels either (they would label an arbitrary span)
  for (const t of s.length ? tt.ticks : []) {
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

export type { LegendSpan };

export interface OverlayInput {
  layout: Layout;
  hit: Hit | null;
  fmt: Formatter;
  decimals: number;
  metrics: FontMetrics;
  scaleReady: boolean;
  /** recently changed bars, already mapped to x; k fades 1 → 0 */
  flashes?: readonly { x0: number; x1: number; style: StyleToken; k: number }[];
  /** what happened to the bar under the pointer, when the pointer is on the lane */
  laneTip?: string | null;
}

/** Crosshair, flashes, lane tip. Rebuilt on pointer move without touching the base layer. */
export function buildOverlay(p: OverlayInput): DrawOp[] {
  const { layout: L, hit, fmt, metrics: m } = p;
  const ops: DrawOp[] = [];
  const W = L.plot.w;
  const H = L.plot.h;
  // change flash: a tinted column over the candles plus a full-height lane block, so a fault's
  // effect is visible where it lands; fades out over about a second
  if (p.flashes?.length) {
    for (const f of p.flashes) {
      // at least 14px wide, so a single 1-minute bar is still easy to spot
      const pad = Math.max(0, (14 - (f.x1 - f.x0)) / 2);
      const x0 = Math.max(0, f.x0 - pad);
      const x1 = Math.min(W, f.x1 + pad);
      if (x1 <= x0) continue;
      ops.push({ op: 'rects', style: f.style, alpha: 0.24 * f.k, xywh: [x0, 0, x1 - x0, H] });
      if (L.lane) ops.push({ op: 'rects', style: f.style, alpha: f.k, xywh: [x0, L.lane.y, x1 - x0, L.lane.h] });
    }
  }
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

  if (p.laneTip && hit && L.lane) {
    const text = p.laneTip;
    const tw = Math.min(W - 8, text.length * m.charWidth + 16);
    const tx = Math.min(W - 4 - tw, Math.max(4, hit.x - tw / 2));
    ops.push({ op: 'label', bg: 'surface2', style: 'text', font: 'label', x: tx, y: L.lane.y - 28, w: tw, h: 22, text, align: 'center' });
  }

  return ops;
}

/**
 * The legend, top-left: the content as spans plus the same content laid out as draw ops.
 * Spans wrap to a new row instead of running under the price axis.
 */
export function buildLegend(p: { layout: Layout; metrics: FontMetrics; legend: LegendSpan[][] }): { lines: LegendSpan[][]; ops: DrawOp[] } {
  const L = p.layout;
  const m = p.metrics;
  const W = L.plot.w;
  const ops: DrawOp[] = [];
  const lineH = 18;
  const right = W - 8;
  let maxW = 0;
  let row = 0;
  const textOps: DrawOp[] = [];
  // short plots (small embeds, multi-chart grids) keep only the OHLC line: the chart is the point
  const compact = L.plot.h < 240;
  const lines = compact ? p.legend.slice(0, 1) : p.legend;
  lines.forEach((line, k) => {
    if (k > 0) row++;
    let x = 10;
    const maxChars = Math.max(4, Math.floor((right - 10) / m.charWidth));
    line.forEach((span, j) => {
      let text = span.text.length > maxChars ? span.text.slice(0, maxChars - 1) + '…' : span.text;
      // the value after a glued label stays on the label's row, truncated if it must be
      const afterLabel = j > 0 && line[j - 1].glue && x > 10;
      if (afterLabel && x + text.length * m.charWidth > right) {
        const fit = Math.floor((right - x) / m.charWidth);
        if (fit >= 8) text = text.slice(0, fit - 1) + '…';
      }
      const w = text.length * m.charWidth;
      // a label moves to a new row with (at least the start of) its value
      const nextW = span.glue && line[j + 1] ? (Math.min(line[j + 1].text.length, 8) + 1) * m.charWidth : 0;
      if (!afterLabel && x > 10 && x + w + nextW > right) {
        row++;
        x = 10;
      } else if (afterLabel && x + w > right) {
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
  return { lines, ops };
}
