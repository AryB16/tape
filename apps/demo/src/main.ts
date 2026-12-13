// Self-hosted fonts (bundled by Vite): Manrope everywhere, with tabular figures (CSS on the page,
// equal digit advances in the canvas painter).
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import { createChart, resourceCounts } from '../../../packages/chart/index.ts';
import type { Bar, Chart, ChartState, Timeframe } from '../../../packages/chart/index.ts';
import { createFeed } from '../../../packages/feed/index.ts';
import type { Feed, FeedStatus } from '../../../packages/feed/index.ts';
import { FaultInjector } from './faults.ts';
import { simHistory, simTicker } from './sim.ts';

const RELAY = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://relay-production-5d11cb0a.up.railway.app';
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = {
  chart: $('chart'),
  symbol: $<HTMLSelectElement>('symbol'),
  price: $('price'),
  delta: $('delta'),
  status: $('status'),
  tf: $('tf'),
  resources: $('resources'),
  faults: $('faults'),
  faultsBtn: $('faultsBtn'),
  log: $('log'),
  stats: $('stats'),
  statsDead: $('statsDead'),
  latency: $('latency'),
  destroyBtn: $('destroyBtn'),
  app: document.querySelector<HTMLElement>('.app')!,
};

const fmt2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

// ---- app state (the raw series lives only inside the chart; we keep two numbers for the header) ----
let chart: Chart | null = null;
let feed: Feed | null = null;
let timeframe: Timeframe = '1m';
const features = { integrityLane: true, robustAutoscale: true, tickTrail: true, ema: 20 };
let ref24h: number | null = null;
let lastPrice: number | null = null;
let lastSeq = 0;
let offline = false;
const faults = new FaultInjector();
let unsub: (() => void)[] = [];

// ---------------- chart lifecycle ----------------

async function boot(symbol: string): Promise<void> {
  teardown();
  el.chart.replaceChildren();
  chart = createChart(el.chart, { timeframe, timeZone: ZONE, features, label: symbol });
  const c = chart;
  // ?debug exposes the public API object for harness poking. It holds no raw series: those
  // live in private fields inside the chart.
  if (new URLSearchParams(location.search).has('debug')) (window as unknown as { tape: Chart }).tape = c;
  unsub = [
    c.on('gap', (g) =>
      g.reason === 'dropped'
        ? log('gap', `Sequence jump${g.missing ? ` · ${g.missing} message(s) missing` : ''} · ${g.bars} bar(s) marked incomplete`)
        : g.reason === 'healed'
          ? log('ok', 'Missing messages arrived late (reordered) · nothing lost, incomplete mark cleared')
          : log('gap', `Gap · ${g.bars} min without data at ${clock.format(g.from * 1000)}`),
    ),
    c.on('correction', (k) => {
      const what = { 'late-tick': 'Late tick merged', 'late-bar': 'Late bar inserted', replaced: 'Bar replaced', 'gap-filled': 'Gap filled' }[k.kind];
      const close = k.before && k.before.close !== k.after.close ? ` · close ${fmt2.format(k.before.close)} → ${fmt2.format(k.after.close)}` : '';
      log(k.kind === 'gap-filled' ? 'backfill' : 'correction', `${what} at ${clock.format(k.time * 1000)}${close}`);
    }),
    c.on('error', (e) => log('error', e.message)),
  ];

  setStatus('connecting');
  feed = createFeed(
    {
      url: RELAY,
      symbol,
      lastBarTime: () => chart?.getState().lastTime ?? null,
      transform: (t, emit) => {
        faults.transform(t, (x) => {
          emit(x);
          onPrice(x.price);
        });
      },
      onStatus: (s, info) => {
        setStatus(s);
        if (info.backfilled !== undefined) log('backfill', `Backfilled ${info.backfilled} bar(s) from REST`);
        else if (s === 'reconnecting') log('error', `Connection lost · reconnecting (attempt ${info.attempt})`);
        else if (s === 'live' && info.attempt === 0 && wasReconnecting) log('ok', 'Back live');
        wasReconnecting = s === 'reconnecting';
      },
    },
    { pushTick: (t) => chart?.pushTick(t), pushBar: (b, src) => chart?.pushBar(b, src) },
  );
  try {
    const bars = await feed.history(2000);
    if (c !== chart) return;
    loadHistory(bars);
    feed.start();
    offline = false;
  } catch (e) {
    if (c !== chart) return;
    offline = true;
    log('error', `Relay unreachable (${(e as Error).message}) · showing simulated data`);
    startSimulation();
  }
}

let wasReconnecting = false;

function loadHistory(bars: Bar[]): void {
  chart!.setHistory(bars);
  const last = bars[bars.length - 1];
  const target = last.time - 86_400;
  ref24h = bars.find((b) => b.time >= target)?.open ?? bars[0].open;
  onPrice(last.close, true);
  syncReadouts();
  log('ok', `History · ${bars.length} bars of 1m`);
}

let simTimer: ReturnType<typeof setInterval> | null = null;
function startSimulation(): void {
  const bars = simHistory(2000, Date.now() / 1000);
  loadHistory(bars);
  const next = simTicker(bars[bars.length - 1].close);
  setStatus('offline');
  simTimer = setInterval(() => {
    const t = next();
    lastSeq++;
    faults.transform({ ...t, seq: lastSeq }, (x) => {
      chart?.pushTick(x);
      onPrice(x.price);
    });
  }, 1000);
}

function teardown(): void {
  feed?.stop();
  feed = null;
  if (simTimer) clearInterval(simTimer);
  simTimer = null;
  unsub.forEach((u) => u());
  unsub = [];
  chart?.destroy();
  chart = null;
}

// ---------------- header ----------------

let tint: ReturnType<typeof setTimeout> | null = null;
function onPrice(p: number, silent = false): void {
  if (!silent && lastPrice !== null && p !== lastPrice) {
    el.price.classList.remove('up', 'down');
    el.price.classList.add(p > lastPrice ? 'up' : 'down');
    if (tint) clearTimeout(tint);
    tint = setTimeout(() => el.price.classList.remove('up', 'down'), 250);
  }
  lastPrice = p;
  el.price.textContent = fmt2.format(p);
  if (ref24h) {
    const d = ((p - ref24h) / ref24h) * 100;
    const dir = d >= 0 ? 'up' : 'down';
    const html = `<span>${d >= 0 ? '▲ +' : '▼ −'}${Math.abs(d).toFixed(2)}%</span><small>24h</small>`;
    if (el.delta.innerHTML !== html) el.delta.innerHTML = html;
    el.delta.className = `delta mono ${dir}`;
    // the market glow: the page's only ambient light follows the 24h direction
    if (el.app.dataset.trend !== dir) el.app.dataset.trend = dir;
  }
}

/**
 * Latency = a real round trip to the relay's /health every 10 s while live.
 * (Tick receivedAt vs Date.now() would mix in the clock skew between two machines.)
 */
let latency: number | null = null;
async function probeLatency(): Promise<void> {
  if (el.status.dataset.state !== 'live' || document.hidden) return;
  const t0 = performance.now();
  try {
    const r = await fetch(`${RELAY}/health`, { cache: 'no-store' });
    await r.body?.cancel();
    const ms = performance.now() - t0;
    latency = latency === null ? ms : latency * 0.6 + ms * 0.4;
    if (el.status.dataset.state === 'live') el.latency.textContent = `${Math.round(latency)} ms`;
  } catch {
    /* the feed's own status handles a dead relay */
  }
}
setInterval(probeLatency, 10_000);

const STATUS_TEXT: Record<FeedStatus, string> = {
  connecting: 'Connecting',
  live: 'Live',
  stale: 'Stale',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
};
function setStatus(s: FeedStatus): void {
  el.status.dataset.state = s;
  if (s !== 'live') {
    latency = null;
    el.latency.textContent = '';
  } else if (latency === null) void probeLatency();
  el.status.lastElementChild!.textContent = offline && s === 'offline' ? 'Offline · simulated' : STATUS_TEXT[s];
}

// ---------------- toolbar ----------------

el.tf.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b?.dataset.tf) return;
  timeframe = b.dataset.tf as Timeframe;
  for (const x of el.tf.querySelectorAll('button')) x.setAttribute('aria-checked', String(x === b));
  placeInk();
  chart?.setTimeframe(timeframe);
});

/** the 2px ink line sits under the active tab's text: translate + scaleX, transform only */
function placeInk(): void {
  const on = el.tf.querySelector<HTMLElement>('[aria-checked="true"]');
  const ink = el.tf.querySelector<HTMLElement>('.tab-ink');
  if (!on || !ink) return;
  const pad = 10;
  ink.style.setProperty('--x', `${on.offsetLeft + pad}px`);
  ink.style.setProperty('--w', String(Math.max(1, on.offsetWidth - pad * 2)));
}
placeInk();
document.fonts?.ready.then(placeInk);
addEventListener('resize', placeInk);

document.querySelectorAll<HTMLButtonElement>('[data-feature]').forEach((b) =>
  b.addEventListener('click', () => {
    const key = b.dataset.feature as keyof typeof features;
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    (features as Record<string, unknown>)[key] = key === 'ema' ? (on ? 20 : 0) : on;
    chart?.setFeatures({ [key]: features[key] });
  }),
);

el.symbol.addEventListener('change', () => {
  ref24h = lastPrice = null;
  el.price.textContent = '–';
  el.delta.textContent = '';
  void boot(el.symbol.value);
});

el.faultsBtn.addEventListener('click', () => toggleFaults());
$('faultsClose').addEventListener('click', () => toggleFaults(false));
/**
 * The panel floats over the stage; the chart gives up its right edge while the panel is open so the
 * price axis and the live candle are never hidden. The chart is resized once (never per frame):
 * before the panel slides in, and after it has slid out.
 */
let unseat: ReturnType<typeof setTimeout> | null = null;
const stage = el.chart.parentElement!;
function toggleFaults(open = !el.faults.classList.contains('open')): void {
  el.faults.classList.toggle('open', open);
  el.faults.inert = !open;
  el.faultsBtn.setAttribute('aria-expanded', String(open));
  if (unseat) clearTimeout(unseat);
  if (open) stage.classList.add('seated');
  else unseat = setTimeout(() => stage.classList.remove('seated'), reduceMotionNow() ? 0 : 260);
}
// open by default on wide screens, last in the intro (it never waits for data)
if (matchMedia('(min-width: 1280px)').matches) setTimeout(() => toggleFaults(true), reduceMotionNow() ? 0 : 280);
function reduceMotionNow(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// ---------------- faults ----------------

function stateOrNull(): ChartState | null {
  return chart ? chart.getState() : null;
}

const FAULTS: Record<string, (btn: HTMLButtonElement) => void> = {
  dup() {
    const before = stateOrNull()?.stats.duplicates ?? 0;
    faults.duplicate(5);
    log('ok', 'Injecting: next 5 ticks delivered twice');
    afterTicks(6, () => log('ok', `Duplicates ignored: ${(stateOrNull()?.stats.duplicates ?? 0) - before} · volume and candles unchanged`));
  },
  reorder() {
    faults.reorder(4);
    log('ok', 'Injecting: holding 4 ticks, then delivering newest first');
    afterTicks(4, () => log('ok', 'Reordered ticks applied · close is still the newest tick by receive time'));
  },
  'late-tick'() {
    // the next real message arrives stamped 3 minutes in the past, 0.25% above market
    faults.rewriteNext((t) => ({ ...t, time: t.time - 180, price: Math.round(t.price * 1.0025 * 100) / 100 }));
    log('ok', 'Injecting: next message carries a timestamp from 3 min ago (+0.25%)');
  },
  'late-bar'() {
    const s = stateOrNull();
    if (!s?.lastBar) return;
    const t = s.lastBar.time - 5 * 60;
    const p = lastPrice ?? s.lastBar.close;
    chart!.pushBar({ time: t, open: p, high: p * 1.002, low: p * 0.999, close: p * 1.001 });
    log('ok', `Injected: provider sends a different bar for ${clock.format(t * 1000)}`);
  },
  drop(btn) {
    if (faults.dropping) return;
    faults.drop(75_000);
    btn.setAttribute('aria-busy', 'true');
    const name = btn.querySelector('.name')!;
    const label = name.textContent;
    const iv = setInterval(() => {
      const left = Math.max(0, Math.ceil((dropEnd - Date.now()) / 1000));
      name.textContent = left ? `Dropping… ${left} s · ${faults.dropped} lost` : label;
      if (!left) {
        clearInterval(iv);
        btn.removeAttribute('aria-busy');
      }
    }, 250);
    const dropEnd = Date.now() + 75_000;
    log('ok', 'Injecting: swallowing every message for 75 s (a minute will be missing)');
  },
  disconnect() {
    if (!feed) return log('error', 'No live feed (offline mode)');
    log('ok', 'Injected: socket closed');
    feed.dropConnection();
  },
  spike() {
    faults.rewriteNext((t) => ({ ...t, price: Math.round(t.price * 1.06 * 100) / 100 }));
    log('ok', 'Injecting: next print 6% above market · robust scale keeps the view; turn it off to compare');
  },
  async replay() {
    const s = stateOrNull();
    if (!s?.lastBar || !feed) return log('error', 'Replay needs the live relay');
    const before = s.stats.duplicates;
    const n = await feed.backfill(s.lastBar.time - 30 * 60);
    const after = stateOrNull()?.stats.duplicates ?? before;
    log('backfill', `Replayed ${n} bars from REST · ${after - before} identical (no-op), the rest corrected/backfilled`);
  },
};

function fire(b: HTMLButtonElement): void {
  // press feedback: the row flashes
  if (!reduceMotionNow()) b.animate([{ backgroundColor: 'rgba(255,255,255,0.14)' }, { backgroundColor: 'rgba(255,255,255,0)' }], { duration: 360, easing: 'ease-out' });
  if (!chart) return log('error', 'Chart is destroyed · recreate it first');
  FAULTS[b.dataset.fault!]?.(b);
}
document.querySelectorAll<HTMLButtonElement>('[data-fault]').forEach((b) => b.addEventListener('click', () => fire(b)));

// Esc closes the introduction first, then the floating Faults panel
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (introOpen) dismissIntro();
  else if (el.faults.classList.contains('open')) toggleFaults(false);
});

// ---------------- first-visit introduction ----------------
// A card over the chart, not a screen in front of it: the chart is live behind it from the first
// frame. It goes on its X, on Esc, or on the first touch, drag or wheel on the chart, and stays
// gone (one localStorage flag, no data). #intro in the URL shows it again.
const INTRO_KEY = 'tape.introSeen';
const intro = $('intro');
let introOpen = false;
function dismissIntro(): void {
  if (!introOpen) return;
  introOpen = false;
  intro.classList.remove('show');
  try {
    localStorage.setItem(INTRO_KEY, '1');
  } catch {}
  el.chart.removeEventListener('pointerdown', dismissIntro, true);
  el.chart.removeEventListener('wheel', dismissIntro, true);
  setTimeout(() => (intro.hidden = true), reduceMotionNow() ? 0 : 200);
}
{
  let seen = false;
  try {
    seen = localStorage.getItem(INTRO_KEY) === '1';
  } catch {}
  if (!seen || location.hash === '#intro') {
    introOpen = true;
    intro.hidden = false;
    $('introClose').addEventListener('click', dismissIntro);
    el.chart.addEventListener('pointerdown', dismissIntro, true);
    el.chart.addEventListener('wheel', dismissIntro, { capture: true, passive: true });
    setTimeout(() => intro.classList.add('show'), reduceMotionNow() ? 0 : 420);
  }
}

/** run fn once n more messages (applied or deduped) have reached the chart */
function afterTicks(n: number, fn: () => void): void {
  const seen = () => {
    const st = stateOrNull()?.stats;
    return st ? st.ticksApplied + st.duplicates : 0;
  };
  const start = seen();
  const iv = setInterval(() => {
    const s = stateOrNull();
    if (!s || seen() - start >= n) {
      clearInterval(iv);
      setTimeout(fn, 1200);
    }
  }, 500);
}

// ---------------- destroy / recreate ----------------

el.destroyBtn.addEventListener('click', () => {
  if (chart) {
    teardown();
    el.chart.innerHTML = '<div class="chart-gone">Chart destroyed. Every listener, observer, frame and timer released.</div>';
    el.destroyBtn.querySelector('.name')!.textContent = 'Recreate chart';
    setStatus('offline');
    syncReadouts();
    log('ok', 'destroy() called');
  } else {
    el.destroyBtn.querySelector('.name')!.textContent = 'Destroy chart';
    void boot(el.symbol.value);
  }
});

// ---------------- readouts ----------------

const int = new Intl.NumberFormat('en-US');
const statEls = {
  bars: el.stats.querySelector<HTMLElement>('[data-s="bars"]')!,
  dup: el.stats.querySelector<HTMLElement>('[data-s="dup"]')!,
  corr: el.stats.querySelector<HTMLElement>('[data-s="corr"]')!,
  gap: el.stats.querySelector<HTMLElement>('[data-s="gap"]')!,
};
const runtimeEls = Array.from(el.resources.querySelectorAll<HTMLElement>('[data-k]'));

function log(kind: string, text: string): void {
  const li = document.createElement('li');
  li.dataset.kind = kind;
  const t = document.createElement('time');
  t.textContent = clock.format(Date.now());
  const sp = document.createElement('span');
  sp.textContent = text;
  li.append(t, sp);
  el.log.prepend(li);
  while (el.log.childElementCount > 60) el.log.lastElementChild!.remove();
  slideIn(li);
}

/**
 * Newest row slides in; the rows below glide down by its height (FLIP) instead of jumping.
 * WAAPI on transform/opacity only; interruptible (a burst of events just retargets).
 */
function slideIn(li: HTMLElement): void {
  if (reduceMotionNow() || el.log.scrollTop > 0) return;
  const h = li.offsetHeight;
  const ease = 'cubic-bezier(0.23, 1, 0.32, 1)';
  li.animate([{ transform: 'translateY(-6px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: ease });
  let row = li.nextElementSibling as HTMLElement | null;
  for (let i = 0; row && i < 12; i++, row = row.nextElementSibling as HTMLElement | null) {
    row.animate([{ transform: `translateY(${-h}px)` }, { transform: 'none' }], { duration: 220, easing: ease, composite: 'add' });
  }
}

function setStat(node: HTMLElement, n: number, warnWhenNonZero = false): void {
  const txt = int.format(n);
  if (node.textContent !== txt) node.textContent = txt;
  if (warnWhenNonZero) {
    const kv = node.parentElement;
    const flag = n > 0 ? 'true' : 'false';
    if (kv && kv.dataset.warn !== flag) kv.dataset.warn = flag;
  }
}

function syncReadouts(): void {
  const r = resourceCounts();
  const total = r.listeners + r.observers + r.frames + r.timers;
  el.resources.classList.toggle('zero', total === 0);
  for (const b of runtimeEls) {
    const v = String(r[b.dataset.k as keyof typeof r]);
    if (b.textContent !== v) b.textContent = v;
  }
  const s = stateOrNull();
  const destroyed = s === null;
  if ((el.stats.dataset.destroyed === 'true') !== destroyed) {
    el.stats.dataset.destroyed = String(destroyed);
    el.statsDead.hidden = !destroyed;
  }
  if (s) {
    setStat(statEls.bars, s.baseBars);
    setStat(statEls.dup, s.stats.duplicates, true);
    setStat(statEls.corr, s.stats.corrections);
    setStat(statEls.gap, s.gaps.length, true);
  }
}

setInterval(syncReadouts, 500);

void boot(el.symbol.value);
