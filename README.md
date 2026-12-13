<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img alt="Tape" src="docs/logo-light.svg" width="360">
  </picture>
</p>

<h3 align="center">A real-time candlestick chart library, written from scratch.</h3>

<p align="center">
  TypeScript and Canvas 2D · no chart library · no framework · zero runtime dependencies<br>
  A core with no DOM that runs in Node · live Twelve Data feed · built solo in one day
</p>

<p align="center">
  <a href="https://tape-web-topaz.vercel.app"><b>▶&nbsp; Live demo</b></a>
  &nbsp;·&nbsp;
  <a href="https://tape-web-topaz.vercel.app/harness.html">Harness</a>
  &nbsp;·&nbsp;
  <a href="#for-judges-check-every-claim-in-5-minutes">For judges</a>
  &nbsp;·&nbsp;
  <a href="DECISIONS.md">Decisions</a>
  &nbsp;·&nbsp;
  <a href="#api">API</a>
</p>

<p align="center">
  <img alt="tests" src="https://img.shields.io/badge/tests-76%20passing%20in%20Node-2BD9A1?style=flat-square">
  <img alt="bundle" src="https://img.shields.io/badge/bundle-19.4%20KB%20gzipped-5AB8FF?style=flat-square">
  <img alt="dependencies" src="https://img.shields.io/badge/runtime%20deps-0-2BD9A1?style=flat-square">
  <img alt="pan" src="https://img.shields.io/badge/pan-60%20fps-5AB8FF?style=flat-square">
  <img alt="typescript" src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white">
</p>

<p align="center">
  <a href="https://tape-web-topaz.vercel.app"><img alt="Tape live: BTC/USD with the crosshair readout, the integrity lane and the fault-injection panel" src="docs/demo.png" width="920"></a>
</p>

## What you're looking at

Live BTC/USD (and ETH/USD) from Twelve Data, through our relay, drawn by our own engine. Every candle is built from real ticks about once a second, and a 2-second drag-pan holds a steady 60 fps (16.7 ms per frame, none over 20 ms, measured on the live site). The panel on the right breaks the feed on purpose (duplicates, reordering, dropped minutes, disconnects, bad prints) so you can watch the chart stay correct.

### Three things TradingView doesn't do (sources in [DECISIONS.md §3](DECISIONS.md#3-original-features-not-in-tradingview-or-awkward-there))

| | The problem | What Tape does |
|---|---|---|
| **Integrity lane** | After a reconnect, candles change and you can't tell which (Zerodha, cTrader users; TradingView's own repainting doc) | A strip under the time axis marks every candle *original*, *backfilled*, *corrected*, *incomplete* or a *gap*. Hover says what changed, before and after. |
| **Robust autoscale** | One bad print flattens the whole chart; the usual advice is a manual scale that then stops following price | Bodies always stay in view. Only a wildly out-of-scale wick is clipped, with a chevron and its true extreme labelled on the axis. |
| **Intrabar tick trail** | OHLC hides whether the high or the low came first; TradingView guesses on historical bars | The real tick path is drawn inside recent candles, and the readout says which came first. |

### Built like a library, not a page

- **Six-call API**: `createChart`, `setHistory`, `pushTick`, `pushBar`, `setTimeframe`, `destroy` (plus `resize`, `on`, `getState`). Ships as ESM + `.d.ts` and as one `<script>` file.
- **The core has no DOM.** It compiles with no DOM types, and it emits a plain-data `Scene` that a Canvas painter, an SVG renderer (in Node) and a Flutter sketch all consume.
- **Correct under chaos.** 200 random fault mixes (360,000 ticks, 50,362 duplicates, 40,853 reorders, 29,011 drops, 908 disconnects) converge to exactly the candles a clean feed produces, on every timeframe.
- **`destroy()` leaves nothing.** Listeners, observers, animation frames and timers all go to 0, counted live in the demo's status bar and in a test.
- **The API key never reaches the browser.** It lives only on the relay; `npm run verify` checks that it appears in no tracked or shipped file.

**Running now:** demo on Vercel, relay on Railway ([`/health`](https://relay-production-5d11cb0a.up.railway.app/health): one upstream Twelve Data socket, fanned out to every viewer). Source for both is in this repo (`apps/demo`, `server/`).

## For judges: check every claim in 5 minutes

**1. One command** (Node 22.6+):

```bash
git clone https://github.com/AryB16/tape && cd tape && npm ci && npm run verify
```

It runs every test in plain Node and prints a scorecard grouped by your criteria. It includes the **chaos test**: 200 random fault mixes, 360,000 ticks with 50,362 duplicates, 40,853 reorders, 29,011 drops and 908 disconnects. After the feed's own healing (2,819 REST backfills), every candle on 1m, 5m, 15m and 1h equals the candle a clean feed produces. With healing switched off, the same test fails on its first seed. The scorecard also builds and measures the bundle, compiles the core with no DOM types, scans the core for browser globals and timers, renders the chart to SVG in Node, and checks that the API key is in no tracked or shipped file.

**2. Wire it into any page without touching internals.** Open `about:blank`, then paste this into DevTools:

```js
await new Promise((ok) => document.head.append(Object.assign(document.createElement('script'), { src: 'https://tape-web-topaz.vercel.app/tape.iife.js', onload: ok })));
const { createChart, resourceCounts, testing } = Tape;
const box = (top) => document.body.appendChild(Object.assign(document.createElement('div'), { style: `position:fixed;left:2%;width:96%;top:${top}%;height:46%` }));
const ticks = testing.syntheticTicks(3600, { price: 48_000 });               // one hour at 1 tick/s
const clean = createChart(box(2)), faulty = createChart(box(52));
ticks.forEach((t) => clean.pushTick(t));
const feed = testing.createFaultyFeed(ticks, { duplicateRate: 0.2, reorderRate: 0.2, seed: 42 });
feed.pipe(faulty);
console.log(feed.stats, faulty.getState().stats.duplicates, 'duplicates ignored');
console.log(JSON.stringify(faulty.getState().lastBar) === JSON.stringify(clean.getState().lastBar), resourceCounts());
```

You get two charts, one fed cleanly and one through 732 duplicates and 585 reorders, and they draw the same candles. Then run `clean.destroy(); faulty.destroy(); resourceCounts()` and every counter reads 0.

**3. Try to break it live** on the [demo](https://tape-web-topaz.vercel.app). Open **Faults**, then:
- Press **Duplicate ×5**: the `dup` count in the status bar rises and the candle doesn't move.
- Press **Drop 75 s**: the bars are marked Incomplete, then backfilled; watch the DATA lane under the time axis.
- Press **Disconnect**: the chart reconnects, backfills, and the lane shows which candles were patched.
- Press **Spike**: one bad print, clipped by robust scale, with its true high labelled on the axis.
- Then **Destroy chart**: the runtime counters in the status bar drop to 0.

On the [harness](https://tape-web-topaz.vercel.app/harness.html), destroy one of the four live charts and the other three keep ticking.

**Where each criterion is answered**

| Criterion | Evidence |
|---|---|
| Live feed, scales, edge cases | [store.ts](packages/core/store.ts) update rules, [store.test.ts](packages/core/test/store.test.ts), [chaos.test.ts](packages/testing/test/chaos.test.ts), the demo's Faults panel |
| API, integration, cleanup | [API](#api), the paste above, [destroy.test.ts](packages/chart/test/destroy.test.ts), the [harness](https://tape-web-topaz.vercel.app/harness.html) (`<script>`, `<iframe>`, four instances), touch and pinch in [input.ts](packages/render-canvas/input.ts) |
| Architecture, portability | [Architecture](#architecture): core → plain-data `Scene` → Canvas, [SVG in Node](packages/render-svg/index.ts), [Flutter sketch](examples/flutter_painter.dart) |
| Product judgment, original features | [DECISIONS.md §1–3](DECISIONS.md): research table with sources; integrity lane, robust autoscale, tick trail |
| Decision-making | [DECISIONS.md](DECISIONS.md): every trade-off, §7 *Things we tried that didn't work*, §9 *Questions we expect*, §10 *Known limits* |
| Data hygiene | [Data hygiene, honestly](#data-hygiene-honestly): raw series in private fields, visible range only, the API key only on the relay |

## Quick start

### TypeScript / ESM

```ts
import { createChart } from 'tape-chart';

const chart = createChart(document.getElementById('chart')!, { timeframe: '5m' });
chart.setHistory(bars);                                  // Bar[] of the base timeframe (1m)
socket.onmessage = (e) => chart.pushTick(JSON.parse(e.data)); // { time, price, receivedAt?, seq? }
chart.on('gap', (g) => console.warn('missing', g));
// later
chart.destroy();
```

A complete, typechecked version that fetches history, streams ticks and cleans up is in [examples/quickstart.ts](examples/quickstart.ts).

### Plain `<script>` tag

```html
<div id="chart" style="height: 400px"></div>
<script src="https://tape-web-topaz.vercel.app/tape.iife.js"></script>
<script>
  const chart = Tape.createChart(document.getElementById('chart'));
  chart.setHistory(bars);
  chart.pushTick({ time: 1797153600, price: 48250.5 });
</script>
```

[apps/demo/public/embed.html](apps/demo/public/embed.html) is a 50-line live chart built this way, with reconnect and backfill. The harness page puts it in an `<iframe>` and drives it with `postMessage` only.

## API

```ts
createChart(container: HTMLElement, options?: ChartOptions): Chart
```

| Option | Default | |
|---|---|---|
| `timeframe` | `baseTimeframe` | `'1m' \| '5m' \| '15m' \| '1h'` shown first |
| `baseTimeframe` | `'1m'` | timeframe of the bars you push; higher ones are derived |
| `theme` | `'dark'` | `'dark'`, `'light'` or a partial theme object |
| `timeZone`, `locale` | runtime's | axis labels only; buckets are always UTC |
| `features` | all on, EMA 20 | `{ integrityLane, robustAutoscale, tickTrail, ema, magnet }` |
| `autoResize` | `true` | follow the container with a ResizeObserver |
| `height` | container's | fixed CSS height (400 px if the container has none) |
| `maxBars` | `50000` | cap on retained base bars |
| `label` | none | what the chart shows, e.g. `'BTC/USD'`; used in its accessible name |

| Method | |
|---|---|
| `setHistory(bars)` | replace all data |
| `pushTick(tick)` | one live price; the core aggregates it into the right bucket |
| `pushBar(bar, source?)` | upsert a whole bar by bucket time; `source: 'backfill'` marks it in the lane |
| `setTimeframe(tf)` | instant, no refetch; keeps the right edge and bar spacing |
| `resize(w?, h?)` | fixed size, or re-measure the container with no arguments |
| `on(event, handler)` → `unsubscribe` | `'crosshair' \| 'viewport' \| 'gap' \| 'correction' \| 'error'` |
| `getState()` | read-only snapshot: timeframe, size, bar counts, visible range, price range, gaps, stats, `destroyed` |
| `setFeatures(partial)`, `scrollToLive()` | |
| `destroy()` | removes every listener, observer, animation frame, timer and canvas. Idempotent; later calls are no-ops |

Errors don't throw into your code. A bad bar, or a handler that throws, becomes an `error` event. `resourceCounts()` (also `Tape.resourceCounts()`) reports the live listeners, observers, frames and timers, so a harness can assert that they are 0 after `destroy()`.

The optional feed adapter (`tape-chart/feed`) handles the WebSocket side for our relay: stale detection, reconnect with backoff, REST backfill, sequence-gap detection. It talks to the chart only through `pushTick` and `pushBar`, the same calls a harness uses.

## Test it yourself in 10 lines

`tape-chart/testing` (also `Tape.testing` in the script build) wraps any tick source and breaks it the way networks do: duplicates, reordering, drops and disconnects. It is seeded, so a failing run replays exactly.

```ts
import { createChart, resourceCounts } from 'tape-chart';
import { createFaultyFeed, syntheticTicks } from 'tape-chart/testing';

const chart = createChart(document.getElementById('chart')!);
const feed = createFaultyFeed(syntheticTicks(3600, { price: 48_000 }), { duplicateRate: 0.1, reorderRate: 0.1, dropRate: 0.02, seed: 42 });
feed.pipe(chart);                                                  // or feed.subscribe({ tick, disconnect, reconnect })
const { stats } = chart.getState();
console.assert(stats.duplicates === feed.stats.duplicated);       // 352 sent twice, 352 recognised, none applied twice
console.assert(stats.seqJumps - stats.seqHealed > 0);              // reorders heal; the 75 real drops stay visible as jumps
chart.destroy();
console.assert(Object.values(resourceCounts()).every((n) => n === 0)); // no listener, observer, frame or timer left
```

Wrap your own stream instead of `syntheticTicks`: any `(emit) => unsubscribe` function works. `disconnectEvery: n` swallows a run of ticks every *n* and calls `reconnect({ lastTime, missed })`, so you can backfill with `pushBar(bar, 'backfill')` the way our feed adapter does.

`feed.pipe(target)` is shorthand for delivering straight into anything with `pushTick`, including a bare `ChartModel` in Node, which is how `packages/testing/test` proves that **duplicates plus reordering leave the chart byte-for-byte identical to a clean feed** (30 minutes of ticks, 20% duplicated, 20% reordered).

Writing that test found a real bug in our own store, now fixed (see DECISIONS §7).

### `getState()`

A plain snapshot; changing it changes nothing.

| Field | |
|---|---|
| `timeframe`, `baseTimeframe` | shown timeframe; the one you push (higher ones are derived) |
| `width`, `height` | CSS pixels |
| `bars`, `baseBars` | bars in the shown timeframe; retained base bars (capped by `maxBars`) |
| `firstTime`, `lastTime`, `lastBar` | bucket start times (UTC s) and the newest bar |
| `visible` | `{ from, to, bars }` currently on screen |
| `priceRange` | `{ min, max }` of the price scale, or `null` before data |
| `barSpacing`, `followLive` | zoom level in px per bar; whether the view tracks new bars |
| `gaps` | `{ from, to, bars, reason, missing? }[]`: missing intervals (`no-data`, `dropped`, `healed`), never filled with invented candles |
| `stats` | `ticksApplied`, `duplicates`, `corrections`, `gapsOpened`, `rejected`, `trimmed`, `seqJumps`, `seqHealed` |
| `features` | current feature toggles |
| `destroyed` | `true` after `destroy()` |

## Accessibility

- The chart is a focusable element (`role="application"`, `aria-roledescription="chart"`). Arrow keys pan, `+`/`−` zoom, `End` returns to live, and keyboard focus shows a visible ring.
- Its accessible name tracks the data: symbol (`label` option), timeframe, last price, last move and the number of gaps. It is generated by the core (`describe()`), so the same text could back a native port's semantics. It is deliberately not a live region, so a screen reader reads it on focus instead of every second.
- `prefers-reduced-motion`: no pan inertia, no fading flash, no sliding button.
- Axis and legend text meet WCAG AA contrast (4.6:1 or better) in both themes.

## Architecture

**The same core drives Canvas in the browser and SVG in Node; a Flutter painter is the third ([examples/flutter_painter.dart](examples/flutter_painter.dart)).** The core turns data into a `Scene`, a plain list of draw commands. `render-canvas` paints it in the browser. `render-svg` turns the identical scene into an SVG string in plain Node, with no DOM. [examples/flutter_painter.dart](examples/flutter_painter.dart) maps the same six `DrawOp` cases 1:1 onto Flutter's `CustomPainter` (`drawRect`, `drawLine`, `drawPath`, `TextPainter`, `clipRect`); it is an untested sketch, since we have no Flutter build here. The legend comes in two forms: `scene.legend.ops` for painters, and `scene.legend.lines` (structured spans) for hosts that show it as native text. The browser shows it as a small DOM readout; Flutter could hand it to `Semantics`. The image below was produced by `npm run render:svg`; no browser was involved:

![Chart rendered to SVG in Node by render-svg](docs/snapshot.svg)

Golden tests (`packages/render-svg/test`) pin a fixed dataset to byte-identical SVG. A change to the scale math, the lane or the axis labels shows up as a reviewable diff.

```
            ┌──────────────── packages/core (no DOM, no timers, ES2022 lib only) ─────────────────┐
 ticks ──▶  │ store.ts      bars per bucket, update rules, seq dedupe/loss, provenance flags        │
 bars  ──▶  │ aggregate.ts  5m/15m/1h derived from 1m, rebuilt from the first changed bucket         │
            │ indicators.ts incremental EMA     timescale.ts / pricescale.ts  pure scale math        │
            │ viewport.ts   pan/zoom/resize/timeframe as pure state transitions   hit.ts  crosshair  │
            │ scene.ts      visible range only ──▶ Scene { base: DrawOp[], overlay: DrawOp[] }       │
            └───────────────────────────────────────────────┬────────────────────────────────────────┘
                                                            │ plain data: rects, segments, polyline, text, labels
            ┌──────── packages/render-canvas (the only DOM code) ──────────┐   packages/render-svg:
                                                                             same Scene → SVG string,
                                                                             plain Node, golden-tested
            │ painter.ts  DrawOp[] → Canvas 2D (DPR aware, batched by style)│   a Flutter port rewrites
            │ surface.ts  base + overlay canvases   scheduler.ts  one rAF,  │   these files with
            │ input.ts    pointer/touch/pinch/wheel/keys → core actions     │   CustomPainter + gestures
            │ resources.ts every listener/observer/frame/timer, disposable  │
            └──────────────────────────────┬────────────────────────────────┘
            packages/chart   createChart(): the public API (private #fields, nothing on window)
            packages/feed    optional WebSocket + REST adapter        server/  Node relay (keeps the API key)
```

- **Rendering cost follows the view, not the data.** The scene covers the visible range plus one bar each side, and lookups are binary searches into columnar arrays. Hovering repaints only the overlay canvas.
- **Idle means idle.** The scheduler requests a frame only when something is dirty. A quiet chart holds no rAF loop, and ticks that arrive between frames coalesce into one paint.
- **Portability is checked by the compiler.** The core compiles against `lib: ES2022` with no DOM types, so a stray `document` or `window` in core fails the build.

## Data update rules

Bars are keyed by bucket start (UTC seconds). The full table, with the reason for each rule, is in [DECISIONS.md § 5](DECISIONS.md#5-data-update-rules), and each rule has a test in `packages/core/test/store.test.ts`.

- **Duplicate** (same `seq`, or the same bar again) → no-op. This makes reconnect replays safe.
- **Same bucket, new values** → replace. For an older bar this counts as a correction: the lane marks it and a `correction` event carries the before and after values.
- **Late tick into an older bucket** → if it was received (at the relay) after the next bucket's first tick, widen high and low only: open and close are final, because a message the provider delivers late always has the newest receive time. If it was received before, it was only reordered in transit, and receive time still orders it, so it can move open or close. Either way it is a correction.
- **Missing interval** → never invent a candle. A `gap` is recorded, drawn as a shaded slot and emitted as an event.
- **`seq` jump** (messages lost) → the bars are marked incomplete and the feed backfills over REST. If the missing messages show up later out of order, the mark is cleared.
- **Ordering inside a bucket** uses the relay's `receivedAt`. We observed that Twelve Data's price events carry minute-floored timestamps, so the provider time cannot order ticks within a minute.

## Data hygiene, honestly

- Raw series live in private class fields and closures: never on `window`, in DOM attributes or in `dataset`. The demo exposes a handle only with `?debug`.
- Only the visible range is turned into draw commands. The canvas holds pixels, not data.
- **What we can't protect:** anything sent to a browser can be read by its user (devtools, the network tab, the WebSocket frames). Hiding data from the page's own user is not possible client-side. What we protect is the **Twelve Data API key**: it lives only in the Railway relay's environment, and the browser talks to the relay, never to Twelve Data. The relay checks the origin on WebSocket upgrades, limits `/history` to 20 requests a minute per IP, and never echoes upstream URLs in errors.

## Run it

```bash
npm install
npm run verify      # the scorecard above: every claim, checked
npm test            # plain Node: core rules, scales, derive, scene, destroy() cleanup, feed, SVG goldens, chaos
npm run render:svg  # the fixture chart → docs/snapshot.svg, no browser
npm run typecheck
npm run build:lib   # dist/ ESM + .d.ts (tsc) and dist/tape.iife.js (esbuild, 55 KB / 19.4 KB gzip)
npm run dev         # demo at http://localhost:5173 (uses the deployed relay)
npm run soak        # 14 simulated days of ticks through the core; heap stays flat
```

The tests run TypeScript directly with Node's type stripping (Node 22.6+). Running the core tests in Node, with no DOM, is itself the portability check. The relay is in `server/` (Node + `ws`) and needs `TWELVE_DATA_API_KEY` and `FRONTEND_ORIGIN`; see `.env.example`.

## Measured

At 1024×668, rebuilding the scene and painting both canvases took a median of 0.3–0.5 ms per pan step (p95 0.8 ms), with 120 or 625 bars visible. The demo page's JS heap was about 9 MB. Under the soak, memory stayed flat once the bar cap was reached. Method and caveats are in [DECISIONS.md § 8](DECISIONS.md#8-measurements-13-dec).
