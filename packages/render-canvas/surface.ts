import type { DrawOp, LegendSpan, Scene } from '../core/types.ts';
import { paint } from './painter.ts';
import { fontFor } from './theme.ts';
import type { Theme } from './theme.ts';

interface ReadoutRow {
  el: HTMLDivElement;
  /** structure signature: which spans are glued to the next */
  sig: string;
  spans: HTMLSpanElement[];
  colors: string[];
}

/**
 * Two stacked canvases: `base` (candles, axes, lane) and `overlay` (crosshair, flashes),
 * plus a DOM readout top-left that presents the Scene's legend lines as real text
 * (crisp, selectable by assistive tech's text tools, wraps instead of truncating).
 * The readout is generic: it draws whatever spans the core sends, with colours from the
 * theme's style tokens; it never parses or rewrites the text. Painters without a text
 * system (SVG, a plain canvas) draw `scene.legend.ops` instead.
 * Hovering repaints only the overlay and touches only readout nodes whose text changed.
 * Both canvases are devicePixelRatio-aware: backing store is CSS size × DPR.
 */
export class Surface {
  readonly root: HTMLDivElement;
  readonly base: HTMLCanvasElement;
  readonly overlay: HTMLCanvasElement;
  readonly liveButton: HTMLButtonElement;
  /** the legend readout (DOM, top-left) */
  readonly hud: HTMLDivElement;
  #doc: Document;
  #rows: ReadoutRow[] = [];
  #readoutKey = '';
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

    this.#doc = doc;
    this.hud = doc.createElement('div');
    this.hud.className = 'tape-hud';
    this.hud.setAttribute('aria-hidden', 'true'); // the root's aria-label already describes the chart
    Object.assign(this.hud.style, {
      position: 'absolute',
      top: '10px',
      left: '10px',
      zIndex: '2',
      maxWidth: 'calc(100% - 110px)',
      padding: '6px 10px',
      borderRadius: '8px',
      pointerEvents: 'none',
      display: 'none',
      flexDirection: 'column',
      gap: '2px',
      fontVariantNumeric: 'tabular-nums',
      fontWeight: '500',
      backdropFilter: 'blur(6px)',
    } as Partial<CSSStyleDeclaration>);
    root.appendChild(this.hud);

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

    const r = this.hud.style;
    r.fontFamily = theme.fontFamily;
    // the chart's own surface at 82%, so the readout reads as part of the chart, not a card on it
    r.background = `color-mix(in srgb, ${theme.colors.surface} 82%, transparent)`;
    r.border = `1px solid ${theme.colors.border}`;
    this.#readoutKey = ''; // colours come from the theme: repaint the readout
    for (const row of this.#rows) row.colors.length = 0;
  }

  paintBase(ops: readonly DrawOp[], theme: Theme): void {
    this.#paint(this.#bctx, ops, theme);
  }

  paintOverlay(ops: readonly DrawOp[], legend: Scene['legend'], theme: Theme): void {
    this.#paint(this.#octx, ops, theme);
    this.#renderReadout(legend.lines, theme);
  }

  /** Present the legend lines as DOM text. Rows and spans are reused; only changed text is written. */
  #renderReadout(lines: readonly (readonly LegendSpan[])[], theme: Theme): void {
    let key = '';
    for (const line of lines) {
      for (const sp of line) key += `${sp.style}\u0001${sp.text}${sp.glue ? '\u0002' : ''}\u0003`;
      key += '\u0004';
    }
    if (key === this.#readoutKey) return;
    this.#readoutKey = key;
    this.hud.style.display = lines.length ? 'flex' : 'none';
    const doc = this.#doc;
    lines.forEach((line, i) => {
      let row = this.#rows[i];
      if (!row) {
        const el = doc.createElement('div');
        Object.assign(el.style, { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: '10px', rowGap: '2px', lineHeight: '16px' });
        el.style.fontSize = i === 0 ? '12px' : '11px';
        this.hud.appendChild(el);
        row = { el, sig: '', spans: [], colors: [] };
        this.#rows.push(row);
      }
      row.el.style.display = 'flex';
      const sig = line.map((sp) => (sp.glue ? 'g' : 's')).join('');
      if (row.sig !== sig) {
        // a label and the span after it share a no-wrap group, so they never split across rows
        for (const g of Array.from(row.el.children)) g.remove();
        row.spans = [];
        row.colors = [];
        let group: HTMLSpanElement | null = null;
        for (const sp of line) {
          if (!group) {
            group = doc.createElement('span');
            Object.assign(group.style, { display: 'inline-flex', gap: '4px', whiteSpace: 'nowrap' });
            row.el.appendChild(group);
          }
          const node = doc.createElement('span');
          group.appendChild(node);
          row.spans.push(node);
          if (!sp.glue) group = null;
        }
        row.sig = sig;
      }
      line.forEach((sp, j) => {
        const node = row.spans[j];
        if (node.textContent !== sp.text) node.textContent = sp.text;
        const c = theme.colors[sp.style];
        if (row.colors[j] !== c) {
          row.colors[j] = c;
          node.style.color = c;
        }
      });
    });
    for (let i = lines.length; i < this.#rows.length; i++) this.#rows[i].el.style.display = 'none';
  }

  #paint(ctx: CanvasRenderingContext2D, ops: readonly DrawOp[], theme: Theme): void {
    ctx.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);
    ctx.clearRect(0, 0, this.#w, this.#h);
    paint(ctx, ops, theme);
  }

  /** Width of one digit in the axis font; the core lays out text with it (the painter draws digits at this advance). */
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
