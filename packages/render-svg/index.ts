// A second renderer: the same Scene the canvas paints, as an SVG string. Pure TypeScript, no
// DOM, so it runs in Node (snapshots, server-side previews, tests). Together with
// render-canvas it shows the core is renderer-agnostic: a Flutter CustomPainter would be the
// third consumer of the same draw list.
import type { DrawOp, Scene } from '../core/types.ts';
import { resolveTheme } from '../render-canvas/theme.ts';
import type { Theme, ThemeInput } from '../render-canvas/theme.ts';

export interface SvgOptions {
  theme?: ThemeInput;
  /** include the overlay layer (crosshair, legend, lane tooltip, change flash); default true */
  overlay?: boolean;
}

/** Fixed precision keeps output small and byte-stable for golden tests. */
const n = (v: number): string => String(Math.round(v * 100) / 100);

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const ANCHOR = { left: 'start', center: 'middle', right: 'end' } as const;
const BASELINE = { top: 'hanging', middle: 'central', bottom: 'text-after-edge' } as const;

export function sceneToSvg(scene: Scene, opts: SvgOptions = {}): string {
  const theme = resolveTheme(opts.theme);
  const { width: W, height: H } = scene.layout;
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(W)}" height="${n(H)}" viewBox="0 0 ${n(W)} ${n(H)}" font-family="${esc(theme.fontFamily)}" font-size="${theme.fontSize}" font-weight="500" style="font-variant-numeric:tabular-nums">`,
    `<rect width="${n(W)}" height="${n(H)}" fill="${theme.colors.surface}"/>`,
  );
  const clip = { id: 0 };
  out.push('<g id="base">', ...ops(scene.base, theme, clip), '</g>');
  if (opts.overlay !== false) out.push('<g id="overlay">', ...ops(scene.overlay, theme, clip), ...ops(scene.legend.ops, theme, clip), '</g>');
  out.push('</svg>');
  return out.join('\n') + '\n';
}

function opacity(a: number | undefined, attr: string): string {
  return a === undefined || a === 1 ? '' : ` ${attr}="${n(a)}"`;
}

function textAttrs(theme: Theme, font: string): string {
  return font === 'tag' ? ` font-size="${Math.round(theme.fontSize * 0.75)}" font-weight="600"` : '';
}

function ops(list: readonly DrawOp[], theme: Theme, clip: { id: number }): string[] {
  const c = theme.colors;
  const out: string[] = [];
  for (const op of list) {
    switch (op.op) {
      case 'rects': {
        const a = op.xywh;
        if (!a.length) break;
        let d = '';
        for (let i = 0; i < a.length; i += 4) d += `M${n(a[i])} ${n(a[i + 1])}h${n(a[i + 2])}v${n(a[i + 3])}h${n(-a[i + 2])}z`;
        out.push(`<path d="${d}" fill="${c[op.style]}"${opacity(op.alpha, 'fill-opacity')}/>`);
        break;
      }
      case 'segments': {
        const a = op.xy;
        if (!a.length) break;
        let d = '';
        for (let i = 0; i < a.length; i += 4) d += `M${n(a[i])} ${n(a[i + 1])}L${n(a[i + 2])} ${n(a[i + 3])}`;
        const dash = op.dash?.length ? ` stroke-dasharray="${op.dash.join(' ')}"` : '';
        out.push(`<path d="${d}" fill="none" stroke="${c[op.style]}" stroke-width="${n(op.width)}"${dash}${opacity(op.alpha, 'stroke-opacity')}/>`);
        break;
      }
      case 'polyline': {
        const a = op.xy;
        let d = '';
        let pen = false;
        for (let i = 0; i < a.length; i += 2) {
          if (Number.isNaN(a[i]) || Number.isNaN(a[i + 1])) {
            pen = false;
            continue;
          }
          d += `${pen ? 'L' : 'M'}${n(a[i])} ${n(a[i + 1])}`;
          pen = true;
        }
        if (d) out.push(`<path d="${d}" fill="none" stroke="${c[op.style]}" stroke-width="${n(op.width)}" stroke-linejoin="round"${opacity(op.alpha, 'stroke-opacity')}/>`);
        break;
      }
      case 'text':
        out.push(
          `<text x="${n(op.x)}" y="${n(op.y)}" fill="${c[op.style]}" text-anchor="${ANCHOR[op.align]}" dominant-baseline="${BASELINE[op.baseline]}"${textAttrs(theme, op.font)}>${esc(op.text)}</text>`,
        );
        break;
      case 'label': {
        const tx = op.align === 'left' ? op.x + 8 : op.align === 'right' ? op.x + op.w - 8 : op.x + op.w / 2;
        out.push(
          `<rect x="${n(op.x)}" y="${n(op.y)}" width="${n(op.w)}" height="${n(op.h)}" fill="${c[op.bg]}"/>`,
          `<text x="${n(tx)}" y="${n(op.y + op.h / 2 + 0.5)}" fill="${c[op.style]}" text-anchor="${ANCHOR[op.align]}" dominant-baseline="central"${textAttrs(theme, op.font)}>${esc(op.text)}</text>`,
        );
        break;
      }
      case 'clip': {
        const id = `c${clip.id++}`;
        out.push(`<clipPath id="${id}"><rect x="${n(op.x)}" y="${n(op.y)}" width="${n(op.w)}" height="${n(op.h)}"/></clipPath>`, `<g clip-path="url(#${id})">`);
        break;
      }
      case 'unclip':
        out.push('</g>');
        break;
    }
  }
  return out;
}
