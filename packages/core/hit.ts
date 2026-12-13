import { slotToX, xToSlot } from './timescale.ts';
import { priceToY, yToPrice } from './pricescale.ts';
import type { PriceScale } from './pricescale.ts';
import type { Series } from './series.ts';
import type { Viewport } from './viewport.ts';

export interface Hit {
  /** integer slot under the pointer */
  slot: number;
  /** bucket start time of that slot */
  time: number;
  /** index into the active series, or -1 if the slot is empty (gap / future) */
  index: number;
  /** crosshair position after snapping: x to the slot centre, y to the close (magnet) or free */
  x: number;
  y: number;
  price: number;
}

/**
 * Pointer (plot coords) → slot, bar and price. With `magnet`, y snaps to the bar's close,
 * because a free crosshair reads a price nobody traded.
 */
export function hitTest(
  x: number,
  y: number,
  v: Viewport,
  s: Series,
  tfSeconds: number,
  ps: PriceScale | null,
  plotTop: number,
  magnet: boolean,
): Hit {
  const slot = Math.round(xToSlot(x, v.time, v.plotWidth));
  const time = slot * tfSeconds;
  const index = s.indexOf(time);
  const sx = slotToX(slot, v.time, v.plotWidth);
  let sy = y;
  let price = ps ? yToPrice(y, ps, plotTop, v.plotHeight) : NaN;
  if (magnet && index >= 0 && ps) {
    price = s.close[index];
    sy = priceToY(price, ps, plotTop, v.plotHeight);
  }
  return { slot, time, index, x: sx, y: sy, price };
}
