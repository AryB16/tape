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
        ctx.textAlign = op.align;
        ctx.textBaseline = op.baseline;
        ctx.fillText(op.text, op.x, op.y);
        break;
      case 'label':
        ctx.fillStyle = c[op.bg];
        ctx.fillRect(op.x, op.y, op.w, op.h);
        ctx.font = fontFor(theme, op.font);
        ctx.fillStyle = c[op.style];
        ctx.textBaseline = 'middle';
        ctx.textAlign = op.align;
        ctx.fillText(op.text, op.align === 'left' ? op.x + 8 : op.align === 'right' ? op.x + op.w - 8 : op.x + op.w / 2, op.y + op.h / 2 + 0.5);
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
