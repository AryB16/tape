# Tape: a lean, portable charting library (project rules)

Twelve Data hackathon, full-stack track. The task is in `PRODUCT.md` and overrides everything here. Visual rules for the demo page and the chart's look are in `DESIGN.md`. In DESIGN.md, **ignore every mention of Tailwind, shadcn, Motion, React and lightweight-charts**: tokens become plain CSS variables on the demo page and a theme object in the renderer; animations are CSS transitions.

## Hard constraints from the task

- **No third-party charting libraries.** No lightweight-charts, Chart.js, uPlot, ECharts, D3, Highcharts, amCharts. Do not load the `lightweight-charts` skill. All scale math, data handling and drawing is ours.
- **No frontend framework.** No React/Vue/Angular/Svelte. TypeScript + vanilla DOM + Canvas 2D.
- **No bloated build chain.** Library builds with `tsc` (ESM + types) and `esbuild` (one IIFE file for `<script>` tags). Vite only as the demo page's dev server/bundler.
- **Framework-agnostic core with zero DOM.** Must run and be tested in plain Node.
- Judges will wire it into a test harness without touching internals, test edge cases live, check `destroy()` cleanup, read the code, and ask us to defend every decision.

## Architecture (the main thing we're judged on)

```
packages/
  core/        pure TS, no DOM, no timers, no globals
    store.ts       bars per timeframe: sorted arrays, upsert by bucket time, explicit update rules
    aggregate.ts   ticks → OHLC buckets; higher timeframes derived from the base timeframe
    timescale.ts   bar index ↔ x, bar spacing, right offset, zoom around an anchor, pan clamping
    pricescale.ts  visible-range autoscale (robust mode), nice ticks, price ↔ y
    viewport.ts    viewport state + pure actions (pan, zoom, setTimeframe, resize) → new state
    scene.ts       builds a backend-agnostic draw list (rects, lines, text) for the visible range only
    indicators.ts  incremental EMA (and any indicator we keep)
    hit.ts         x/y → bar, price; crosshair snapping
    types.ts       Bar, Tick, Timeframe, Gap, Scene, events
  render-canvas/ the only DOM code
    renderer.ts    draws a Scene onto layered canvases (base + overlay), devicePixelRatio aware
    scheduler.ts   one rAF loop, dirty flags, coalesced updates; stops when idle
    input.ts       Pointer Events (mouse/touch/pen), wheel, two-pointer pinch, keyboard; maps to core actions
    resize.ts      ResizeObserver
  chart/         public API: createChart() wiring core + renderer
  feed/          optional, separate: WebSocket feed adapter with reconnect + REST backfill
apps/
  demo/          vanilla TS page: live chart, controls, fault-injection panel, harness examples
server/          Node + TS + ws relay on Railway (keeps the Twelve Data key secret)
```

**Portability rule:** core emits a `Scene` (plain data: rects, lines, polylines, text with coordinates and style tokens). The canvas renderer just paints it. A Flutter port reimplements `render-canvas` and `input` only and reuses the core logic 1:1. Write it so this claim is true and demonstrable.

## Public API (keep it this small)

```ts
const chart = createChart(container, options)   // options: timeframe, theme, timeZone, locale, features
chart.setHistory(bars: Bar[])                   // replaces data for the current symbol
chart.pushTick({ time, price, volume? })        // aggregated by core into the current bucket
chart.pushBar(bar: Bar)                         // upsert by bucket time
chart.setTimeframe('1m' | '5m' | '15m' | '1h')
chart.resize(width?, height?)                   // also automatic via ResizeObserver unless disabled
chart.on(event, handler) → unsubscribe          // 'crosshair' | 'viewport' | 'gap' | 'correction' | 'error'
chart.getState()                                // read-only snapshot for harnesses
chart.destroy()                                 // removes every listener, observer, rAF loop, timer, canvas
```

Ships as ESM + `.d.ts` and as one IIFE (`window.Tape.createChart`) so it works in TS projects, plain `<script>` pages and embedded/iframe views.

## Data update rules (explicit, unit-tested, written in DECISIONS.md)

- Bars keyed by bucket start time (UTC seconds), floored to the timeframe boundary. Arrays stay sorted; binary search for lookups.
- **Duplicate** (same bucket, same values) → no-op. **Same bucket, new values** → replace (idempotent upsert).
- **Out-of-order tick** for an older bucket inside the retained window → merge into that bucket: update high/low/volume; update close only if the tick is newer than the bucket's last tick. Emit `correction`.
- **Out-of-order bar** → upsert in place, re-derive higher timeframes for affected buckets only, recompute indicators from that point. Emit `correction`.
- **Missing intervals** → never invent candles. Record a `Gap` and draw it explicitly. Emit `gap`.
- **Reconnect** → the feed adapter backfills via REST from the last known bucket and calls `pushBar` for each; the upsert rules make replays safe.
- Twelve Data tick timestamps are floored to the minute; the relay stamps receive time in ms and sends both. Use receive time for intra-bucket ordering and say so in DECISIONS.md.

## Performance and hygiene

- Render only the visible range (+1 bar each side). Never iterate the whole dataset per frame.
- No allocation-heavy work per tick: update the last bucket, mark dirty, paint on the next rAF.
- Cap retained history (configurable, e.g. 50k base bars) with a ring/trim policy; no unbounded growth.
- Raw series live in closures/`#private` fields: never on `window`, never in DOM attributes or `dataset`.
- Be honest in README: anything sent to a browser can be read by its user; only the API key is protected (server-side relay).
- `destroy()` is verified by a test that counts listeners/observers/rAF/timers before and after.

## Features

The task requires research first, then a focused set built reliably, plus **at least two capabilities missing or awkward in TradingView**. Do the research (TradingView + Lightweight Charts, Highcharts Stock, amCharts, ECharts, uPlot, D3) and record it in `DECISIONS.md` with sources. Candidates to evaluate (verify each against real sources before choosing; reject with reasons if weak):
- **Data-integrity lane:** a thin strip under the time axis showing gaps, backfilled bars and corrected (late/out-of-order) bars, so the user can see which candles are original vs patched. Directly serves the task's edge-case focus.
- **Intrabar tick trail:** for the live candle (and recent ones while ticks are retained), draw the tick path inside the candle so the order of high and low is visible, information OHLC hides.
- **Robust autoscale:** autoscale on percentiles of the visible range so one spike wick doesn't flatten everything; clipped wicks shown with a small overflow mark.
- **Drag-to-measure without selecting a tool:** price change, %, bars and time between two points.

Pick 2–3 originals and do them properly. Core mechanics (scaling, pan/zoom incl. touch pinch, crosshair + hover inspection, timeframe switching, reconnect/dup/out-of-order/gap handling) come first and must be rock solid.

**Out of scope unless PRODUCT.md says otherwise:** drawing tools, many indicators, multiple panes, alerts, accounts, the old agent-API plan.

## Demo page (`apps/demo`)

Live BTC/USD (and one more symbol if cheap) from the relay; timeframe switcher; feature toggles; a **fault-injection panel** that wraps the feed and injects duplicates, out-of-order ticks/bars, dropped intervals and forced disconnects, so judges can see the rules work live; a "harness" section showing the same chart via plain `<script>` IIFE and inside an `<iframe>`; a live counter of active listeners/rAF/timers that drops to 0 after `destroy()`. Touch and mobile must work.

## Server relay (`server/`)

Same pattern as the practice run: Node + TS + ws, one upstream Twelve Data connection, `/health`, `/stream` (ticks with `receivedAt` ms, heartbeat every 15 s), `/history?symbol&interval&from` proxying REST time_series, CORS from `FRONTEND_ORIGIN`, `PORT` from env. API key only in Railway env.

## Tests

`node --test` (or vitest if quicker) on `packages/core`: store update rules (dup, out-of-order, gaps, replay after reconnect), aggregation, timescale/pricescale math, viewport actions. Running core tests in plain Node is itself the portability proof.

## Documents judges will read

- `DECISIONS.md`: research table, what we picked, what we rejected and why, things we tried that didn't work, every trade-off. Update it as you go, not at the end.
- `README.md`: what it is, live URLs, quick start (TS + script tag), API reference, architecture diagram, update rules, data-hygiene honesty, how to run tests.

## Working rules

- Deploy (Railway relay, Vercel demo) early and after every working feature. Push to the public GitHub repo after every phase. No deploys after 19:00; final push by 19:05.
- Never start the relay locally while Railway is running (free plan: one upstream connection).
- Never commit `.env`, keys, `.vercel/`, `node_modules/`, `dist/`.
- Small, scoped changes. If stuck 30 min, cut and note it in DECISIONS.md.
