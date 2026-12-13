// Self-hosted fonts (bundled by Vite): Manrope for UI text, DM Mono for every number.
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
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
  destroyBtn: $('destroyBtn'),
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
    el.delta.textContent = `${d >= 0 ? '▲ +' : '▼ −'}${Math.abs(d).toFixed(2)}%`;
    el.delta.className = `delta mono ${d >= 0 ? 'up' : 'down'}`;
  }
}

const STATUS_TEXT: Record<FeedStatus, string> = {
  connecting: 'Connecting',
  live: 'Live',
  stale: 'Stale',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
};
function setStatus(s: FeedStatus): void {
  el.status.dataset.state = s;
  el.status.lastElementChild!.textContent = offline && s === 'offline' ? 'Offline · simulated' : STATUS_TEXT[s];
}

// ---------------- toolbar ----------------

el.tf.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b?.dataset.tf) return;
  timeframe = b.dataset.tf as Timeframe;
  for (const x of el.tf.querySelectorAll('button')) x.setAttribute('aria-checked', String(x === b));
  placeThumb();
  chart?.setTimeframe(timeframe);
});

/** the segmented control's thumb sits under the checked segment (transform only) */
function placeThumb(): void {
  const on = el.tf.querySelector<HTMLElement>('[aria-checked="true"]');
  const thumb = el.tf.querySelector<HTMLElement>('.seg-thumb');
  if (on && thumb) thumb.style.setProperty('--x', `${on.offsetLeft - 2}px`);
}
placeThumb();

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
function toggleFaults(open = el.faults.hidden): void {
  el.faults.hidden = !open;
  el.faultsBtn.setAttribute('aria-expanded', String(open));
}
if (matchMedia('(min-width: 1100px)').matches) toggleFaults(true);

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
    faults.drop(75_000);
    btn.setAttribute('aria-busy', 'true');
    const label = btn.textContent;
    const iv = setInterval(() => {
      const left = Math.max(0, Math.ceil((dropEnd - Date.now()) / 1000));
      btn.textContent = left ? `Dropping… ${left} s (${faults.dropped} lost)` : label;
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

document.querySelectorAll<HTMLButtonElement>('[data-fault]').forEach((b) =>
  b.addEventListener('click', () => {
    if (!chart) return log('error', 'Chart is destroyed · recreate it first');
    FAULTS[b.dataset.fault!]?.(b);
  }),
);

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
    el.destroyBtn.textContent = 'Recreate chart';
    setStatus('offline');
    log('ok', 'destroy() called');
  } else {
    el.destroyBtn.textContent = 'Destroy chart';
    void boot(el.symbol.value);
  }
});

// ---------------- readouts ----------------

const int = new Intl.NumberFormat('en-US');
const stat = (n: number, label: string) => `<span><b>${int.format(n)}</b> ${label}</span>`;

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
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
function slideIn(li: HTMLElement): void {
  if (reduceMotion.matches || el.log.scrollTop > 0) return;
  const h = li.offsetHeight;
  const ease = 'cubic-bezier(0.23, 1, 0.32, 1)';
  li.animate([{ transform: 'translateY(-6px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: ease });
  let row = li.nextElementSibling as HTMLElement | null;
  for (let i = 0; row && i < 12; i++, row = row.nextElementSibling as HTMLElement | null) {
    row.animate([{ transform: `translateY(${-h}px)` }, { transform: 'none' }], { duration: 220, easing: ease, composite: 'add' });
  }
}

setInterval(() => {
  const r = resourceCounts();
  const total = r.listeners + r.observers + r.frames + r.timers;
  el.resources.classList.toggle('zero', total === 0);
  for (const dd of el.resources.querySelectorAll<HTMLElement>('dd')) {
    const v = String(r[dd.dataset.k as keyof typeof r]);
    if (dd.textContent !== v) dd.textContent = v;
  }
  const s = stateOrNull();
  const html = s
    ? stat(s.baseBars, 'bars') + stat(s.stats.duplicates, 'dup') + stat(s.stats.corrections, 'corr') + stat(s.stats.seqJumps, 'jumps') + stat(s.gaps.length, 'gaps')
    : '<span>destroyed</span>';
  if (el.stats.innerHTML !== html) el.stats.innerHTML = html;
}, 500);

void boot(el.symbol.value);
