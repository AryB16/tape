// Plain data types shared by every layer. No classes with behaviour here, so a Dart/Kotlin
// port can copy these 1:1 as records/data classes.

export type Timeframe = '1m' | '5m' | '15m' | '1h';

export const TF_SECONDS: Readonly<Record<Timeframe, number>> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
};

export const TIMEFRAMES: readonly Timeframe[] = ['1m', '5m', '15m', '1h'];

/** One OHLC bar. `time` is the bucket start in UTC seconds. */
export interface Bar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

/**
 * One trade/price event. `time` is UTC seconds (may be fractional, may be floored to the minute
 * by the provider). `receivedAt` (ms) is used for ordering inside a bucket when present,
 * because provider timestamps can be coarser than the event rate.
 */
export interface Tick {
  time: number;
  price: number;
  volume?: number;
  receivedAt?: number;
  /**
   * Per-symbol sequence number from the feed (our relay adds one). When present it is the
   * dedupe key, and a jump means messages were dropped in transit.
   */
  seq?: number;
}

/** Where a bar's values came from. Drives the data-integrity lane. Bit flags. */
export const Provenance = {
  original: 0,
  /** filled in after a reconnect / out of band */
  backfill: 1,
  /** changed after it was first shown: late tick, out-of-order bar, replaced older bar */
  corrected: 2,
  /** derived bucket that is missing some base bars inside it */
  partial: 4,
  /** the feed's sequence number jumped while this bar was forming: messages were lost */
  dropped: 8,
} as const;

export type BarSource = 'live' | 'backfill';

/**
 * A hole in the data. [from, to) in UTC seconds, in base-timeframe buckets.
 * - 'no-data': buckets with no bar at all.
 * - 'dropped': the feed's sequence number jumped, so the bars in [from, to) exist but are
 *   missing messages; they stay flagged until a backfill bar confirms or replaces them.
 * - 'healed': an earlier 'dropped' gap was closed by the missing messages arriving late
 *   (reordering, not loss); the flag is cleared.
 */
export interface Gap {
  from: number;
  to: number;
  /** number of base buckets affected */
  bars: number;
  reason: 'no-data' | 'dropped' | 'healed';
  /** for 'dropped': how many messages were skipped (null if the jump is too large to be a count, e.g. relay restart) */
  missing?: number | null;
}

export type CorrectionKind =
  | 'late-tick' // tick for an older bucket merged in
  | 'late-bar' // bar inserted behind the last bar
  | 'replaced' // existing older bar got different values
  | 'gap-filled'; // a missing bucket got data

export interface Correction {
  kind: CorrectionKind;
  time: number;
  before?: Bar;
  after: Bar;
}

export interface StoreStats {
  bars: number;
  ticksApplied: number;
  duplicates: number;
  corrections: number;
  gapsOpened: number;
  rejected: number;
  trimmed: number;
  /** sequence jumps seen (each one triggers a backfill in the feed) */
  seqJumps: number;
  /** jumps later filled by reordered messages (not a real loss) */
  seqHealed: number;
}

// ---------- Scene: the only thing a renderer ever sees ----------

/** Style tokens. The renderer maps them to real colours via its theme. */
export type StyleToken =
  | 'bg'
  | 'surface'
  | 'surface2'
  | 'grid'
  | 'border'
  | 'text'
  | 'text2'
  | 'text3'
  | 'accent'
  | 'up'
  | 'down'
  | 'warn'
  | 'crosshair'
  | 'laneOriginal'
  | 'laneBackfill'
  | 'laneCorrected'
  | 'laneGap'
  | 'laneDropped'
  | 'lanePartial'
  | 'gapFill'
  | 'trail';

export type FontToken = 'axis' | 'legend' | 'label' | 'tag';

export type DrawOp =
  /** many axis-aligned rectangles, packed as x,y,w,h,x,y,w,h... */
  | { op: 'rects'; style: StyleToken; alpha?: number; xywh: number[] }
  /** many independent segments, packed x1,y1,x2,y2,... */
  | { op: 'segments'; style: StyleToken; width: number; dash?: number[]; alpha?: number; xy: number[] }
  /** one connected line, packed x,y,x,y,...; NaN breaks the line */
  | { op: 'polyline'; style: StyleToken; width: number; alpha?: number; xy: number[] }
  | {
      op: 'text';
      style: StyleToken;
      font: FontToken;
      x: number;
      y: number;
      text: string;
      align: 'left' | 'center' | 'right';
      baseline: 'top' | 'middle' | 'bottom';
    }
  /** a filled box with text inside (price/time labels) */
  | {
      op: 'label';
      bg: StyleToken;
      style: StyleToken;
      font: FontToken;
      x: number;
      y: number;
      w: number;
      h: number;
      text: string;
      align: 'left' | 'center' | 'right';
    }
  | { op: 'clip'; x: number; y: number; w: number; h: number }
  | { op: 'unclip' };

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Layout {
  width: number;
  height: number;
  plot: Rect;
  priceAxis: Rect;
  timeAxis: Rect;
  lane: Rect | null;
}

/** One piece of legend text; a renderer may draw it, or present it as native text. */
export interface LegendSpan {
  text: string;
  style: StyleToken;
  /** keep on the same row as the next span (a label and its value never split) */
  glue?: boolean;
}

export interface Scene {
  layout: Layout;
  /** redrawn when data or viewport change */
  base: DrawOp[];
  /** redrawn on pointer move: crosshair, flashes, lane tip */
  overlay: DrawOp[];
  /**
   * The legend (OHLC, change, EMA, provenance, tick path), redrawn with the overlay, in two forms:
   * `lines` is the content as structured spans, for hosts that present it as native text
   * (a DOM readout, Flutter Semantics); `ops` is the same content laid out as draw ops for painters
   * that just draw it (SVG, a plain canvas). A renderer uses one or the other, never parses either.
   */
  legend: { lines: LegendSpan[][]; ops: DrawOp[] };
}

export interface FontMetrics {
  /** width of one monospace digit at the axis font size, px */
  charWidth: number;
  fontSize: number;
}
