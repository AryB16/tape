# Tape

A lean candlestick chart library written from scratch: TypeScript and Canvas 2D, no chart library, no framework, no runtime dependencies. The core has no DOM. It holds the data, applies the update rules, does the scale math and builds a plain-data `Scene`. A small canvas layer paints that scene. The core runs and is tested in plain Node, and a Flutter port would reuse it and rewrite only the painter and input.

- **Live demo:** https://tape-web-topaz.vercel.app (BTC/USD and ETH/USD from Twelve Data, fault-injection panel, destroy counter)
- **Harness:** https://tape-web-topaz.vercel.app/harness.html (the same library via a plain `<script>` tag and inside an `<iframe>`)
- **Relay:** https://relay-production-5d11cb0a.up.railway.app/health
- **Decisions, research, what didn't work:** [DECISIONS.md](DECISIONS.md)

Three things we built that we didn't find in the tools we studied (sources in DECISIONS.md):

1. **Integrity lane.** A strip under the time axis shows, per candle, whether it is original, backfilled, corrected by late data, incomplete (messages lost) or a gap. When data is patched, you can see which candles changed.
2. **Robust autoscale.** One bad print doesn't flatten the chart. Bodies always stay in view, an outlier wick is clipped with a chevron, and its true extreme is labelled on the price axis.
3. **Intrabar tick trail.** The real tick path is drawn inside recent candles, so you can see whether the high or the low came first.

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

## Architecture

**The same core drives Canvas in the browser and SVG in Node; a Flutter painter would be the third.** The core turns data into a `Scene`, a plain list of draw commands. `render-canvas` paints it in the browser. `render-svg` turns the identical scene into an SVG string in plain Node, with no DOM. The image below was produced by `npm run render:svg`; no browser was involved:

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
- **Late tick into an older bucket** → widen high and low only. Open and close of a closed bucket are final, because a delayed message always has the newest receive time.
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
npm test            # plain Node: core rules, scales, derive, scene, destroy() cleanup, feed, SVG goldens
npm run render:svg  # the fixture chart → docs/snapshot.svg, no browser
npm run typecheck
npm run build:lib   # dist/ ESM + .d.ts (tsc) and dist/tape.iife.js (esbuild, 47 KB / 16 KB gzip)
npm run dev         # demo at http://localhost:5173 (uses the deployed relay)
npm run soak        # 14 simulated days of ticks through the core; heap stays flat
```

The tests run TypeScript directly with Node's type stripping (Node 22.6+). Running the core tests in Node, with no DOM, is itself the portability check. The relay is in `server/` (Node + `ws`) and needs `TWELVE_DATA_API_KEY` and `FRONTEND_ORIGIN`; see `.env.example`.

## Measured

At 1024×668, rebuilding the scene and painting both canvases took a median of 0.3–0.5 ms per pan step (p95 0.8 ms), with 120 or 625 bars visible. The demo page's JS heap was about 9 MB. Under the soak, memory stayed flat once the bar cap was reached. Method and caveats are in [DECISIONS.md § 8](DECISIONS.md#8-measurements-13-dec).
