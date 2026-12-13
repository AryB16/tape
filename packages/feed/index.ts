// Optional feed adapter: relay WebSocket → chart.pushTick, with stale detection, reconnect
// with backoff, and REST backfill. Separate from the chart on purpose: the chart never owns a
// socket, so any harness can drive it with plain calls. This module only needs the two
// methods below, so it works with any sink, not just our chart.

import type { Bar, BarSource, Tick } from '../core/types.ts';

export interface FeedSink {
  pushTick(t: Tick): void;
  pushBar(b: Bar, source?: BarSource): void;
}

export type FeedStatus = 'connecting' | 'live' | 'stale' | 'reconnecting' | 'offline';

export interface FeedOptions {
  /** relay base URL, e.g. https://relay.example.com */
  url: string;
  symbol: string;
  /** no message (tick or heartbeat) for this long → 'stale' (default 20 s; relay heartbeats every 15 s) */
  staleMs?: number;
  /** stale for this long → force a reconnect (default 35 s) */
  deadMs?: number;
  /** newest bar the chart has; backfill starts there if no tick was seen yet */
  lastBarTime?: () => number | null;
  onStatus?: (s: FeedStatus, info: { attempt: number; backfilled?: number }) => void;
  /**
   * Every tick right after parsing, before the feed's own sequence bookkeeping: the
   * fault-injection hook. A tick the hook swallows looks exactly like one lost on the network.
   */
  transform?: (t: Tick, emit: (t: Tick) => void) => void;
  /** timers/sockets are injectable so tests and other runtimes can drive it */
  WebSocketImpl?: typeof WebSocket;
  fetchImpl?: typeof fetch;
}

export interface Feed {
  /** load history (latest ~2000 1m bars) */
  history(size?: number): Promise<Bar[]>;
  start(): void;
  /** close the socket as if the network dropped (for fault injection); it reconnects */
  dropConnection(): void;
  /** backfill from `from` (UTC s) via REST; returns bars applied */
  backfill(from: number): Promise<number>;
  readonly status: FeedStatus;
  stop(): void;
}

interface RelayTick {
  type: 'tick';
  symbol: string;
  price: number;
  time: number;
  receivedAt: number;
  seq: number;
}

export function createFeed(opts: FeedOptions, sink: FeedSink): Feed {
  const WS = opts.WebSocketImpl ?? WebSocket;
  const doFetch = opts.fetchImpl ?? fetch.bind(globalThis);
  const staleMs = opts.staleMs ?? 20_000;
  const deadMs = opts.deadMs ?? 35_000;
  const base = opts.url.replace(/\/$/, '');
  const wsUrl = base.replace(/^http/, 'ws') + `/stream?symbols=${encodeURIComponent(opts.symbol)}`;

  let ws: WebSocket | null = null;
  let status: FeedStatus = 'offline';
  let attempt = 0;
  let lastMsg = 0;
  let lastSeq: number | null = null;
  /** time of the newest tick received: where a backfill starts after a loss */
  let lastTickTime: number | null = null;
  let backfillFrom: number | null = null;
  /** seqs we jumped over and haven't seen yet (capped); reordered ones arrive and leave */
  const missing = new Set<number>();
  /** first tick after (re)connect: check the seam between history and live */
  let seamCheck = false;
  let watchdog: ReturnType<typeof setInterval> | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let backfillTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = true;
  let wasConnected = false;

  const setStatus = (s: FeedStatus, extra: { backfilled?: number } = {}) => {
    if (s === status && extra.backfilled === undefined) return;
    status = s;
    opts.onStatus?.(s, { attempt, ...extra });
  };

  const accept = (t: Tick) => {
    if (t.seq !== undefined) {
      if (lastSeq !== null && t.seq > lastSeq + 1) {
        const jump = t.seq - lastSeq - 1;
        if (jump <= 256) for (let q = lastSeq + 1; q < t.seq; q++) missing.add(q);
        else missing.add(-1); // too big to track (relay restart): always backfill
        scheduleBackfill(lastTickTime);
      }
      missing.delete(t.seq);
      if (lastSeq === null || t.seq > lastSeq) lastSeq = t.seq;
    }
    if (seamCheck) {
      // REST history usually lags the stream by a minute: if the first live tick lands past
      // the newest bar + 1, fetch the seam (retried once if REST doesn't have it yet).
      seamCheck = false;
      const lb = opts.lastBarTime?.() ?? null;
      if (lb !== null && Math.floor(t.time / 60) * 60 > lb + 60) scheduleBackfill(lb, true);
    }
    if (lastTickTime === null || t.time > lastTickTime) lastTickTime = t.time;
    sink.pushTick(t);
  };

  async function getBars(from: number | null, size: number): Promise<Bar[]> {
    const q = new URLSearchParams({ symbol: opts.symbol, interval: '1min', size: String(size) });
    if (from !== null) q.set('from', String(from));
    const r = await doFetch(`${base}/history?${q}`);
    const body = (await r.json()) as { bars?: Bar[]; error?: string };
    if (!r.ok || !Array.isArray(body.bars)) throw new Error(body.error ?? `history HTTP ${r.status}`);
    return body.bars;
  }

  async function backfillBars(from: number): Promise<Bar[]> {
    const bars = await getBars(from, 5000);
    for (const b of bars) sink.pushBar(b, 'backfill');
    return bars;
  }
  const backfill = async (from: number) => (await backfillBars(from)).length;

  /**
   * Backfill after a loss, from the bucket of the last tick seen before it (one bucket earlier:
   * the bar we were building is suspect too). Waits 2 s and only fetches if messages are still
   * missing (`force` for reconnects), so reordered-but-complete streams don't cost a REST call.
   * Several triggers inside the wait coalesce into one request from the earliest point.
   */
  let lossRetry: ReturnType<typeof setTimeout> | null = null;
  const scheduleBackfill = (from: number | null, force = false) => {
    const start = from ?? opts.lastBarTime?.() ?? null;
    if (start !== null) backfillFrom = backfillFrom === null ? start : Math.min(backfillFrom, start);
    if (force) missing.add(-1);
    if (backfillTimer) return;
    backfillTimer = setTimeout(async () => {
      backfillTimer = null;
      const fromT = backfillFrom;
      const needed = missing.size > 0;
      backfillFrom = null;
      missing.clear();
      if (!needed || fromT === null || stopped) return;
      // the loss ends in the minute we're in now; REST only has it once that minute closes
      const lossEnd = Math.floor(Date.now() / 60_000) * 60;
      try {
        const bars = await backfillBars(Math.floor(fromT / 60) * 60 - 60);
        if (stopped) return;
        setStatus(status, { backfilled: bars.length });
        const newest = bars.length ? bars[bars.length - 1].time : -Infinity;
        if (newest < lossEnd && !lossRetry) {
          // REST hasn't caught up: one more try after that minute has closed
          lossRetry = setTimeout(() => {
            lossRetry = null;
            scheduleBackfill(fromT, true);
          }, 65_000);
        }
      } catch {
        /* the next reconnect / jump tries again */
      }
    }, 2000);
  };

  function connect(): void {
    if (stopped) return;
    setStatus(attempt === 0 && !wasConnected ? 'connecting' : 'reconnecting');
    const sock = new WS(wsUrl);
    ws = sock;
    sock.onopen = () => {
      lastMsg = Date.now();
    };
    sock.onmessage = (ev) => {
      lastMsg = Date.now();
      let msg: Omit<Partial<RelayTick>, "type"> & { type?: string };
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.type === 'hello') {
        const reconnect = wasConnected;
        wasConnected = true;
        seamCheck = true;
        attempt = 0;
        setStatus('live');
        if (reconnect) scheduleBackfill(lastTickTime, true);
        return;
      }
      if (msg.type === 'heartbeat') {
        if (status === 'stale') setStatus('live');
        return;
      }
      if (msg.type !== 'tick' || msg.symbol !== opts.symbol) return;
      if (status !== 'live') setStatus('live');
      const t: Tick = { time: msg.time!, price: msg.price!, receivedAt: msg.receivedAt, seq: msg.seq };
      // The store detects seq jumps itself (and marks the lane); the feed tracks them only to
      // decide whether to fetch what was lost.
      if (opts.transform) opts.transform(t, accept);
      else accept(t);
    };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      if (stopped) return;
      attempt++;
      setStatus('reconnecting');
      const delay = Math.min(15_000, 500 * 2 ** Math.min(attempt, 5)) * (0.75 + Math.random() * 0.5);
      retry = setTimeout(connect, delay);
    };
    sock.onerror = () => {
      /* onclose follows */
    };
  }

  return {
    get status() {
      return status;
    },
    async history(size = 2000) {
      return getBars(null, size);
    },
    start() {
      if (!stopped) return;
      stopped = false;
      connect();
      watchdog = setInterval(() => {
        if (!ws || !lastMsg) return;
        const idle = Date.now() - lastMsg;
        if (idle > deadMs) {
          ws.close();
        } else if (idle > staleMs && status === 'live') {
          setStatus('stale');
        }
      }, 1000);
    },
    dropConnection() {
      ws?.close();
    },
    backfill,
    stop() {
      stopped = true;
      if (watchdog) clearInterval(watchdog);
      if (retry) clearTimeout(retry);
      if (backfillTimer) clearTimeout(backfillTimer);
      if (lossRetry) clearTimeout(lossRetry);
      watchdog = retry = backfillTimer = lossRetry = null;
      const s = ws;
      ws = null;
      s?.close();
      setStatus('offline');
    },
  };
}
