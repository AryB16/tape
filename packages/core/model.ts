import { BarStore } from './store.ts';
import type { UpdateResult } from './store.ts';
import { DerivedSeries } from './aggregate.ts';
import { Ema } from './indicators.ts';
import { autoscale, priceDecimals, DEFAULT_AUTOSCALE } from './pricescale.ts';
import type { AutoscaleResult } from './pricescale.ts';
import { Formatter } from './format.ts';
import { hitTest } from './hit.ts';
import type { Hit } from './hit.ts';
import { buildBase, buildLegend, buildOverlay, computeLayout } from './scene.ts';
import type { LegendSpan, TickPath } from './scene.ts';
import { slotToX, visibleSlots } from './timescale.ts';
import * as VP from './viewport.ts';
import type { Extent, Viewport } from './viewport.ts';
import type { Series } from './series.ts';
import { Provenance, TF_SECONDS, TIMEFRAMES } from './types.ts';
import type { Bar, BarSource, Correction, DrawOp, FontMetrics, Gap, Layout, Scene, StoreStats, StyleToken, Tick, Timeframe } from './types.ts';

export interface Features {
  /** strip under the time axis showing original / backfilled / corrected / gap per bar */
  integrityLane: boolean;
  /** real tick path drawn inside recent candles */
  tickTrail: boolean;
  /** autoscale that ignores outlier wicks (and marks them) */
  robustAutoscale: boolean;
  /** EMA period, or 0 to hide */
  ema: number;
  /** crosshair snaps to the close */
  magnet: boolean;
}

export const DEFAULT_FEATURES: Features = {
  integrityLane: true,
  tickTrail: true,
  robustAutoscale: true,
  ema: 20,
  magnet: true,
};

export interface ModelOptions {
  timeframe: Timeframe;
  baseTimeframe: Timeframe;
  maxBars: number;
  timeZone?: string;
  locale?: string;
  features: Features;
  /** hold change highlights steady instead of fading them (prefers-reduced-motion) */
  reducedMotion?: boolean;
}

export interface CrosshairInfo {
  time: number;
  bar: Bar | null;
  price: number;
  provenance: string | null;
}

export interface ViewportInfo {
  timeframe: Timeframe;
  from: number;
  to: number;
  barSpacing: number;
  followLive: boolean;
}

export type ModelEvent =
  | { type: 'crosshair'; data: CrosshairInfo | null }
  | { type: 'viewport'; data: ViewportInfo }
  | { type: 'gap'; data: Gap }
  | { type: 'correction'; data: Correction }
  | { type: 'error'; data: { message: string } };

export interface ChartState {
  timeframe: Timeframe;
  baseTimeframe: Timeframe;
  width: number;
  height: number;
  bars: number;
  baseBars: number;
  firstTime: number | null;
  lastTime: number | null;
  lastBar: Bar | null;
  visible: { from: number; to: number; bars: number };
  priceRange: { min: number; max: number } | null;
  barSpacing: number;
  followLive: boolean;
  gaps: Gap[];
  stats: StoreStats;
  features: Features;
}

const MAX_REMEMBERED_CORRECTIONS = 500;

/**
 * The whole chart minus the screen: data, update rules, timeframes, indicators, viewport, and
 * the Scene it produces. Owns no timers and touches no DOM, so it runs unchanged in Node
 * (tests) and is the part a Flutter port reuses. The renderer calls `scene()` when `dirty`.
 */
export class ChartModel {
  readonly store: BarStore;
  readonly opts: ModelOptions;
  #derived = new Map<Timeframe, DerivedSeries>();
  #ema = new Map<Timeframe, Ema>();
  #vp: Viewport;
  #width = 0;
  #height = 0;
  #metrics: FontMetrics = { charWidth: 7.2, fontSize: 12 };
  #priceChars = 8;
  #fmt: Formatter;
  #corrections = new Map<number, Correction>();
  #pointer: { x: number; y: number } | null = null;
  #lastTrimmed = 0;
  /** bars that just changed, highlighted briefly; [from, to) in UTC s, age in ms (advanced by the caller) */
  #flashes: { from: number; to: number; style: StyleToken; age: number }[] = [];
  #emit: (e: ModelEvent) => void;

  // caches, invalidated by the dirty flags
  #baseDirty = true;
  #overlayDirty = true;
  #layout: Layout;
  #base: DrawOp[] = [];
  #overlay: DrawOp[] = [];
  #legendOut: Scene['legend'] = { lines: [], ops: [] };
  #scale: AutoscaleResult | null = null;
  #hit: Hit | null = null;

  constructor(opts: Partial<ModelOptions> = {}, emit: (e: ModelEvent) => void = () => {}) {
    const baseTimeframe = opts.baseTimeframe ?? '1m';
    this.opts = {
      timeframe: opts.timeframe ?? baseTimeframe,
      baseTimeframe,
      maxBars: opts.maxBars ?? 50_000,
      timeZone: opts.timeZone,
      locale: opts.locale,
      features: { ...DEFAULT_FEATURES, ...(opts.features ?? {}) },
      reducedMotion: opts.reducedMotion ?? false,
    };
    if (TF_SECONDS[this.opts.timeframe] < TF_SECONDS[baseTimeframe]) this.opts.timeframe = baseTimeframe;
    this.#emit = emit;
    this.store = new BarStore({ baseSeconds: TF_SECONDS[baseTimeframe], maxBars: this.opts.maxBars });
    for (const tf of TIMEFRAMES) {
      if (TF_SECONDS[tf] > TF_SECONDS[baseTimeframe] && TF_SECONDS[tf] % TF_SECONDS[baseTimeframe] === 0) {
        this.#derived.set(tf, new DerivedSeries(TF_SECONDS[tf], TF_SECONDS[baseTimeframe]));
      }
    }
    this.#fmt = new Formatter(this.opts.timeZone, this.opts.locale);
    this.#layout = computeLayout(0, 0, this.#metrics, this.#priceChars, this.opts.features.integrityLane);
    this.#vp = VP.createViewport(this.opts.timeframe, 0, 0);
  }

  // ---------------- data ----------------

  setHistory(bars: readonly Bar[]): void {
    const r = this.store.setHistory(bars);
    this.#corrections.clear();
    this.#lastTrimmed = this.store.stats.trimmed;
    this.#invalidateAll();
    this.#priceChars = 8;
    this.#growPriceChars();
    this.#vp = VP.scrollToLive({ ...this.#vp, time: { ...this.#vp.time, barSpacing: VP.DEFAULT_BAR_SPACING } }, this.#extent());
    if (r.rejected) this.#emit({ type: 'error', data: { message: `setHistory: ${r.rejected} invalid bar(s) dropped` } });
    for (const g of r.gaps.slice(-50)) this.#emit({ type: 'gap', data: g });
    this.#dirtyAll();
    this.#emitViewport();
  }

  pushTick(t: Tick): UpdateResult {
    return this.#after(this.store.applyTick(t));
  }

  pushBar(b: Bar, source: BarSource = 'live'): UpdateResult {
    const r = this.#after(this.store.upsertBar(b, source));
    if (source === 'backfill' && r.status === 'applied' && r.changedFrom !== undefined && !r.correction) {
      const t = this.store.bucketOf(b.time);
      this.#flash(t, t + this.store.opts.baseSeconds, 'laneBackfill');
    }
    return r;
  }

  #after(r: UpdateResult): UpdateResult {
    if (r.status === 'rejected') {
      this.#emit({ type: 'error', data: { message: `update rejected: ${r.reason}` } });
      return r;
    }
    if (r.status !== 'applied' || r.changedFrom === undefined) return r;
    if (this.store.stats.trimmed !== this.#lastTrimmed) {
      this.#lastTrimmed = this.store.stats.trimmed;
      this.#invalidateAll();
    } else {
      this.#invalidateFrom(r.changedFrom);
    }
    if (r.correction) {
      this.#corrections.set(r.correction.time, r.correction);
      if (this.#corrections.size > MAX_REMEMBERED_CORRECTIONS) {
        this.#corrections.delete(this.#corrections.keys().next().value!);
      }
      this.#emit({ type: 'correction', data: r.correction });
      const t = r.correction.time;
      const i = this.store.series.indexOf(t);
      const f = i >= 0 ? this.store.series.flags[i] : 0;
      this.#flash(t, t + this.store.opts.baseSeconds, f & Provenance.backfill && !(f & Provenance.corrected) ? 'laneBackfill' : 'laneCorrected');
    }
    if (r.gap) {
      this.#emit({ type: 'gap', data: r.gap });
      this.#flash(r.gap.from, r.gap.to, 'laneGap');
    }
    if (r.dropped) {
      this.#emit({ type: 'gap', data: r.dropped });
      this.#flash(r.dropped.from, r.dropped.to, 'laneGap');
    }
    if (r.healed) {
      this.#emit({ type: 'gap', data: r.healed });
      this.#flash(r.healed.from, r.healed.to, 'text');
    }
    this.#growPriceChars();
    const before = this.#vp;
    this.#vp = VP.syncLive(this.#vp, this.#extent());
    if (this.#vp !== before && this.#pointer) this.#hit = null;
    this.#dirtyAll();
    return r;
  }

  // ---------------- change flash ----------------

  static readonly FLASH_MS = 1400;

  #flash(from: number, to: number, style: StyleToken): void {
    const last = this.#flashes[this.#flashes.length - 1];
    // a burst (a backfill of 30 bars) becomes one block, not 30
    if (last && last.age === 0 && last.style === style && from <= last.to && to >= last.from) {
      last.from = Math.min(last.from, from);
      last.to = Math.max(last.to, to);
    } else {
      this.#flashes.push({ from, to, style, age: 0 });
      if (this.#flashes.length > 16) this.#flashes.shift();
    }
    this.#overlayDirty = true;
  }

  /** True while some bar is still highlighted. The renderer advances time; the core keeps no clock. */
  get flashing(): boolean {
    return this.#flashes.length > 0;
  }

  /** Age the highlights by `dtMs`; returns whether any remain. */
  stepFlashes(dtMs: number): boolean {
    if (!this.#flashes.length) return false;
    for (const f of this.#flashes) f.age += dtMs;
    this.#flashes = this.#flashes.filter((f) => f.age < ChartModel.FLASH_MS);
    this.#overlayDirty = true;
    return this.#flashes.length > 0;
  }

  #flashOps(): { x0: number; x1: number; style: StyleToken; k: number }[] {
    if (!this.#flashes.length) return [];
    const tf = TF_SECONDS[this.#vp.timeframe];
    return this.#flashes.map((f) => {
      const s0 = Math.floor(f.from / tf);
      const s1 = Math.floor((f.to - 1) / tf);
      const t = f.age / ChartModel.FLASH_MS;
      const k = this.opts.reducedMotion ? 1 : (1 - t) * (1 - t);
      const w = this.#layout.plot.w;
      return { x0: slotToX(s0 - 0.5, this.#vp.time, w), x1: slotToX(s1 + 0.5, this.#vp.time, w), style: f.style, k };
    });
  }

  #invalidateFrom(t: number): void {
    for (const d of this.#derived.values()) d.invalidateFrom(t);
    const baseEma = this.#ema.get(this.opts.baseTimeframe);
    if (baseEma) baseEma.invalidateFrom(this.store.series.lowerBound(this.store.bucketOf(t)));
  }

  #invalidateAll(): void {
    for (const d of this.#derived.values()) d.invalidateAll();
    for (const e of this.#ema.values()) e.invalidateFrom(0);
  }

  /** The synced series of a timeframe (base series or derived). */
  series(tf: Timeframe = this.#vp.timeframe): Series {
    if (tf === this.opts.baseTimeframe) return this.store.series;
    const d = this.#derived.get(tf);
    if (!d) throw new Error(`timeframe ${tf} is not available with base ${this.opts.baseTimeframe}`);
    const from = d.sync(this.store.series);
    const e = this.#ema.get(tf);
    if (e) e.invalidateFrom(from);
    return d.series;
  }

  #emaValues(tf: Timeframe, s: Series): number[] | null {
    const period = this.opts.features.ema;
    if (!period) return null;
    let e = this.#ema.get(tf);
    if (!e || e.period !== period) {
      e = new Ema(period);
      this.#ema.set(tf, e);
    }
    e.sync(s);
    return e.values;
  }

  // ---------------- view ----------------

  get viewport(): Viewport {
    return this.#vp;
  }

  get timeframe(): Timeframe {
    return this.#vp.timeframe;
  }

  availableTimeframes(): Timeframe[] {
    return [this.opts.baseTimeframe, ...this.#derived.keys()];
  }

  setTimeframe(tf: Timeframe): void {
    if (tf === this.#vp.timeframe) return;
    if (tf !== this.opts.baseTimeframe && !this.#derived.has(tf)) {
      this.#emit({ type: 'error', data: { message: `timeframe ${tf} not available` } });
      return;
    }
    const prev = this.#vp.timeframe;
    this.#vp = VP.setTimeframe(this.#vp, tf, this.#extent(tf));
    if (prev !== tf) {
      this.#hit = null;
      this.#dirtyAll();
      this.#emitViewport();
    }
  }

  setSize(width: number, height: number): void {
    width = Math.max(0, Math.floor(width));
    height = Math.max(0, Math.floor(height));
    if (width === this.#width && height === this.#height) return;
    this.#width = width;
    this.#height = height;
    this.#relayout();
    this.#emitViewport();
  }

  setMetrics(m: FontMetrics): void {
    this.#metrics = m;
    this.#relayout();
  }

  setFeatures(f: Partial<Features>): void {
    const lane = this.opts.features.integrityLane;
    Object.assign(this.opts.features, f);
    if (lane !== this.opts.features.integrityLane) this.#relayout();
    this.#dirtyAll();
  }

  pan(dx: number): void {
    this.#viewChange(VP.pan(this.#vp, dx, this.#extent()));
  }

  zoom(factor: number, anchorX: number): void {
    this.#viewChange(VP.zoom(this.#vp, factor, anchorX, this.#extent()));
  }

  scrollToLive(): void {
    this.#viewChange(VP.scrollToLive(this.#vp, this.#extent()));
  }

  /** Pointer in plot coordinates, or null when it leaves. */
  setPointer(pos: { x: number; y: number } | null): void {
    const L = this.#layout;
    if (pos && (pos.x < 0 || pos.x > L.plot.w || pos.y < 0 || pos.y > L.timeAxis.y)) pos = null;
    if (pos === null && this.#pointer === null) return;
    this.#pointer = pos;
    this.#hit = null;
    this.#overlayDirty = true;
    this.#emitCrosshair();
  }

  #viewChange(next: Viewport): void {
    if (next === this.#vp) return;
    this.#vp = next;
    this.#hit = null;
    this.#dirtyAll();
    this.#emitViewport();
  }

  #relayout(): void {
    this.#layout = computeLayout(this.#width, this.#height, this.#metrics, this.#priceChars, this.opts.features.integrityLane);
    this.#vp = VP.resize(this.#vp, this.#layout.plot.w, this.#layout.plot.h, this.#extent());
    this.#dirtyAll();
  }

  #growPriceChars(): void {
    const n = this.store.length;
    if (!n) return;
    const last = this.store.series.close[n - 1];
    const chars = this.#fmt.price(last, priceDecimals(last)).length + 1;
    if (chars > this.#priceChars) {
      this.#priceChars = chars;
      this.#relayout();
    }
  }

  #extent(tf: Timeframe = this.#vp.timeframe): Extent {
    const s = this.series(tf);
    if (!s.length) return {};
    const sec = TF_SECONDS[tf];
    return { firstSlot: s.time[0] / sec, lastSlot: s.time[s.length - 1] / sec };
  }

  #dirtyAll(): void {
    this.#baseDirty = true;
    this.#overlayDirty = true;
  }

  get dirty(): { base: boolean; overlay: boolean } {
    return { base: this.#baseDirty, overlay: this.#overlayDirty };
  }

  get layout(): Layout {
    return this.#layout;
  }

  // ---------------- scene ----------------

  /** Build (only) what changed since the last call. */
  scene(): Scene {
    const tf = this.#vp.timeframe;
    const tfs = TF_SECONDS[tf];
    const s = this.series(tf);
    const { from, to } = this.#visibleIndices(s, tfs);
    const decimals = s.length ? priceDecimals(s.close[s.length - 1]) : 2;
    if (this.#baseDirty) {
      this.#scale = autoscale(s, from, to, [], { ...DEFAULT_AUTOSCALE, robust: this.opts.features.robustAutoscale });
      const ema = this.#emaValues(tf, s);
      this.#base = buildBase({
        layout: this.#layout,
        viewport: this.#vp,
        tfSeconds: tfs,
        series: s,
        from,
        to,
        scale: this.#scale,
        ema,
        fmt: this.#fmt,
        decimals,
        metrics: this.#metrics,
        ticksOf: this.opts.features.tickTrail ? (t) => this.ticksOf(t, tf) : undefined,
      });
      this.#baseDirty = false;
    }
    if (this.#overlayDirty) {
      const hit = this.#currentHit();
      this.#overlay = buildOverlay({
        layout: this.#layout,
        hit,
        fmt: this.#fmt,
        decimals,
        metrics: this.#metrics,
        scaleReady: this.#scale !== null,
        flashes: this.#flashOps(),
        laneTip: this.#laneTip(hit, s, tf),
      });
      this.#legendOut = buildLegend({ layout: this.#layout, metrics: this.#metrics, legend: this.#legend(hit, s, tf, decimals) });
      this.#overlayDirty = false;
    }
    return { layout: this.#layout, base: this.#base, overlay: this.#overlay, legend: this.#legendOut };
  }

  #visibleIndices(s: Series, tfs: number): { from: number; to: number } {
    const vs = visibleSlots(this.#vp.time, this.#vp.plotWidth);
    return { from: s.lowerBound(vs.from * tfs), to: s.lowerBound((vs.to + 1) * tfs) };
  }

  #currentHit(): Hit | null {
    if (!this.#pointer) return null;
    if (this.#hit) return this.#hit;
    const tf = this.#vp.timeframe;
    const s = this.series(tf);
    this.#hit = hitTest(
      this.#pointer.x,
      this.#pointer.y,
      this.#vp,
      s,
      TF_SECONDS[tf],
      this.#scale?.scale ?? null,
      0,
      this.opts.features.magnet,
    );
    return this.#hit;
  }

  /** Raw ticks retained for a bucket of the given timeframe (concatenated base buckets). */
  ticksOf(bucketTime: number, tf: Timeframe = this.#vp.timeframe): TickPath | undefined {
    const base = this.store.opts.baseSeconds;
    const sec = TF_SECONDS[tf];
    if (sec === base) return this.store.ticksOf(bucketTime);
    let at: number[] | undefined;
    let price: number[] | undefined;
    for (let t = bucketTime; t < bucketTime + sec; t += base) {
      const tb = this.store.ticksOf(t);
      if (!tb) continue;
      at ??= [];
      price ??= [];
      for (let k = 0; k < tb.at.length; k++) {
        at.push(tb.at[k]);
        price.push(tb.price[k]);
      }
    }
    return at ? { at, price: price! } : undefined;
  }

  /** Human description of where a bar's data came from (shown in the legend). */
  provenanceOf(index: number, tf: Timeframe = this.#vp.timeframe): string | null {
    const s = this.series(tf);
    if (index < 0 || index >= s.length) return null;
    const f = s.flags[index];
    const t = s.time[index];
    const decimals = priceDecimals(s.close[index]);
    if (f & Provenance.dropped) return 'Incomplete · feed messages lost in transit, backfill pending';
    if (f & Provenance.corrected) {
      // newest correction inside this bucket
      let c: Correction | undefined;
      const base = this.store.opts.baseSeconds;
      for (let bt = t; bt < t + TF_SECONDS[tf]; bt += base) c = this.#corrections.get(bt) ?? c;
      if (!c) return 'Corrected after first shown';
      const what =
        c.kind === 'late-tick' ? 'late tick' : c.kind === 'late-bar' ? 'late bar' : c.kind === 'replaced' ? 'replaced by provider' : 'filled a gap';
      if (c.before && c.before.close !== c.after.close) {
        return `Corrected · ${what} · close ${this.#fmt.price(c.before.close, decimals)} → ${this.#fmt.price(c.after.close, decimals)}`;
      }
      if (c.before && (c.before.high !== c.after.high || c.before.low !== c.after.low)) {
        return `Corrected · ${what} · range ${this.#fmt.price(c.before.low, decimals)}–${this.#fmt.price(c.before.high, decimals)} → ${this.#fmt.price(c.after.low, decimals)}–${this.#fmt.price(c.after.high, decimals)}`;
      }
      return `Corrected · ${what}`;
    }
    if (f & Provenance.backfill) return 'Backfilled after reconnect';
    if (f & Provenance.partial) {
      const base = this.store.opts.baseSeconds;
      const i0 = this.store.series.lowerBound(t);
      const i1 = this.store.series.lowerBound(t + TF_SECONDS[tf]);
      return `Partial · ${i1 - i0} of ${TF_SECONDS[tf] / base} bars have data`;
    }
    return null;
  }

  #laneTip(hit: Hit | null, s: Series, tf: Timeframe): string | null {
    const lane = this.#layout.lane;
    if (!hit || !lane || !this.#pointer || !s.length) return null;
    if (this.#pointer.y < lane.y - 4 || this.#pointer.y > lane.y + lane.h + 4) return null;
    if (hit.index < 0) {
      const inside = hit.time > s.time[0] && hit.time < s.time[s.length - 1];
      return inside ? 'Gap · no data for this interval, no candle invented' : null;
    }
    return this.provenanceOf(hit.index, tf) ?? 'Original · from history or live ticks, in order';
  }

  #legend(hit: Hit | null, s: Series, tf: Timeframe, decimals: number): LegendSpan[][] {
    if (!s.length) return [];
    const fmt = this.#fmt;
    const lines: LegendSpan[][] = [];
    if (hit && hit.index < 0) {
      const inside = hit.time > s.time[0] && hit.time < s.time[s.length - 1];
      lines.push([
        { text: fmt.full(hit.time), style: 'text2' },
        { text: inside ? 'No data · gap, nothing drawn' : 'No data', style: inside ? 'down' : 'text3' },
      ]);
      return lines;
    }
    const i = hit ? hit.index : s.length - 1;
    const o = s.open[i];
    const c = s.close[i];
    const chg = o ? ((c - o) / o) * 100 : 0;
    const p = (v: number) => fmt.price(v, decimals);
    lines.push([
      { text: 'O', style: 'text3', glue: true },
      { text: p(o), style: 'text' },
      { text: 'H', style: 'text3', glue: true },
      { text: p(s.high[i]), style: 'text' },
      { text: 'L', style: 'text3', glue: true },
      { text: p(s.low[i]), style: 'text' },
      { text: 'C', style: 'text3', glue: true },
      { text: p(c), style: 'text' },
      { text: (c >= o ? '▲ ' : '▼ ') + fmt.signedPct(chg), style: c >= o ? 'up' : 'down' },
    ]);
    const period = this.opts.features.ema;
    if (period) {
      const ev = this.#emaValues(tf, s)?.[i];
      if (ev !== undefined && Number.isFinite(ev)) lines.push([{ text: `EMA ${period}`, style: 'text3', glue: true }, { text: p(ev), style: 'accent' }]);
    }
    const prov = this.provenanceOf(i, tf);
    if (prov) {
      const f = s.flags[i];
      lines.push([{ text: prov, style: f & Provenance.dropped ? 'down' : f & Provenance.corrected ? 'warn' : f & Provenance.backfill ? 'accent' : 'text2' }]);
    }
    if (this.#scale && (s.high[i] > this.#scale.scale.max || s.low[i] < this.#scale.scale.min)) {
      lines.push([{ text: 'Wick clipped by robust scale · outlier vs visible range', style: 'text2' }]);
    }
    if (this.opts.features.tickTrail) {
      const tp = this.ticksOf(s.time[i], tf);
      if (tp && tp.at.length >= 2) {
        let hi = 0;
        let lo = 0;
        for (let k = 1; k < tp.price.length; k++) {
          if (tp.price[k] > tp.price[hi]) hi = k;
          if (tp.price[k] < tp.price[lo]) lo = k;
        }
        const order = hi === lo ? 'flat' : hi < lo ? 'high came first, then low' : 'low came first, then high';
        lines.push([{ text: 'Path', style: 'text3', glue: true }, { text: `${tp.at.length} ticks · ${order}`, style: 'text2' }]);
      }
    }
    return lines;
  }

  // ---------------- events / state ----------------

  #emitViewport(): void {
    const tf = this.#vp.timeframe;
    const sec = TF_SECONDS[tf];
    const vs = visibleSlots(this.#vp.time, this.#vp.plotWidth);
    this.#emit({
      type: 'viewport',
      data: {
        timeframe: tf,
        from: (vs.from + 1) * sec,
        to: (vs.to - 1) * sec,
        barSpacing: this.#vp.time.barSpacing,
        followLive: this.#vp.followLive,
      },
    });
  }

  #emitCrosshair(): void {
    if (!this.#pointer) {
      this.#emit({ type: 'crosshair', data: null });
      return;
    }
    // need a scale for the price; build lazily if the base layer hasn't been built yet
    if (!this.#scale) this.scene();
    const hit = this.#currentHit();
    if (!hit) return;
    const s = this.series();
    this.#emit({
      type: 'crosshair',
      data: {
        time: hit.time,
        bar: hit.index >= 0 ? s.bar(hit.index) : null,
        price: hit.price,
        provenance: this.provenanceOf(hit.index),
      },
    });
  }

  /**
   * A one-paragraph text alternative for the chart: what a screen reader reads on focus, and
   * what a Flutter port would hand to Semantics. Plain data, so it lives in the core.
   */
  describe(label?: string): string {
    const tf = this.#vp.timeframe;
    const s = this.series(tf);
    const name = label ? `${label} candlestick chart` : 'Candlestick chart';
    const keys = 'Arrow keys pan, plus and minus zoom, End returns to live.';
    if (!s.length) return `${name}, ${tf} candles, no data yet. ${keys}`;
    const i = s.length - 1;
    const last = s.close[i];
    const ref = i > 0 ? s.close[i - 1] : s.open[i];
    const pct = ref ? ((last - ref) / ref) * 100 : 0;
    const move = pct > 0 ? `up ${pct.toFixed(2)}%` : pct < 0 ? `down ${(-pct).toFixed(2)}%` : 'unchanged';
    const gaps = this.store.gaps().length;
    return (
      `${name}, ${tf} candles. Last ${this.#fmt.price(last, priceDecimals(last))}, ${move} on the previous candle, ` +
      `${this.#fmt.full(s.time[i])}. ${gaps ? `${gaps} gap${gaps > 1 ? 's' : ''} in the data. ` : ''}${keys}`
    );
  }

  getState(): ChartState {
    const tf = this.#vp.timeframe;
    const s = this.series(tf);
    const sec = TF_SECONDS[tf];
    const { from, to } = this.#visibleIndices(s, sec);
    const n = s.length;
    const vs = visibleSlots(this.#vp.time, this.#vp.plotWidth);
    return {
      timeframe: tf,
      baseTimeframe: this.opts.baseTimeframe,
      width: this.#width,
      height: this.#height,
      bars: n,
      baseBars: this.store.length,
      firstTime: n ? s.time[0] : null,
      lastTime: n ? s.time[n - 1] : null,
      lastBar: n ? s.bar(n - 1) : null,
      visible: { from: (vs.from + 1) * sec, to: (vs.to - 1) * sec, bars: Math.max(0, to - from) },
      priceRange: this.#scale ? { ...this.#scale.scale } : null,
      barSpacing: this.#vp.time.barSpacing,
      followLive: this.#vp.followLive,
      gaps: this.store.gaps(),
      stats: { ...this.store.stats },
      features: { ...this.opts.features },
    };
  }
}
