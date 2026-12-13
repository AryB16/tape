// Tape relay: the only place the Twelve Data API key exists.
//
// - One upstream WebSocket to Twelve Data (free plan allows one), fanned out to every browser.
// - Each message gets `receivedAt` (ms, our clock) and a per-symbol `seq`. Twelve Data's price
//   timestamps are floored to the minute, so `receivedAt` orders ticks inside a bucket, and
//   `seq` lets clients dedupe and detect lost messages.
// - `seq` starts at boot time in µs and adds 1 per message: still increasing after a restart.
// - GET /history proxies REST time_series (1min bars) with a short cache so many viewers
//   don't burn API credits.
// - Heartbeat to clients every 15 s, so a silent socket can be detected as stale.

import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT ?? 8080);
const KEY = process.env.TWELVE_DATA_API_KEY ?? '';
const SYMBOLS = (process.env.SYMBOLS ?? 'BTC/USD,ETH/USD').split(',').map((s) => s.trim()).filter(Boolean);
const ALLOWED = new Set(
  [...(process.env.FRONTEND_ORIGIN ?? '').split(','), 'http://localhost:5173', 'http://127.0.0.1:5173'].map((s) => s.trim()).filter(Boolean),
);
const UPSTREAM = 'wss://ws.twelvedata.com/v1/quotes/price';
const REST = 'https://api.twelvedata.com/time_series';
const HEARTBEAT_MS = 15_000;

if (!KEY) console.warn('[relay] TWELVE_DATA_API_KEY is not set; upstream and /history will fail');

type UpstreamState = 'connecting' | 'connected' | 'reconnecting' | 'closed';

const state = {
  upstream: 'connecting' as UpstreamState,
  lastEventAt: 0,
  upstreamConnects: 0,
  startedAt: Date.now(),
  seq: new Map<string, number>(SYMBOLS.map((s) => [s, Date.now() * 1000])),
  lastPrice: new Map<string, { price: number; time: number; receivedAt: number }>(),
};

// ---------------- HTTP ----------------

function cors(req: http.IncomingMessage, res: http.ServerResponse): boolean {
  const origin = req.headers.origin;
  if (origin && (ALLOWED.has(origin) || ALLOWED.has('*'))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.writeHead(204).end();
    return true;
  }
  return false;
}

function json(res: http.ServerResponse, status: number, body: unknown, maxAge = 0): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
  });
  res.end(JSON.stringify(body));
}

interface HistBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

const cache = new Map<string, { at: number; data: Promise<HistBar[]> }>();
const CACHE_MS = 20_000;
const rate = new Map<string, number[]>();

function limited(ip: string): boolean {
  const now = Date.now();
  const arr = (rate.get(ip) ?? []).filter((t) => now - t < 60_000);
  arr.push(now);
  rate.set(ip, arr);
  return arr.length > 20;
}

async function fetchHistory(symbol: string, from: number | null, size: number): Promise<HistBar[]> {
  const u = new URL(REST);
  u.searchParams.set('symbol', symbol);
  u.searchParams.set('interval', '1min');
  u.searchParams.set('timezone', 'UTC');
  u.searchParams.set('order', 'ASC');
  u.searchParams.set('outputsize', String(size));
  if (from !== null) u.searchParams.set('start_date', new Date(from * 1000).toISOString().slice(0, 19).replace('T', ' '));
  u.searchParams.set('apikey', KEY);
  const r = await fetch(u, { signal: AbortSignal.timeout(10_000) });
  const body = (await r.json()) as { status?: string; message?: string; values?: Record<string, string>[] };
  if (body.status === 'error' || !Array.isArray(body.values)) {
    // never echo the URL (it carries the key)
    throw new Error(body.message ?? `upstream HTTP ${r.status}`);
  }
  return body.values
    .map((v) => ({
      time: Date.parse(v.datetime.replace(' ', 'T') + 'Z') / 1000,
      open: Number(v.open),
      high: Number(v.high),
      low: Number(v.low),
      close: Number(v.close),
    }))
    .filter((b) => Number.isFinite(b.time) && Number.isFinite(b.close))
    .sort((a, b) => a.time - b.time);
}

const server = http.createServer(async (req, res) => {
  try {
    if (cors(req, res)) return;
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/health') {
      return json(res, 200, {
        ok: state.upstream === 'connected',
        upstream: state.upstream,
        lastEventAgoMs: state.lastEventAt ? Date.now() - state.lastEventAt : null,
        upstreamConnects: state.upstreamConnects,
        clients: wss.clients.size,
        symbols: SYMBOLS,
        uptimeS: Math.round((Date.now() - state.startedAt) / 1000),
      });
    }
    if (url.pathname === '/history') {
      const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
      if (limited(ip)) return json(res, 429, { error: 'too many requests' });
      const symbol = url.searchParams.get('symbol') ?? SYMBOLS[0];
      if (!SYMBOLS.includes(symbol)) return json(res, 400, { error: `symbol must be one of ${SYMBOLS.join(', ')}` });
      const interval = url.searchParams.get('interval') ?? '1min';
      if (interval !== '1min') return json(res, 400, { error: 'only 1min is served; the chart derives higher timeframes' });
      const fromRaw = url.searchParams.get('from');
      const from = fromRaw !== null && Number.isFinite(Number(fromRaw)) ? Math.floor(Number(fromRaw) / 60) * 60 : null;
      const size = Math.min(5000, Math.max(1, Number(url.searchParams.get('size') ?? (from === null ? 2000 : 5000)) || 2000));
      const key = `${symbol}|${from}|${size}|${Math.floor(Date.now() / CACHE_MS)}`;
      let entry = cache.get(key);
      if (!entry) {
        entry = { at: Date.now(), data: fetchHistory(symbol, from, size) };
        cache.set(key, entry);
        entry.data.catch(() => cache.delete(key));
        for (const [k, v] of cache) if (Date.now() - v.at > CACHE_MS * 3) cache.delete(k);
      }
      try {
        const bars = await entry.data;
        return json(res, 200, { symbol, interval, bars }, 10);
      } catch (e) {
        return json(res, 502, { error: `history unavailable: ${(e as Error).message}` });
      }
    }
    if (url.pathname === '/') return json(res, 200, { name: 'tape-relay', endpoints: ['/health', '/stream', '/history?symbol=BTC/USD&from=<unix s>'] });
    json(res, 404, { error: 'not found' });
  } catch (e) {
    json(res, 500, { error: 'internal error' });
    console.error('[relay] request error', (e as Error).message);
  }
});

// ---------------- downstream WebSocket ----------------

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname !== '/stream') {
    socket.destroy();
    return;
  }
  const origin = req.headers.origin;
  // Browsers always send Origin: only our front ends may stream. (Non-browser clients can
  // still connect: the data is public market data; only the key is the secret.)
  if (origin && !ALLOWED.has(origin) && !ALLOWED.has('*')) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

interface ClientMeta {
  symbols: Set<string>;
  alive: boolean;
}
const meta = new WeakMap<WebSocket, ClientMeta>();

wss.on('connection', (ws, req) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const wanted = (url.searchParams.get('symbols') ?? SYMBOLS.join(','))
    .split(',')
    .map((s) => s.trim())
    .filter((s) => SYMBOLS.includes(s));
  const m: ClientMeta = { symbols: new Set(wanted.length ? wanted : SYMBOLS), alive: true };
  meta.set(ws, m);
  ws.on('pong', () => (m.alive = true));
  ws.on('error', () => {});
  send(ws, {
    type: 'hello',
    symbols: [...m.symbols],
    upstream: state.upstream,
    seq: Object.fromEntries([...m.symbols].map((s) => [s, state.seq.get(s)])),
    last: Object.fromEntries([...m.symbols].map((s) => [s, state.lastPrice.get(s) ?? null])),
    heartbeatMs: HEARTBEAT_MS,
  });
});

function send(ws: WebSocket, msg: unknown): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

setInterval(() => {
  const hb = { type: 'heartbeat', t: Date.now(), upstream: state.upstream, lastEventAgoMs: state.lastEventAt ? Date.now() - state.lastEventAt : null };
  for (const ws of wss.clients) {
    const m = meta.get(ws);
    if (m && !m.alive) {
      ws.terminate();
      continue;
    }
    if (m) m.alive = false;
    ws.ping();
    send(ws, hb);
  }
}, HEARTBEAT_MS).unref();

// ---------------- upstream ----------------

let upstream: WebSocket | null = null;
let backoff = 1000;
let upstreamHeartbeat: NodeJS.Timeout | null = null;

function connectUpstream(): void {
  if (!KEY) {
    state.upstream = 'closed';
    return;
  }
  state.upstream = state.upstreamConnects ? 'reconnecting' : 'connecting';
  const ws = new WebSocket(`${UPSTREAM}?apikey=${encodeURIComponent(KEY)}`);
  upstream = ws;
  ws.on('open', () => {
    state.upstreamConnects++;
    backoff = 1000;
    ws.send(JSON.stringify({ action: 'subscribe', params: { symbols: SYMBOLS.join(',') } }));
    upstreamHeartbeat = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ action: 'heartbeat' })), 10_000);
  });
  ws.on('message', (raw) => {
    let msg: { event?: string; symbol?: string; price?: number; timestamp?: number; status?: string; day_volume?: number; fails?: unknown; success?: unknown };
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.event === 'subscribe-status') {
      state.upstream = msg.status === 'ok' ? 'connected' : 'closed';
      console.log('[relay] subscribe-status', msg.status, JSON.stringify(msg.fails ?? []));
      return;
    }
    if (msg.event !== 'price' || !msg.symbol || typeof msg.price !== 'number') return;
    const receivedAt = Date.now();
    state.lastEventAt = receivedAt;
    state.upstream = 'connected';
    const seq = (state.seq.get(msg.symbol) ?? receivedAt * 1000) + 1;
    state.seq.set(msg.symbol, seq);
    const time = typeof msg.timestamp === 'number' ? msg.timestamp : Math.floor(receivedAt / 1000);
    state.lastPrice.set(msg.symbol, { price: msg.price, time, receivedAt });
    const out = JSON.stringify({ type: 'tick', symbol: msg.symbol, price: msg.price, time, receivedAt, seq });
    for (const c of wss.clients) {
      if (c.readyState === WebSocket.OPEN && meta.get(c)?.symbols.has(msg.symbol)) c.send(out);
    }
  });
  ws.on('close', (code) => {
    if (upstreamHeartbeat) clearInterval(upstreamHeartbeat);
    upstreamHeartbeat = null;
    state.upstream = 'reconnecting';
    console.warn(`[relay] upstream closed (${code}); retry in ${backoff} ms`);
    setTimeout(connectUpstream, backoff);
    backoff = Math.min(30_000, backoff * 2);
  });
  ws.on('error', (e) => console.warn('[relay] upstream error', e.message));
}

// Watchdog: Twelve Data sometimes goes silent without closing. Force a reconnect.
setInterval(() => {
  if (state.upstream === 'connected' && state.lastEventAt && Date.now() - state.lastEventAt > 90_000) {
    console.warn('[relay] upstream silent for 90 s; reconnecting');
    upstream?.terminate();
  }
}, 15_000).unref();

server.listen(PORT, () => {
  console.log(`[relay] listening on :${PORT}; symbols ${SYMBOLS.join(', ')}; origins ${[...ALLOWED].join(', ')}`);
  connectUpstream();
});

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    upstream?.close();
    wss.clients.forEach((c) => c.close(1001, 'server restarting'));
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
