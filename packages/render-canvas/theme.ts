import type { FontToken, StyleToken } from '../core/types.ts';

/** Maps the Scene's style tokens to real colours and fonts. The only place colours live. */
export interface Theme {
  colors: Record<StyleToken, string>;
  fontFamily: string;
  fontSize: number;
}

export const DARK_THEME: Theme = {
  colors: {
    bg: '#090B0F',
    surface: '#0E1117',
    surface2: '#151A23',
    grid: 'rgba(255,255,255,0.07)',
    border: 'rgba(255,255,255,0.06)',
    text: '#EDEEF0',
    text2: '#9BA1AB',
    text3: '#7D838E',
    accent: '#5AB8FF',
    up: '#2BD9A1',
    down: '#FF5A6E',
    warn: '#F2B33D',
    crosshair: '#7D838E',
    laneOriginal: 'rgba(255,255,255,0.2)',
    lanePartial: 'rgba(255,255,255,0.07)',
    laneBackfill: '#5AB8FF',
    laneCorrected: '#F2B33D',
    laneGap: '#FF5A6E',
    laneDropped: 'rgba(255,90,110,0.6)',
    gapFill: 'rgba(255,90,110,0.06)',
    trail: 'rgba(237,238,240,0.85)',
  },
  // Manrope, the page's face. Canvas text has no font-variant-numeric, so the painter gives every
  // digit the same advance itself (see painter.ts): labels don't jitter as prices tick.
  fontFamily: '"Manrope", ui-rounded, "SF Pro Rounded", system-ui, -apple-system, "Segoe UI", sans-serif',
  fontSize: 12,
};

export const LIGHT_THEME: Theme = {
  colors: {
    ...DARK_THEME.colors,
    bg: '#F4F5F7',
    surface: '#FFFFFF',
    surface2: '#F0F1F4',
    grid: 'rgba(0,0,0,0.07)',
    border: 'rgba(0,0,0,0.08)',
    text: '#14161A',
    text2: '#545A64',
    text3: '#686E78',
    crosshair: '#686E78',
    up: '#0E9F66',
    down: '#D93A47',
    laneOriginal: 'rgba(0,0,0,0.14)',
    lanePartial: 'rgba(0,0,0,0.04)',
    gapFill: 'rgba(217,58,71,0.06)',
    trail: 'rgba(20,22,26,0.8)',
  },
  fontFamily: DARK_THEME.fontFamily,
  fontSize: 12,
};

export function fontFor(theme: Theme, token: FontToken): string {
  if (token === 'tag') return `600 ${Math.round(theme.fontSize * 0.75)}px ${theme.fontFamily}`;
  return `500 ${theme.fontSize}px ${theme.fontFamily}`;
}

export type ThemeInput = 'dark' | 'light' | (Partial<Omit<Theme, 'colors'>> & { colors?: Partial<Theme['colors']> });

export function resolveTheme(t: ThemeInput | undefined): Theme {
  if (!t || t === 'dark') return DARK_THEME;
  if (t === 'light') return LIGHT_THEME;
  return { ...DARK_THEME, ...t, colors: { ...DARK_THEME.colors, ...(t.colors ?? {}) } };
}
