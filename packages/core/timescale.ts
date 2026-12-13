/**
 * Horizontal mapping. Time is measured in *slots*: slot = bucketTime / timeframeSeconds.
 * Slots are continuous, so a missing bucket keeps its place on screen (see DECISIONS.md:
 * "continuous slots, not ordinal").
 *
 *   x(slot) = plotWidth - (rightSlot - slot) * barSpacing      (candle centre)
 *
 * `rightSlot` is the (fractional) slot at the plot's right edge. All functions are pure.
 */
export interface TimeScale {
  /** px per slot */
  barSpacing: number;
  /** fractional slot at the right edge of the plot */
  rightSlot: number;
}

export interface SpacingLimits {
  min: number;
  max: number;
}

export const DEFAULT_SPACING: SpacingLimits = { min: 1.5, max: 64 };

export function slotToX(slot: number, ts: TimeScale, plotWidth: number): number {
  return plotWidth - (ts.rightSlot - slot) * ts.barSpacing;
}

export function xToSlot(x: number, ts: TimeScale, plotWidth: number): number {
  return ts.rightSlot - (plotWidth - x) / ts.barSpacing;
}

/** Slots that intersect the plot, with one extra on each side (so edge candles aren't cut off). */
export function visibleSlots(ts: TimeScale, plotWidth: number): { from: number; to: number } {
  return {
    from: Math.floor(xToSlot(0, ts, plotWidth)) - 1,
    to: Math.ceil(ts.rightSlot) + 1,
  };
}

/** Zoom by `factor` (>1 = in) keeping the slot under `anchorX` fixed on screen. */
export function zoomAt(
  ts: TimeScale,
  factor: number,
  anchorX: number,
  plotWidth: number,
  limits: SpacingLimits = DEFAULT_SPACING,
): TimeScale {
  const spacing = clamp(ts.barSpacing * factor, limits.min, limits.max);
  if (spacing === ts.barSpacing) return ts;
  const anchorSlot = xToSlot(anchorX, ts, plotWidth);
  return { barSpacing: spacing, rightSlot: anchorSlot + (plotWidth - anchorX) / spacing };
}

/** Drag by dx px (positive = content moves right = look further into the past). */
export function pan(ts: TimeScale, dx: number): TimeScale {
  return { barSpacing: ts.barSpacing, rightSlot: ts.rightSlot - dx / ts.barSpacing };
}

/**
 * Keep at least `minBars` of data on screen: you can't scroll the whole series out of view
 * in either direction.
 */
export function clampToData(
  ts: TimeScale,
  plotWidth: number,
  firstSlot: number | undefined,
  lastSlot: number | undefined,
  minBars = 3,
): TimeScale {
  if (firstSlot === undefined || lastSlot === undefined) return ts;
  const span = plotWidth / ts.barSpacing;
  const lo = firstSlot + minBars - 0.5;
  const hi = Math.max(lo, lastSlot + span - minBars + 0.5);
  const r = clamp(ts.rightSlot, lo, hi);
  return r === ts.rightSlot ? ts : { barSpacing: ts.barSpacing, rightSlot: r };
}

/**
 * Inertia after a fling. Velocity in px/ms decays exponentially (time constant `tau` ms), so
 * the distance travelled is v0 * tau regardless of frame rate. Returns the dx for this frame
 * and the new velocity (0 when it has effectively stopped).
 */
export function inertiaStep(velocity: number, dtMs: number, tau = 325): { dx: number; velocity: number } {
  const decay = Math.exp(-dtMs / tau);
  const next = velocity * decay;
  const dx = velocity * tau * (1 - decay);
  return { dx, velocity: Math.abs(next) < 0.01 ? 0 : next };
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
