/**
 * Time and number formatting. Uses Intl only (available in Node, browsers, and as `intl` in
 * Dart), never the DOM. Formatters are created once per chart and cached.
 */
export class Formatter {
  readonly timeZone: string;
  readonly locale: string;
  #hm: Intl.DateTimeFormat;
  #dm: Intl.DateTimeFormat;
  #full: Intl.DateTimeFormat;
  #parts: Intl.DateTimeFormat;
  #num = new Map<number, Intl.NumberFormat>();

  constructor(timeZone?: string, locale?: string) {
    const resolved = new Intl.DateTimeFormat(locale, timeZone ? { timeZone } : undefined).resolvedOptions();
    this.timeZone = resolved.timeZone;
    this.locale = locale ?? resolved.locale;
    const tz = this.timeZone;
    this.#hm = new Intl.DateTimeFormat(this.locale, { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    this.#dm = new Intl.DateTimeFormat(this.locale, { timeZone: tz, day: 'numeric', month: 'short' });
    this.#full = new Intl.DateTimeFormat(this.locale, {
      timeZone: tz,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    this.#parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  }

  hm(t: number): string {
    return this.#hm.format(t * 1000);
  }

  dayMonth(t: number): string {
    return this.#dm.format(t * 1000);
  }

  full(t: number): string {
    return this.#full.format(t * 1000);
  }

  /** Offset of the chart's time zone from UTC at time t, in seconds (UTC+4 → 14400). */
  offsetSeconds(t: number): number {
    const p: Record<string, number> = {};
    for (const part of this.#parts.formatToParts(t * 1000)) {
      if (part.type !== 'literal') p[part.type] = Number(part.value);
    }
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
    return Math.round((asUtc - Math.floor(t) * 1000) / 60000) * 60;
  }

  /** Short label like "UTC+4" for the time axis. */
  zoneLabel(t: number): string {
    const off = this.offsetSeconds(t);
    if (off === 0) return 'UTC';
    const sign = off > 0 ? '+' : '−';
    const h = Math.floor(Math.abs(off) / 3600);
    const m = Math.round((Math.abs(off) % 3600) / 60);
    return `UTC${sign}${h}${m ? ':' + String(m).padStart(2, '0') : ''}`;
  }

  price(v: number, decimals: number): string {
    let f = this.#num.get(decimals);
    if (!f) {
      f = new Intl.NumberFormat('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
      this.#num.set(decimals, f);
    }
    // U+2212 minus so negative numbers align with positive ones in tabular figures
    return f.format(v).replace('-', '−');
  }

  signedPct(v: number): string {
    const s = Math.abs(v).toFixed(2) + '%';
    return v > 0 ? '+' + s : v < 0 ? '−' + s : s;
  }
}

/** Candidate time-axis intervals in seconds. */
const INTERVALS = [60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 604800];

/**
 * Pick a tick interval (≥ the timeframe) so labels are at least `minGapPx` apart, and return
 * the tick times inside [fromTime, toTime], aligned to the chart's time zone.
 */
export function timeTicks(
  fromTime: number,
  toTime: number,
  tfSeconds: number,
  barSpacing: number,
  offsetSeconds: number,
  minGapPx = 90,
): { interval: number; ticks: number[] } {
  let interval = INTERVALS[INTERVALS.length - 1];
  for (const iv of INTERVALS) {
    if (iv >= tfSeconds && (iv / tfSeconds) * barSpacing >= minGapPx) {
      interval = iv;
      break;
    }
  }
  const ticks: number[] = [];
  const align = interval >= 604800 ? 86400 : interval;
  let t = Math.ceil((fromTime + offsetSeconds) / align) * align - offsetSeconds;
  for (let k = 0; t <= toTime && k < 500; k++, t += interval) ticks.push(t);
  return { interval, ticks };
}
