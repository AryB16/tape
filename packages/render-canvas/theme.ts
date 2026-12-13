import type { FontToken, StyleToken } from '../core/types.ts';

/** Maps the Scene's style tokens to real colours and fonts. The only place colours live. */
export interface Theme {
  colors: Record<StyleToken, string>;
  fontFamily: string;
  fontSize: number;
}

export const DARK_THEME: Theme = {
  colors: {
    bg: '#0A0B0D',
    surface: '#111318',
    surface2: '#171A21',
    grid: 'rgba(255,255,255,0.04)',
    border: 'rgba(255,255,255,0.06)',
    text: '#EDEEF0',
    text2: '#9BA1AB',
    text3: '#5E6570',
    accent: '#5B8CFF',
    up: '#1FC07F',
    down: '#F0525E',
    warn: '#F5A524',
    crosshair: '#5E6570',
    laneOriginal: 'rgba(255,255,255,0.16)',
    lanePartial: 'rgba(255,255,255,0.07)',
    laneBackfill: '#5B8CFF',
    laneCorrected: '#F5A524',
    laneGap: '#F0525E',
    laneDropped: 'rgba(240,82,94,0.55)',
    gapFill: 'rgba(240,82,94,0.06)',
    trail: 'rgba(237,238,240,0.85)',
  },
  fontFamily: '"Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace',
  fontSize: 12,
};

export const LIGHT_THEME: Theme = {
  colors: {
    ...DARK_THEME.colors,
    bg: '#F4F5F7',
    surface: '#FFFFFF',
    surface2: '#F0F1F4',
    grid: 'rgba(0,0,0,0.05)',
    border: 'rgba(0,0,0,0.08)',
    text: '#14161A',
    text2: '#545A64',
    text3: '#8A909A',
    crosshair: '#8A909A',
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
  if (token === 'tag') return `500 ${Math.round(theme.fontSize * 0.75)}px ${theme.fontFamily}`;
  return `${theme.fontSize}px ${theme.fontFamily}`;
}

export type ThemeInput = 'dark' | 'light' | (Partial<Omit<Theme, 'colors'>> & { colors?: Partial<Theme['colors']> });

export function resolveTheme(t: ThemeInput | undefined): Theme {
  if (!t || t === 'dark') return DARK_THEME;
  if (t === 'light') return LIGHT_THEME;
  return { ...DARK_THEME, ...t, colors: { ...DARK_THEME.colors, ...(t.colors ?? {}) } };
}
