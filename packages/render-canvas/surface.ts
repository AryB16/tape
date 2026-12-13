import type { DrawOp } from '../core/types.ts';
import { paint } from './painter.ts';
import { fontFor } from './theme.ts';
import type { Theme } from './theme.ts';

/**
 * Two stacked canvases: `base` (candles, axes, lane) and `overlay` (crosshair, legend).
 * Hovering repaints only the overlay. Both are devicePixelRatio-aware: the backing store
 * is CSS size × DPR, drawing happens in CSS pixels.
 */
export class Surface {
  readonly root: HTMLDivElement;
  readonly base: HTMLCanvasElement;
  readonly overlay: HTMLCanvasElement;
  readonly liveButton: HTMLButtonElement;
  #bctx: CanvasRenderingContext2D;
  #octx: CanvasRenderingContext2D;
  #w = 0;
  #h = 0;
  #dpr = 1;

  constructor(container: HTMLElement, fixedHeight?: number) {
    const doc = container.ownerDocument;
    const root = doc.createElement('div');
    // 'application': the chart consumes arrow keys and +/-, so screen readers must pass them through
    root.setAttribute('role', 'application');
    root.setAttribute('aria-roledescription', 'chart');
    root.setAttribute('aria-label', 'Candlestick chart, no data yet. Arrow keys pan, plus and minus zoom, End returns to live.');
    root.tabIndex = 0;
    Object.assign(root.style, {
      position: 'relative',
      width: '100%',
      height: fixedHeight ? `${fixedHeight}px` : '100%',
      overflow: 'hidden',
      touchAction: 'none',
      userSelect: 'none',
      webkitUserSelect: 'none',
      webkitTapHighlightColor: 'transparent',
      outline: 'none',
      cursor: 'crosshair',
    } as Partial<CSSStyleDeclaration>);
    const mk = () => {
      const c = doc.createElement('canvas');
      Object.assign(c.style, { position: 'absolute', left: '0', top: '0', display: 'block' });
      root.appendChild(c);
      return c;
    };
    this.base = mk();
    this.overlay = mk();
    this.overlay.style.pointerEvents = 'none';
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Back to live →';
    Object.assign(btn.style, {
      position: 'absolute',
      right: '80px',
      bottom: '44px',
      padding: '6px 12px',
      borderRadius: '10px',
      border: '1px solid rgba(255,255,255,0.08)',
      font: '500 12px/16px system-ui, sans-serif',
      cursor: 'pointer',
      opacity: '0',
      transform: 'translateY(8px)',
      transition: 'opacity 180ms cubic-bezier(0.22,1,0.36,1), transform 180ms cubic-bezier(0.22,1,0.36,1)',
      pointerEvents: 'none',
    } as Partial<CSSStyleDeclaration>);
    btn.tabIndex = -1;
    root.appendChild(btn);
    this.liveButton = btn;
    this.root = root;
    container.appendChild(root);
    this.#bctx = this.base.getContext('2d')!;
    this.#octx = this.overlay.getContext('2d')!;
  }

  #label = '';
  /** Accessible name; written only when it changed (at most once per painted frame). */
  setLabel(text: string): void {
    if (text === this.#label) return;
    this.#label = text;
    this.root.setAttribute('aria-label', text);
  }

  /** Keyboard focus ring, inset so it survives overflow:hidden and edge-to-edge layouts. */
  setFocusRing(color: string | null): void {
    // its own top layer: the canvases are positioned children and would paint over the root's shadow
    if (!this.#ring) {
      this.#ring = this.root.ownerDocument.createElement('div');
      Object.assign(this.#ring.style, { position: 'absolute', inset: '0', pointerEvents: 'none', borderRadius: 'inherit' });
      this.root.appendChild(this.#ring);
    }
    this.#ring.style.boxShadow = color ? `inset 0 0 0 2px ${color}` : 'none';
  }
  #ring: HTMLDivElement | null = null;

  /** prefers-reduced-motion: the back-to-live button appears without sliding. */
  reduceMotion(): void {
    this.liveButton.style.transition = 'none';
    this.liveButton.style.transform = 'none';
  }

  get width(): number {
    return this.#w;
  }

  get height(): number {
    return this.#h;
  }

  /** Measured client size of the root (what the chart should fill). */
  measure(): { width: number; height: number } {
    const r = this.root.getBoundingClientRect();
    return { width: r.width, height: r.height };
  }

  setSize(w: number, h: number, dpr: number): boolean {
    w = Math.max(0, Math.floor(w));
    h = Math.max(0, Math.floor(h));
    if (w === this.#w && h === this.#h && dpr === this.#dpr) return false;
    this.#w = w;
    this.#h = h;
    this.#dpr = dpr;
    for (const c of [this.base, this.overlay]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
    }
    return true;
  }

  applyTheme(theme: Theme): void {
    const b = this.liveButton.style;
    b.background = theme.colors.surface2;
    b.color = theme.colors.text;
    b.boxShadow = 'inset 0 1px 0 rgba(255,255,255,0.06), 0 8px 24px rgba(0,0,0,0.4)';
    this.root.style.background = theme.colors.surface;
  }

  paintBase(ops: readonly DrawOp[], theme: Theme): void {
    this.#paint(this.#bctx, ops, theme);
  }

  paintOverlay(ops: readonly DrawOp[], theme: Theme): void {
    this.#paint(this.#octx, ops, theme);
  }

  #paint(ctx: CanvasRenderingContext2D, ops: readonly DrawOp[], theme: Theme): void {
    ctx.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);
    ctx.clearRect(0, 0, this.#w, this.#h);
    paint(ctx, ops, theme);
  }

  /** Width of one digit in the axis font; the core lays out text with it (mono font). */
  measureChar(theme: Theme): number {
    const ctx = this.#bctx;
    ctx.font = fontFor(theme, 'axis');
    const w = ctx.measureText('0000000000').width / 10;
    return w > 0 ? w : theme.fontSize * 0.6;
  }

  setLiveVisible(visible: boolean): void {
    const s = this.liveButton.style;
    const want = visible ? '1' : '0';
    if (s.opacity === want) return;
    s.opacity = want;
    s.transform = visible ? 'translateY(0)' : 'translateY(8px)';
    s.pointerEvents = visible ? 'auto' : 'none';
    this.liveButton.tabIndex = visible ? 0 : -1;
  }

  destroy(): void {
    // release backing stores early (Safari keeps canvas memory until GC otherwise)
    for (const c of [this.base, this.overlay]) {
      c.width = 0;
      c.height = 0;
    }
    this.root.remove();
  }
}
