import { ChartModel } from '../core/model.ts';
import type { ChartState, CrosshairInfo, Features, ModelEvent, ViewportInfo } from '../core/model.ts';
import type { Bar, BarSource, Correction, Gap, Tick, Timeframe } from '../core/types.ts';
import { Resources, resourceCounts } from '../render-canvas/resources.ts';
import { Scheduler } from '../render-canvas/scheduler.ts';
import { Surface } from '../render-canvas/surface.ts';
import { attachInput } from '../render-canvas/input.ts';
import { resolveTheme } from '../render-canvas/theme.ts';
import type { Theme, ThemeInput } from '../render-canvas/theme.ts';

export type { Bar, Tick, Timeframe, Gap, Correction, BarSource, ChartState, CrosshairInfo, ViewportInfo, Features, Theme, ThemeInput };
export { resourceCounts };
export type { ResourceCounts } from '../render-canvas/resources.ts';

export interface ChartOptions {
  /** timeframe shown first (default: baseTimeframe) */
  timeframe?: Timeframe;
  /** timeframe of the bars you push; higher ones are derived from it (default '1m') */
  baseTimeframe?: Timeframe;
  theme?: ThemeInput;
  /** IANA zone for axis labels, e.g. 'Asia/Dubai' (default: the runtime's) */
  timeZone?: string;
  locale?: string;
  features?: Partial<Features>;
  /** follow the container's size with a ResizeObserver (default true) */
  autoResize?: boolean;
  /** fixed CSS height; otherwise the chart fills the container (400px if the container has none) */
  height?: number;
  /** cap on retained base bars (default 50,000) */
  maxBars?: number;
  /** what the chart shows, e.g. 'BTC/USD': used in its accessible name */
  label?: string;
}

export interface ChartEvents {
  crosshair: CrosshairInfo | null;
  viewport: ViewportInfo;
  gap: Gap;
  correction: Correction;
  error: { message: string };
}

export interface Chart {
  /** Replace all data (bars of the base timeframe). */
  setHistory(bars: readonly Bar[]): void;
  /** One live trade/price; aggregated into the current bucket by the core. */
  pushTick(tick: Tick): void;
  /** Upsert one whole bar by bucket time. `source: 'backfill'` marks it in the integrity lane. */
  pushBar(bar: Bar, source?: BarSource): void;
  setTimeframe(tf: Timeframe): void;
  /** Resize now. With no arguments, re-measure the container. */
  resize(width?: number, height?: number): void;
  on<K extends keyof ChartEvents>(event: K, handler: (data: ChartEvents[K]) => void): () => void;
  /** Read-only snapshot for harnesses. */
  getState(): ChartState & { destroyed: boolean };
  setFeatures(features: Partial<Features>): void;
  scrollToLive(): void;
  /** Remove every listener, observer, animation frame, timer and canvas. Idempotent. */
  destroy(): void;
}

class TapeChart implements Chart {
  #model: ChartModel;
  #res = new Resources();
  #sched: Scheduler;
  #surface: Surface;
  #theme: Theme;
  #handlers = new Map<keyof ChartEvents, Set<(d: unknown) => void>>();
  #destroyed = false;
  #fixed: { w?: number; h?: number } = {};
  #dispatching = false;
  #flashing = false;
  /** `options.height`, the size resize() returns to when called without one */
  #height: number | undefined;
  #label: string | undefined;

  constructor(container: HTMLElement, opts: ChartOptions) {
    if (!container || typeof (container as HTMLElement).appendChild !== 'function') {
      throw new TypeError('createChart: container must be a DOM element');
    }
    this.#theme = resolveTheme(opts.theme);
    // read once at creation; a chart created after the user changes the setting picks it up
    const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.#label = opts.label;
    this.#model = new ChartModel(
      {
        timeframe: opts.timeframe,
        baseTimeframe: opts.baseTimeframe,
        maxBars: opts.maxBars,
        timeZone: opts.timeZone,
        locale: opts.locale,
        features: opts.features as Features | undefined,
        reducedMotion,
      },
      (e) => this.#dispatch(e),
    );
    this.#height = opts.height;
    this.#surface = new Surface(container, opts.height);
    this.#surface.applyTheme(this.#theme);
    this.#sched = new Scheduler(this.#res, () => this.#frame());
    this.#model.setMetrics({ charWidth: this.#surface.measureChar(this.#theme), fontSize: this.#theme.fontSize });

    attachInput(
      this.#surface.root,
      this.#res,
      {
        pan: (dx) => this.#act(() => this.#model.pan(dx)),
        zoom: (f, x) => this.#act(() => this.#model.zoom(f, x)),
        pointer: (p) => this.#act(() => this.#model.setPointer(p)),
        scrollToLive: () => this.scrollToLive(),
        plotWidth: () => this.#model.layout.plot.w,
        reducedMotion,
      },
      this.#sched,
    );
    if (reducedMotion) this.#surface.reduceMotion();
    const root = this.#surface.root;
    this.#res.listen(root, 'focus', () => this.#surface.setFocusRing(root.matches(':focus-visible') ? this.#theme.colors.accent : null));
    this.#res.listen(root, 'blur', () => this.#surface.setFocusRing(null));
    this.#res.listen(this.#surface.liveButton, 'click', () => this.scrollToLive());
    this.#res.listen(this.#surface.liveButton, 'pointerdown', (e) => e.stopPropagation());

    if (opts.autoResize !== false) {
      this.#res.observeResize(this.#surface.root, (w, h) => this.#applySize(w, h));
    }
    this.#watchDpr();
    // re-measure once web fonts are in (a mono font swap changes text width)
    const fonts = (container.ownerDocument as Document).fonts;
    fonts?.ready?.then(() => {
      if (this.#destroyed) return;
      this.#model.setMetrics({ charWidth: this.#surface.measureChar(this.#theme), fontSize: this.#theme.fontSize });
      this.#sched.request();
    });
    this.resize();
  }

  // ---- public API ----

  setHistory(bars: readonly Bar[]): void {
    if (this.#destroyed) return;
    if (!Array.isArray(bars)) {
      this.#dispatch({ type: 'error', data: { message: 'setHistory: expected an array of bars' } });
      return;
    }
    this.#act(() => this.#model.setHistory(bars));
  }

  pushTick(tick: Tick): void {
    if (this.#destroyed || !tick) return;
    this.#act(() => this.#model.pushTick(tick));
  }

  pushBar(bar: Bar, source: BarSource = 'live'): void {
    if (this.#destroyed || !bar) return;
    this.#act(() => this.#model.pushBar(bar, source));
  }

  setTimeframe(tf: Timeframe): void {
    if (this.#destroyed) return;
    this.#act(() => this.#model.setTimeframe(tf));
  }

  resize(width?: number, height?: number): void {
    if (this.#destroyed) return;
    this.#fixed = { w: width, h: height };
    // a fixed size pins the root; resize() without it hands sizing back to the container
    const st = this.#surface.root.style;
    st.width = width !== undefined ? `${width}px` : '100%';
    st.height = height !== undefined ? `${height}px` : this.#height !== undefined ? `${this.#height}px` : '100%';
    const m = this.#surface.measure();
    if (m.height === 0 && height === undefined) {
      this.#surface.root.style.height = '400px';
      m.height = 400;
    }
    this.#applySize(width ?? m.width, height ?? m.height);
  }

  on<K extends keyof ChartEvents>(event: K, handler: (data: ChartEvents[K]) => void): () => void {
    if (this.#destroyed) return () => {};
    let set = this.#handlers.get(event);
    if (!set) {
      set = new Set();
      this.#handlers.set(event, set);
    }
    const h = handler as (d: unknown) => void;
    set.add(h);
    return () => {
      set!.delete(h);
    };
  }

  getState(): ChartState & { destroyed: boolean } {
    return { ...this.#model.getState(), destroyed: this.#destroyed };
  }

  setFeatures(features: Partial<Features>): void {
    if (this.#destroyed) return;
    this.#act(() => this.#model.setFeatures(features));
  }

  scrollToLive(): void {
    if (this.#destroyed) return;
    this.#act(() => this.#model.scrollToLive());
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#sched.dispose();
    this.#res.disposeAll();
    this.#handlers.clear();
    this.#surface.destroy();
  }

  // ---- internals ----

  #act(fn: () => void): void {
    fn();
    const d = this.#model.dirty;
    if (d.base || d.overlay) this.#sched.request();
    // changed bars glow briefly; the loop ends by itself when the last highlight has faded
    if (this.#model.flashing && !this.#flashing) {
      this.#flashing = true;
      this.#sched.animate((dt) => (this.#flashing = this.#model.stepFlashes(dt)));
    }
  }

  #applySize(w: number, h: number): void {
    if (this.#destroyed) return;
    const W = this.#fixed.w ?? w;
    const H = this.#fixed.h ?? h;
    const dpr = globalThis.devicePixelRatio || 1;
    this.#surface.setSize(W, H, dpr);
    this.#act(() => this.#model.setSize(W, H));
    // paint synchronously on resize so there is never a frame of stretched canvas
    this.#frame();
  }

  #watchDpr(): void {
    if (typeof matchMedia !== 'function') return;
    let stop: (() => void) | null = null;
    const arm = () => {
      stop?.();
      const mql = matchMedia(`(resolution: ${globalThis.devicePixelRatio || 1}dppx)`);
      stop = this.#res.listen(mql, 'change', () => {
        arm();
        this.resize(this.#fixed.w, this.#fixed.h);
      });
    };
    arm();
  }

  #frame(): void {
    if (this.#destroyed) return;
    const dirty = this.#model.dirty;
    if (!dirty.base && !dirty.overlay) return;
    const scene = this.#model.scene();
    if (dirty.base) this.#surface.paintBase(scene.base, this.#theme);
    if (dirty.base || dirty.overlay) this.#surface.paintOverlay(scene.overlay, scene.legend, this.#theme);
    this.#surface.setLiveVisible(!this.#model.viewport.followLive);
    if (dirty.base) this.#surface.setLabel(this.#model.describe(this.#label));
  }

  #dispatch(e: ModelEvent): void {
    const set = this.#handlers.get(e.type);
    if (!set || set.size === 0) return;
    for (const h of [...set]) {
      try {
        h(e.data);
      } catch (err) {
        // a throwing handler must not break the chart; report once, never recurse
        if (e.type !== 'error' && !this.#dispatching) {
          this.#dispatching = true;
          this.#dispatch({ type: 'error', data: { message: `handler for '${e.type}' threw: ${String(err)}` } });
          this.#dispatching = false;
        }
      }
    }
  }
}

/** Create a chart inside `container`. See README for the full API. */
export function createChart(container: HTMLElement, options: ChartOptions = {}): Chart {
  return new TapeChart(container, options);
}
