import type { DrawOp } from '../core/types.ts';
import { fontFor } from './theme.ts';
import type { Theme } from './theme.ts';

/**
 * Paints a list of draw ops onto a 2D context. This (plus input.ts) is the whole surface a
 * Flutter port rewrites: each op maps to one Canvas call (drawRect, drawLine, drawPath,
 * TextPainter).
 */
export function paint(ctx: CanvasRenderingContext2D, ops: readonly DrawOp[], theme: Theme): void {
  const c = theme.colors;
  const widths = new Map<string, number>(); // per paint: a web font that loads later re-measures
  for (const op of ops) {
    switch (op.op) {
      case 'rects': {
        const a = op.xywh;
        if (!a.length) break;
        ctx.globalAlpha = op.alpha ?? 1;
        ctx.fillStyle = c[op.style];
        for (let i = 0; i < a.length; i += 4) ctx.fillRect(a[i], a[i + 1], a[i + 2], a[i + 3]);
        ctx.globalAlpha = 1;
        break;
      }
      case 'segments': {
        const a = op.xy;
        if (!a.length) break;
        ctx.globalAlpha = op.alpha ?? 1;
        ctx.strokeStyle = c[op.style];
        ctx.lineWidth = op.width;
        ctx.setLineDash(op.dash ?? []);
        ctx.beginPath();
        for (let i = 0; i < a.length; i += 4) {
          ctx.moveTo(a[i], a[i + 1]);
          ctx.lineTo(a[i + 2], a[i + 3]);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        break;
      }
      case 'polyline': {
        const a = op.xy;
        if (a.length < 4) break;
        ctx.globalAlpha = op.alpha ?? 1;
        ctx.strokeStyle = c[op.style];
        ctx.lineWidth = op.width;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        let pen = false;
        for (let i = 0; i < a.length; i += 2) {
          const x = a[i];
          const y = a[i + 1];
          if (Number.isNaN(x) || Number.isNaN(y)) {
            pen = false;
            continue;
          }
          if (pen) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
          pen = true;
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
        break;
      }
      case 'text':
        ctx.font = fontFor(theme, op.font);
        ctx.fillStyle = c[op.style];
        ctx.textBaseline = op.baseline;
        fillTabular(ctx, op.text, op.x, op.y, op.align, widths);
        break;
      case 'label':
        ctx.fillStyle = c[op.bg];
        ctx.fillRect(op.x, op.y, op.w, op.h);
        ctx.font = fontFor(theme, op.font);
        ctx.fillStyle = c[op.style];
        ctx.textBaseline = 'middle';
        fillTabular(ctx, op.text, op.align === 'left' ? op.x + 8 : op.align === 'right' ? op.x + op.w - 8 : op.x + op.w / 2, op.y + op.h / 2 + 0.5, op.align, widths);
        break;
      case 'clip':
        ctx.save();
        ctx.beginPath();
        ctx.rect(op.x, op.y, op.w, op.h);
        ctx.clip();
        break;
      case 'unclip':
        ctx.restore();
        break;
    }
  }
}

/**
 * fillText with tabular figures. Canvas has no font-variant-numeric, and the UI face's digits are
 * proportional ("1111" is two thirds the width of "0000"), so a ticking price would shift its
 * neighbours. Every digit gets the advance of "0" (the width the core lays text out with) and is
 * centred in it; other characters keep their own width. A Flutter port gets this for free with
 * FontFeature.tabularFigures().
 */
function fillTabular(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  align: CanvasTextAlign,
  widths: Map<string, number>,
): void {
  const w = (ch: string): number => {
    const k = ctx.font + '\u0000' + ch;
    let v = widths.get(k);
    if (v === undefined) widths.set(k, (v = ctx.measureText(ch).width));
    return v;
  };
  const cell = w('0');
  let total = 0;
  for (const ch of text) total += ch >= '0' && ch <= '9' ? cell : w(ch);
  let pen = align === 'right' || align === 'end' ? x - total : align === 'center' ? x - total / 2 : x;
  ctx.textAlign = 'left';
  for (const ch of text) {
    if (ch >= '0' && ch <= '9') {
      ctx.fillText(ch, pen + (cell - w(ch)) / 2, y);
      pen += cell;
    } else {
      ctx.fillText(ch, pen, y);
      pen += w(ch);
    }
  }
}
