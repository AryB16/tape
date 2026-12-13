import { clampToData, pan as panTs, zoomAt, DEFAULT_SPACING } from './timescale.ts';
import type { SpacingLimits, TimeScale } from './timescale.ts';
import { TF_SECONDS } from './types.ts';
import type { Timeframe } from './types.ts';

/**
 * Everything about *what we are looking at*, as one plain object. Every action is a pure
 * function (state, input) → new state, so the same sequence of inputs always gives the same
 * view, in a test or on another platform.
 */
export interface Viewport {
  timeframe: Timeframe;
  plotWidth: number;
  plotHeight: number;
  time: TimeScale;
  /** when true, new bars keep the right edge glued to the newest bar */
  followLive: boolean;
  /** slots between the newest bar and the right edge while following */
  liveOffset: number;
  /** pointer position in plot coordinates, null when not hovering */
  crosshair: { x: number; y: number } | null;
}

/** Slots of the first and last bar of the active timeframe (undefined when empty). */
export interface Extent {
  firstSlot?: number;
  lastSlot?: number;
}

export const DEFAULT_LIVE_OFFSET = 6;
export const DEFAULT_BAR_SPACING = 8;

export function createViewport(timeframe: Timeframe, plotWidth: number, plotHeight: number, barSpacing = DEFAULT_BAR_SPACING): Viewport {
  return {
    timeframe,
    plotWidth,
    plotHeight,
    time: { barSpacing, rightSlot: 0 },
    followLive: true,
    liveOffset: DEFAULT_LIVE_OFFSET,
    crosshair: null,
  };
}

/** Re-glue to the newest bar if following. Call after any data change. */
export function syncLive(v: Viewport, e: Extent): Viewport {
  if (!v.followLive || e.lastSlot === undefined) return v;
  const rightSlot = e.lastSlot + v.liveOffset;
  if (rightSlot === v.time.rightSlot) return v;
  return { ...v, time: { ...v.time, rightSlot } };
}

export function pan(v: Viewport, dx: number, e: Extent): Viewport {
  return settle(v, panTs(v.time, dx), e);
}

export function zoom(v: Viewport, factor: number, anchorX: number, e: Extent, limits: SpacingLimits = DEFAULT_SPACING): Viewport {
  // While following live, zoom around the newest bar so it stays put; otherwise around the pointer.
  const anchor =
    v.followLive && e.lastSlot !== undefined
      ? Math.min(v.plotWidth, v.plotWidth - (v.time.rightSlot - e.lastSlot) * v.time.barSpacing)
      : anchorX;
  return settle(v, zoomAt(v.time, factor, anchor, v.plotWidth, limits), e);
}

export function resize(v: Viewport, plotWidth: number, plotHeight: number, e: Extent): Viewport {
  if (plotWidth === v.plotWidth && plotHeight === v.plotHeight) return v;
  // The right edge stays anchored (in time); a wider plot reveals more history on the left.
  const next = { ...v, plotWidth, plotHeight };
  return settle(next, next.time, e);
}

export function setTimeframe(v: Viewport, tf: Timeframe, e: Extent): Viewport {
  if (tf === v.timeframe) return v;
  // Same bar spacing (so candles keep their size), same right-edge *time* when browsing history.
  const rightTime = v.time.rightSlot * TF_SECONDS[v.timeframe];
  const next: Viewport = { ...v, timeframe: tf, time: { ...v.time, rightSlot: rightTime / TF_SECONDS[tf] } };
  if (next.followLive) return syncLive(next, e);
  return settle(next, next.time, e);
}

export function scrollToLive(v: Viewport, e: Extent): Viewport {
  return syncLive({ ...v, followLive: true, liveOffset: DEFAULT_LIVE_OFFSET }, e);
}

/** Fit the last `bars` bars into the plot. */
export function fitBars(v: Viewport, bars: number, e: Extent, limits: SpacingLimits = DEFAULT_SPACING): Viewport {
  const spacing = Math.min(limits.max, Math.max(limits.min, v.plotWidth / (bars + DEFAULT_LIVE_OFFSET)));
  return syncLive({ ...v, followLive: true, liveOffset: DEFAULT_LIVE_OFFSET, time: { ...v.time, barSpacing: spacing } }, e);
}

export function setCrosshair(v: Viewport, pos: { x: number; y: number } | null): Viewport {
  if (pos === v.crosshair) return v;
  if (pos && v.crosshair && pos.x === v.crosshair.x && pos.y === v.crosshair.y) return v;
  return { ...v, crosshair: pos };
}

/**
 * Clamp to the data and decide whether we're following live: we follow whenever the newest
 * bar is fully on screen. Pan it out past the right edge and new bars stop moving the view,
 * so live data never yanks you away from what you're reading.
 */
function settle(v: Viewport, ts: TimeScale, e: Extent): Viewport {
  const t = clampToData(ts, v.plotWidth, e.firstSlot, e.lastSlot);
  if (e.lastSlot === undefined) return { ...v, time: t };
  const offset = t.rightSlot - e.lastSlot;
  const following = offset >= 0.5;
  return { ...v, time: t, followLive: following, liveOffset: following ? offset : v.liveOffset };
}
