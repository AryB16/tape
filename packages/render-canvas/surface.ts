import type { DrawOp } from '../core/types.ts';
import { paint } from './painter.ts';
import { fontFor } from './theme.ts';
import type { Theme } from './theme.ts';

interface HudRefs {
  box: HTMLDivElement;
  row1: HTMLDivElement;
  vals: [HTMLSpanElement, HTMLSpanElement, HTMLSpanElement, HTMLSpanElement];
  keys: [HTMLSpanElement, HTMLSpanElement, HTMLSpanElement, HTMLSpanElement];
  delta: HTMLSpanElement;
  row2: HTMLDivElement;
  emaWrap: HTMLSpanElement;
  emaDot: HTMLElement;
  emaText: HTMLSpanElement;
  sep: HTMLSpanElement;
  path: HTMLSpanElement;
  gapRow: HTMLDivElement;
  gapTime: HTMLSpanElement;
  gapMsg: HTMLSpanElement;
  notes: [HTMLDivElement, HTMLDivElement];
}

/**
 * Two stacked canvases: `base` (candles, axes, lane) and `overlay` (crosshair, flashes),
 * plus a crisp top-left floating DOM HUD for OHLC / EMA / tick-path readouts.
 * Hovering repaints only the overlay and mutates only changed HUD text nodes.
 * Both canvases are devicePixelRatio-aware: backing store is CSS size × DPR.
 */
export class Surface {
  readonly root: HTMLDivElement;
  readonly base: HTMLCanvasElement;
  readonly overlay: HTMLCanvasElement;
  readonly liveButton: HTMLButtonElement;
  readonly hud: HTMLDivElement;
  #hud: HudRefs;
  #hudCache = {
    mode: '' as '' | 'empty' | 'gap' | 'bar',
    o: '',
    h: '',
    l: '',
    c: '',
    delta: '',
    deltaColor: '',
    ema: '',
    path: '',
    row2: false,
    sep: false,
    gapTime: '',
    gapMsg: '',
    gapColor: '',
    n0: '',
    n0Color: '',
    n1: '',
    n1Color: '',
  };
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
      Object.assign(c.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        display: 'block',
        fontVariantNumeric: 'tabular-nums',
        fontFeatureSettings: '"tnum"',
      });
      root.appendChild(c);
      return c;
    };
    this.base = mk();
    this.overlay = mk();
    this.overlay.style.pointerEvents = 'none';

    this.#hud = Surface.#buildHud(doc);
    this.hud = this.#hud.box;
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
    for (const ctx of [this.#bctx, this.#octx] as (CanvasRenderingContext2D & { fontVariantNumeric?: string })[]) {
      ctx.fontVariantNumeric = 'tabular-nums';
    }
  }

  static #buildHud(doc: Document): HudRefs {
    const el = <K extends 'div' | 'span' | 'i'>(tag: K, cls: string, css: Record<string, string>) => {
      const node = doc.createElement(tag);
      node.setAttribute('class', cls);
      Object.assign(node.style, css);
      return node;
    };
    const box = el('div', 'tape-hud', {
      position: 'absolute',
      top: '12px',
      left: '12px',
      zIndex: '2',
      maxWidth: 'calc(100% - 106px)',
      padding: '6px 10px',
      borderRadius: '8px',
      background: 'rgba(10, 11, 13, 0.72)',
      webkitBackdropFilter: 'blur(6px)',
      backdropFilter: 'blur(6px)',
      border: '1px solid rgba(255, 255, 255, 0.06)',
      pointerEvents: 'none',
      display: 'none',
      flexDirection: 'column',
      gap: '3px',
      fontVariantNumeric: 'tabular-nums',
    });
    box.setAttribute('aria-hidden', 'true');

    const row1 = el('div', 'tape-hud-row1', {
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'baseline',
      columnGap: '8px',
      rowGap: '2px',
      lineHeight: '16px',
    });

    const labels = ['O', 'H', 'L', 'C'] as const;
    const keys: HTMLSpanElement[] = [];
    const vals: HTMLSpanElement[] = [];
    for (const lbl of labels) {
      const pair = el('span', 'tape-hud-pair', {
        display: 'inline-flex',
        alignItems: 'baseline',
        gap: '3px',
        whiteSpace: 'nowrap',
      });
      const k = el('span', 'tape-hud-k', {
        fontSize: '11px',
        color: '#5E6570',
      });
      k.textContent = lbl;
      const v = el('span', 'tape-hud-v', {
        fontSize: '12px',
        fontWeight: '500',
        color: '#EDEEF0',
        fontVariantNumeric: 'tabular-nums',
      });
      pair.appendChild(k);
      pair.appendChild(v);
      row1.appendChild(pair);
      keys.push(k);
      vals.push(v);
    }

    const delta = el('span', 'tape-hud-delta', {
      fontSize: '12px',
      fontWeight: '500',
      minWidth: '7.5ch',
      whiteSpace: 'nowrap',
      fontVariantNumeric: 'tabular-nums',
    });
    row1.appendChild(delta);

    const row2 = el('div', 'tape-hud-row2', {
      display: 'none',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: '6px',
      rowGap: '2px',
      fontSize: '11px',
      lineHeight: '15px',
      color: '#9BA1AB',
      fontVariantNumeric: 'tabular-nums',
    });

    const emaWrap = el('span', 'tape-hud-ema', {
      display: 'none',
      alignItems: 'center',
      gap: '5px',
      whiteSpace: 'nowrap',
    });
    const emaDot = el('i', 'tape-hud-dot', {
      width: '6px',
      height: '6px',
      borderRadius: '50%',
      background: '#5AB8FF',
      flex: 'none',
    });
    const emaText = el('span', 'tape-hud-ema-val', {
      color: '#9BA1AB',
      fontVariantNumeric: 'tabular-nums',
    });
    emaWrap.appendChild(emaDot);
    emaWrap.appendChild(emaText);

    const sep = el('span', 'tape-hud-sep', {
      display: 'none',
      color: '#5E6570',
    });
    sep.textContent = '·';

    const path = el('span', 'tape-hud-path', {
      display: 'none',
      color: '#9BA1AB',
      whiteSpace: 'nowrap',
      fontVariantNumeric: 'tabular-nums',
    });

    row2.appendChild(emaWrap);
    row2.appendChild(sep);
    row2.appendChild(path);

    const gapRow = el('div', 'tape-hud-gap', {
      display: 'none',
      flexWrap: 'wrap',
      alignItems: 'baseline',
      columnGap: '8px',
      rowGap: '2px',
      fontSize: '12px',
      lineHeight: '16px',
    });
    const gapTime = el('span', 'tape-hud-gap-time', { color: '#9BA1AB' });
    const gapMsg = el('span', 'tape-hud-gap-msg', {});
    gapRow.appendChild(gapTime);
    gapRow.appendChild(gapMsg);

    const mkNote = () =>
      el('div', 'tape-hud-note', {
        display: 'none',
        fontSize: '11px',
        lineHeight: '15px',
      });
    const notes: [HTMLDivElement, HTMLDivElement] = [mkNote(), mkNote()];

    box.appendChild(row1);
    box.appendChild(row2);
    box.appendChild(gapRow);
    box.appendChild(notes[0]);
    box.appendChild(notes[1]);

    return {
      box,
      row1,
      vals: vals as [HTMLSpanElement, HTMLSpanElement, HTMLSpanElement, HTMLSpanElement],
      keys: keys as [HTMLSpanElement, HTMLSpanElement, HTMLSpanElement, HTMLSpanElement],
      delta,
      row2,
      emaWrap,
      emaDot,
      emaText,
      sep,
      path,
      gapRow,
      gapTime,
      gapMsg,
      notes,
    };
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

    const h = this.#hud;
    h.box.style.fontFamily = theme.fontFamily;
    const isLight = theme.colors.surface === '#FFFFFF';
    h.box.style.background = isLight ? 'rgba(255, 255, 255, 0.82)' : 'rgba(10, 11, 13, 0.72)';
    h.box.style.borderColor = isLight ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.06)';
    const keyCol = isLight ? theme.colors.text3 : '#5E6570';
    const valCol = isLight ? theme.colors.text : '#EDEEF0';
    const subCol = isLight ? theme.colors.text2 : '#9BA1AB';
    for (const k of h.keys) k.style.color = keyCol;
    for (const v of h.vals) v.style.color = valCol;
    h.row2.style.color = subCol;
    h.emaText.style.color = subCol;
    h.path.style.color = subCol;
    h.sep.style.color = keyCol;
    h.emaDot.style.background = theme.colors.accent;
    h.gapTime.style.color = subCol;
  }

  paintBase(ops: readonly DrawOp[], theme: Theme): void {
    this.#paint(this.#bctx, ops, theme);
  }

  paintOverlay(ops: readonly DrawOp[], theme: Theme): void {
    const canvasOps: DrawOp[] = [];
    const legendOps: Extract<DrawOp, { op: 'text' }>[] = [];
    for (const op of ops) {
      if (op.op === 'text' && op.font === 'legend') {
        legendOps.push(op);
      } else if (op.op === 'rects' && op.style === 'surface') {
        // skip the old canvas legend backdrop; the floating DOM HUD renders it
      } else {
        canvasOps.push(op);
      }
    }
    this.#updateHud(legendOps, theme);
    this.#paint(this.#octx, canvasOps, theme);
  }

  #updateHud(ops: readonly Extract<DrawOp, { op: 'text' }>[], theme: Theme): void {
    const h = this.#hud;
    const c = this.#hudCache;
    if (ops.length === 0) {
      if (c.mode !== 'empty') {
        c.mode = 'empty';
        c.row2 = false;
        h.box.style.display = 'none';
      }
      return;
    }

    // Gap hover: 2 spans (timestamp + "No data...")
    if (ops[0].text !== 'O') {
      if (c.mode !== 'gap') {
        c.mode = 'gap';
        c.row2 = false;
        h.box.style.display = 'flex';
        h.row1.style.display = 'none';
        h.row2.style.display = 'none';
        h.notes[0].style.display = 'none';
        h.notes[1].style.display = 'none';
        h.gapRow.style.display = 'flex';
        c.n0 = c.n1 = '';
      }
      const gt = ops[0]?.text ?? '';
      const gm = ops[1]?.text ?? '';
      const gc = theme.colors[ops[1]?.style ?? 'text3'];
      if (c.gapTime !== gt) {
        c.gapTime = gt;
        h.gapTime.textContent = gt;
      }
      if (c.gapMsg !== gm) {
        c.gapMsg = gm;
        h.gapMsg.textContent = gm;
      }
      if (c.gapColor !== gc) {
        c.gapColor = gc;
        h.gapMsg.style.color = gc;
      }
      return;
    }

    if (c.mode !== 'bar') {
      c.mode = 'bar';
      h.box.style.display = 'flex';
      h.gapRow.style.display = 'none';
      h.row1.style.display = 'flex';
    }

    const o = ops[1]?.text ?? '';
    const hi = ops[3]?.text ?? '';
    const lo = ops[5]?.text ?? '';
    const cl = ops[7]?.text ?? '';
    const dl = ops[8]?.text ?? '';
    const dc = theme.colors[ops[8]?.style ?? 'text2'];

    if (c.o !== o) {
      c.o = o;
      h.vals[0].textContent = o;
    }
    if (c.h !== hi) {
      c.h = hi;
      h.vals[1].textContent = hi;
    }
    if (c.l !== lo) {
      c.l = lo;
      h.vals[2].textContent = lo;
    }
    if (c.c !== cl) {
      c.c = cl;
      h.vals[3].textContent = cl;
    }
    if (c.delta !== dl) {
      c.delta = dl;
      h.delta.textContent = dl;
    }
    if (c.deltaColor !== dc) {
      c.deltaColor = dc;
      h.delta.style.color = dc;
    }

    let ema = '';
    let path = '';
    let n0 = '';
    let n0Col = '';
    let n1 = '';
    let n1Col = '';

    for (let i = 9; i < ops.length; i++) {
      const op = ops[i];
      if (op.text.startsWith('EMA ') && i + 1 < ops.length) {
        ema = `${op.text} ${ops[i + 1].text}`;
        i++;
      } else if (op.text === 'Path' && i + 1 < ops.length) {
        const clean = ops[i + 1].text
          .replace(/high came fir.*$/, 'high → low')
          .replace(/low came fir.*$/, 'low → high');
        path = `Path: ${clean}`;
        i++;
      } else if (!n0) {
        n0 = op.text;
        n0Col = theme.colors[op.style];
      } else if (!n1) {
        n1 = op.text;
        n1Col = theme.colors[op.style];
      }
    }

    const hasEma = ema.length > 0;
    const hasPath = path.length > 0;
    const showRow2 = hasEma || hasPath;
    const showSep = hasEma && hasPath;

    if (c.row2 !== showRow2) {
      c.row2 = showRow2;
      h.row2.style.display = showRow2 ? 'flex' : 'none';
    }
    if (c.ema !== ema) {
      const was = c.ema.length > 0;
      c.ema = ema;
      if (was !== hasEma) h.emaWrap.style.display = hasEma ? 'inline-flex' : 'none';
      if (hasEma) h.emaText.textContent = ema;
    }
    if (c.sep !== showSep) {
      c.sep = showSep;
      h.sep.style.display = showSep ? 'inline' : 'none';
    }
    if (c.path !== path) {
      const was = c.path.length > 0;
      c.path = path;
      if (was !== hasPath) h.path.style.display = hasPath ? 'inline' : 'none';
      if (hasPath) h.path.textContent = path;
    }

    if (c.n0 !== n0) {
      const was = c.n0.length > 0;
      const now = n0.length > 0;
      c.n0 = n0;
      if (was !== now) h.notes[0].style.display = now ? 'block' : 'none';
      if (now) h.notes[0].textContent = n0;
    }
    if (n0 && c.n0Color !== n0Col) {
      c.n0Color = n0Col;
      h.notes[0].style.color = n0Col;
    }
    if (c.n1 !== n1) {
      const was = c.n1.length > 0;
      const now = n1.length > 0;
      c.n1 = n1;
      if (was !== now) h.notes[1].style.display = now ? 'block' : 'none';
      if (now) h.notes[1].textContent = n1;
    }
    if (n1 && c.n1Color !== n1Col) {
      c.n1Color = n1Col;
      h.notes[1].style.color = n1Col;
    }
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
