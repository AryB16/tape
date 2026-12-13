# Decisions

Every non-obvious choice, why we made it, what we rejected and what didn't work. Updated as we go, not at the end.

## 1. Research (what users value, where they hit friction)

| Tool | What works (keep the idea) | Friction (sources) | What we take |
|---|---|---|---|
| **TradingView / Lightweight Charts** | Bar-index time scale (no empty nights), right offset, kinetic scroll, magnet crosshair, last-price line, Shift+click measure that users like. | Whitespace items still validated as OHLC and throw ([#1526](https://github.com/tradingview/lightweight-charts/issues/1526)); adding bars while scrolled causes time-scale jumps ([#1521](https://github.com/tradingview/lightweight-charts/issues/1521)); behaviour when new data replaces whitespace changed between 4.0 and 4.1 ([release notes](https://tradingview.github.io/lightweight-charts/docs/release-notes)). Historical bars have no intrabar path; the order of high and low is guessed, and real intrabar data ("Bar Magnifier") is a paid backtesting feature ([TV blog](https://www.tradingview.com/blog/en/accurate-backtesting-with-bar-magnifier-31746), [support](https://www.tradingview.com/support/solutions/43000669285-what-s-bar-magnifier-backtesting-mode/), [community script "Intrabar Ambiguity"](https://www.tradingview.com/script/QXyp6oKQ-Intrabar-Ambiguity-Which-Hit-First-Stop-or-Target/)). Bad-data wicks are a known problem users diagnose by eye ([TV idea: spotting a database error](https://www.tradingview.com/chart/UBS/FEWBayOf-How-to-spot-an-error-in-the-database-UBS-example/)). Scripts "repaint" because live bars differ from stored history ([TV support](https://www.tradingview.com/support/solutions/43000478429-script-or-strategy-gives-different-results-after-refreshing-the-page-repainting/)). | Interaction model (kinetic pan, zoom at cursor, magnet crosshair, right offset, back-to-live). Explicit upsert rules so scrolling while data arrives never jumps. |
| **Highcharts Stock** | Ordinal axis removes non-trading gaps; `gapSize` draws gaps; pixel-based data grouping ([docs](https://www.highcharts.com/docs/stock/data-grouping), [ordinal](https://api.highcharts.com/highstock/xAxis.ordinal)). | Grouping can push points past `gapSize` and make the graph disappear ([gapSize note](https://api.highcharts.com/highstock/series.ao.gapSize)); ordinal axis breaks with unaligned series; SVG node per point is slow (50k scatter 307 ms in [ApexCharts benchmark](https://apexcharts.com/blog/javascript-chart-library-benchmark/)). | Gaps must be a first-class, explicit object, not a side effect of a threshold. Canvas, not SVG. |
| **amCharts 5** | Dynamic data grouping, on-demand loading ([demo](https://www.amcharts.com/demos/data-grouping-50k-points/)). | Its own performance guide tells you to disable animations and cut detail to stay fast ([amCharts docs](https://www.amcharts.com/docs/v4/concepts/performance/), v4 page; the v5 equivalent is not published as a page); heavy object model per candle. | Plain arrays, no per-candle objects, no animation of data. |
| **ECharts** | `inside` dataZoom with pinch, large/progressive mode for 200K candles ([official changelog](https://echarts.apache.org/en/changelog.html), 4.1.0). | Speed is opt-in: you tune `large`, `largeThreshold`, `progressive`, `progressiveThreshold` and dataZoom `filterMode` to stay smooth on big series ([option reference](https://echarts.apache.org/en/option.html#series-candlestick.large)). | Fast by construction: render only the visible slice, no options to "make it fast". |
| **uPlot** | Tiny; fastest full-data updates in a vendor's benchmark (~2,560 full 50k-point replacements/s vs Chart.js ~232, Highcharts ~13: [ApexCharts benchmark](https://apexcharts.com/blog/javascript-chart-library-benchmark/), [uPlot](https://leeoniya.github.io/uPlot)). Columnar arrays. | Not a trading chart: no kinetic pan, minimal touch, OHLC is an add-on. | Typed/columnar thinking, one canvas pass, no retained scene graph in the DOM. |
| **D3** | Scales are pure functions (`domain → range`), separated from rendering. | Toolkit, not a chart: you write all interaction yourself; SVG by default. | Our scales are pure functions in core, the same idea, without the dependency. |
| **Other terminals** (Zerodha, cTrader, Sierra Chart, MetaTrader) | – | Candles built live differ after reload and users can't tell which ones changed ([Zerodha support](https://support.zerodha.com/category/trading-and-markets/charts-and-orders/charts/articles/value-of-historical-candles-on-refresh), [cTrader forum](https://community.ctrader.com/forum/ctrader-web/38245/)). One bad print wrecks autoscale; the advice is to switch to a fixed/manual scale, which then stops following price ([Sierra Chart: "Occasional vertical spike/drop"](https://www.sierrachart.com/SupportBoard.php?ThreadID=103791), [MQL5 forum](https://www.mql5.com/en/forum/480853)). | Two of our originals come straight from these complaints. |

## 2. Core feature set (built first, must be rock solid)

| Feature | Why |
|---|---|
| Candles + time axis + price axis with nice ticks | The minimum that is a trading chart. |
| History + live ticks, aggregated in core | Task requirement; aggregation in core keeps the Flutter port honest. |
| Timeframes 1m / 5m / 15m / 1h, derived from 1m | One source of truth; switching is instant (no refetch) and higher TFs can never disagree with 1m. |
| Pan (drag + kinetic), zoom (wheel at cursor, pinch at midpoint), keyboard (← → + − End Esc) | The thing users do most. Zoom must keep the bar under the cursor fixed or it feels broken. |
| Crosshair with magnet to close + OHLC legend | Hover inspection is the task's own words. Magnet because a free crosshair reads a meaningless price. |
| Last-price line + label | Answers "where is it now" without reading the candle. |
| Back-to-live | When scrolled away, live bars must not yank the view; one tap returns. |
| EMA(20), incremental | One indicator to prove the indicator path (recompute from a corrected bar). More indicators are breadth, not depth. |
| Explicit update rules (dup / out-of-order / gap / replay) | Judged live with fault injection. Written below and unit-tested. |

## 3. Original features (not in TradingView, or awkward there)

1. **Data-integrity lane.** A thin strip under the candles: each bar slot shows whether its candle is *original* (from history or live ticks in order), *backfilled* (filled from REST after a disconnect), *corrected* (changed by a late tick/bar after first being drawn), *incomplete* (the feed's sequence number jumped while it formed: messages were lost, backfill pending), or a *gap* (no data; we never invent a candle). Hover shows what happened ("Corrected · late tick · close 47,512.10 → 47,509.00"). Pain point: users on several platforms report candles changing after refresh/reconnect and cannot tell which ones (Zerodha, cTrader above; TradingView's own repainting doc). None of the tools we studied shows provenance per candle. It also makes our fault-injection demo self-explaining.
2. **Robust autoscale with overflow marks.** Candle bodies (open/close) are always fully in view. A *wick* is clipped only if it reaches past the 95th percentile of visible highs (5th of lows) by more than 8 × the median candle range. Clipped wicks get a chevron at the edge, the true extreme is shown on the price axis (↑ 48,210.00), and the hover legend says it was clipped. Pain point: one bad print flattens the chart and the advice elsewhere is a manual scale, which then stops following price (Sierra Chart, MQL5 threads above). We never hide where price opened or closed; only a wick that is wildly out of scale with its neighbours. Toggle off for strict min/max.
3. **Intrabar tick trail.** For the live candle and recent ones (while ticks are retained, capped), draw the actual tick path inside the candle body as a thin polyline, so you see whether the high came before the low. Pain point: OHLC hides order; TradingView guesses it on historical bars and sells real intrabar detail as a premium backtesting mode (sources above). We have the ticks anyway (~1/s), so it costs nothing to keep them. Third priority: cut first if behind schedule.

### Rejected
- **Drag-to-measure as an "original".** TradingView already has Shift+click measure and users praise it ([TV support](https://www.tradingview.com/support/solutions/43000537228/), [Linnsoft users asking for TV's version](https://www.linnsoft.com/topic/measure-tool)). Not missing, so not original. May ship as a small convenience if time allows.
- **Drawing tools, alerts, multiple panes, many indicators.** Breadth. Each one is a half-baked widget in a day. The task rewards depth.
- **Volume pane.** Twelve Data's crypto WebSocket gives price events, not trade volume per tick; a volume pane would display fake or day-volume deltas. Honest data beats a familiar look.
- **Log scale.** Useful for multi-year views; our live intraday use case spans <5%. Cut for time; the price scale is one pure function, so it is a 10-line addition later.

## 4. Architecture

- **core (no DOM, no timers, no globals)** owns data, rules, scale math and builds a `Scene` (plain arrays of rects, lines, polylines, text with style tokens). Testable in plain `node --test`. This is the portability proof: a Flutter port rewrites only the painter + input (~2 files) and calls the same core (rewritten 1:1 in Dart, or run via a JS engine).
- **render-canvas** paints a Scene and maps pointer/wheel/keyboard to core actions. Two canvases: base (candles, axes, lane) repainted when data/viewport changes; overlay (crosshair, legend highlight) repainted on pointer move only, so hovering never repaints 300 candles.
- **chart** is the public facade: `createChart`, with private fields (`#store`) so raw series are not reachable from `window` or the DOM.
- **feed** is optional and separate: the chart never knows about WebSockets. Reconnect + REST backfill call the same `pushBar` the harness would.

### Time axis: continuous slots, not ordinal
Lightweight Charts and Highcharts use an ordinal (bar-index) axis so non-trading hours vanish. We chose **continuous time slots per timeframe** (`slot = time / tfSeconds`), so a missing interval keeps its slot and shows as an explicit gap. Why: crypto trades 24/7, so every empty slot is a *data* problem, and hiding it is exactly the dishonesty the integrity lane fights. Trade-off: for equities with sessions it would show nights as empty space; the fix is a session calendar mapping, which we note but don't build.

### Rendering
Canvas 2D, not SVG (node-per-candle cost, see Highcharts numbers) and not WebGL (2-4k visible candles max; Canvas 2D handles that comfortably within a frame (see Measurements, section 8), and WebGL adds context-loss handling and a shader layer a Flutter port can't reuse).

## 5. Data update rules

All in `packages/core/store.ts`, each with a test in `packages/core/test/store.test.ts`. Bars are keyed by bucket start (UTC seconds) floored to the base timeframe; arrays stay sorted; lookups are binary search.

| Input | Rule | Why |
|---|---|---|
| Bar, same bucket, same values | No-op (counted as duplicate) | Makes reconnect replays safe: re-sending what we have changes nothing. |
| Bar, same bucket, new values, **newest** bar | Replace (live update) | Providers stream the forming bar repeatedly. Not a correction. |
| Bar, same bucket, new values, **older** bar | Replace, flag `corrected`, emit `correction` with before/after | Silent history rewrites are exactly what users complain about (see research). |
| Bar behind the newest, bucket missing | Insert in place; `late-bar` correction, or `backfill` flag if it came from the feed's backfill | Order of arrival is not order of time. |
| Bar after the newest with skipped buckets | Append, emit `gap` | Never invent candles. The gap is drawn (shaded slot + lane). |
| Bar before the first, under the cap | Prepend (history extension) | Lazy-loading older history uses the same call. |
| Invalid bar (non-finite, high < max(open, close, low), low > min(open, close)) | Reject, emit `error` | A bad bar must not corrupt autoscale or aggregation. |
| Tick, newest bucket | high/low/volume merge; close = price if newer than the last tick in that bucket | Standard. |
| Tick, older bucket (a newer bucket exists) | high/low/volume merge only; open and close are final. Changes → `corrected` + `late-tick` correction | With minute-floored provider timestamps, a late-delivered tick has the newest receive time, so receive order can't say it was the last trade. Only the range is certain. |
| Tick with a `seq` already seen | No-op | Dedupe by the relay's per-symbol sequence number (window: the last 4,096 seqs, ~68 min at 1/s). |
| Tick whose `seq` jumps past the highest + 1 | Apply it; flag the bars from the last received message's bucket to this one `dropped`; emit `gap` with `reason: 'dropped'` and the count | Messages were lost in transit. The feed backfills on this event; a backfilled bar clears the flag (`backfill` if it matched, `corrected` if it didn't). |
| Tick with a lower, unseen `seq` | Apply as a late tick; if it fills the last missing seq of an earlier jump (≤ 256 messages), clear that `dropped` flag (`healed`) | Out of order, not lost. Reordering looks exactly like loss until the stragglers arrive. |
| Tick without `seq`, same receive time + price as a retained tick in that bucket | No-op | Fallback dedupe for feeds without sequence numbers. Weaker: see below. |
| Tick older than the first retained bar | Reject | We can't place it honestly. |
| Tick in a missing bucket behind the newest | Creates that bar, flagged `corrected` (`gap-filled`) | It is real data; the lane shows it arrived late. |
| History over the cap (default 50k base bars) | Grow 10% past the cap, then drop the oldest back to the cap (amortised) | Bounded memory without trimming on every bar. |

**Ordering inside a bucket.** We observed it in our own test on 12 Dec: Twelve Data's BTC/USD `price` events carry timestamps **floored to the minute** (every tick in 07:32 had `timestamp: 1797060720`). So the provider timestamp can place a tick in its bucket but cannot order ticks inside it: without another key, open, close and the tick trail would be arbitrary. That is why `receivedAt` is required, not a nicety: the relay stamps `receivedAt` (ms) on arrival and the store orders by it when present, else by `time`. Trade-off: network jitter could reorder two ticks a few ms apart; at ~1 event/s that is far below the event spacing.

**Why a relay sequence number.** Dedupe by time + price can't tell a duplicate from two real trades at the same price in the same second (or, with minute-floored timestamps, the same minute); it either drops real volume or double counts. The relay numbers each message per symbol, and `seq` is the dedupe key. It also detects loss: a jump means messages were dropped, which time + price can never see. `seq` starts at the relay's boot time in µs (`Date.now() * 1000`) and adds 1 per message, so it is still increasing after a relay restart (the jump is reported as `missing: null` and triggers a backfill, which is right: we did miss messages while it restarted) and stays below 2^53.

**Higher timeframes** (5m/15m/1h) are never stored: they are derived from the base series and rebuilt incrementally from the earliest changed bucket (one bucket for a live tick, plus the one before so its `partial` flag stays right). EMA recomputes only from the first changed index. Tested against full recomputes in `test/derive.test.ts`.

**Feed backfill policy** (`packages/feed`). A `seq` jump schedules a REST backfill from the bucket of the last tick *before* the loss (minus one bucket), after 2 s, and only if messages are still missing then; reordered-but-complete streams cost no request. Every reconnect backfills unconditionally. The first live tick after (re)connect checks the history/live seam: REST time_series lags the stream by about a minute, so the seam is fetched at once. Any backfill whose newest REST bar is older than the minute the loss ended in is retried once after 65 s. All of this is tested with a fake socket in `packages/feed/test`.

**Live-built bars vs REST bars differ.** Twelve Data's WebSocket sends sampled prices (~1/s), while REST bars aggregate every trade at the source, so a bar we built from ticks almost never equals the REST bar for the same minute. When a backfill replaces one, the lane shows it amber (`corrected`) with the before/after in the legend. We considered treating backfill as silently authoritative and rejected it: that is exactly the "candles changed after refresh" complaint.

## 6. Smaller calls

- **Columnar arrays** (`time[]`, `open[]`, …) instead of an array of bar objects: hot loops touch one field across many bars, no per-bar allocation, and they map 1:1 to `Float64List` in Dart.
- **Scene draw ops are batched by style** (`rects` with packed `x,y,w,h` arrays) so the painter sets `fillStyle` a handful of times per frame, not once per candle. A frame allocates a few arrays; frames only happen when something changed.
- **Price-axis width only grows** while a chart lives (reset on `setHistory`). A price gaining a digit would otherwise shift the whole plot: the "layout jump" the task names.
- **Magnet crosshair to close** by default: a free crosshair reads a price nobody traded.
- **Zoom anchor:** around the pointer, except while following live, where it anchors on the newest bar so live zooming doesn't scroll you away from now.
- **Core compiles with `lib: ES2022` only** (`packages/core/tsconfig.json`): any DOM reference is a compile error, not a code-review promise.

- **Touch has no hover**, so: one finger drags to pan (with inertia), two fingers pinch-zoom around their midpoint, a tap toggles the crosshair, and a long press (350 ms) shows the crosshair and lets you scrub it while the finger stays down. Making drag show the crosshair (as with a mouse) would steal the gesture users expect to pan.
- **Public API shape.** `pushTick` and `pushBar` are separate because feeds come in both shapes (trade streams vs kline streams) and they have different rules (a tick merges into a bucket; a bar replaces it). The chart never owns a socket: the harness or our optional `feed` package calls them, so a test can drive the chart with plain function calls. State changes are reported as events (`gap`, `correction`, `error`, `crosshair`, `viewport`) instead of callbacks in options, so several listeners can attach and each `on()` returns its own unsubscribe. `getState()` is a copied snapshot: a harness can assert on it without reaching into internals.
- **ESM + IIFE.** ESM with `.d.ts` for TypeScript and bundlers; one IIFE file (`window.Tape.createChart`) for a plain `<script>` tag, CMS pages and iframes with no build step. Both come from the same source with `tsc` and `esbuild`; no bundler config to maintain.
- **Time zone.** Buckets are UTC seconds floored to the timeframe, everywhere in the core, so data is identical whoever looks at it. Only labels use the chart's `timeZone` (default: the runtime's), via `Intl`; axis ticks align to local hours/midnights and the zone is printed on the axis (`UTC+4`). An hourly bar is UTC-aligned; for UTC+4 (whole hours) that is also local-aligned, for UTC+5:30 it would be offset by 30 min, which we accept rather than make the data depend on the viewer.

- **Change flash, with no clock in core.** When a bar changes after it was drawn (correction, gap, sequence jump, backfill), the overlay tints its column and lane cell, fading over 1.4 s. This makes cause and effect visible during fault injection, and it works for real reconnects too. The core records which bars changed and how old each highlight is; the renderer advances that age with its frame delta (`stepFlashes(dt)`), so core still owns no timer or `Date.now()`. Duplicates and a spike change no history, so they don't flash. Under `prefers-reduced-motion` the highlight holds steady instead of fading.
- **Integrity lane as solid bands.** The first lane drew one dash per bar, which at normal zoom read as a dashed border, not a feature. Runs of the same status now merge into one 6px band, with a 1px break between different statuses, a `DATA` label in the price-axis gutter, and a hover tooltip saying what happened to that bar.
- **Price-axis labels under a pinned label are hidden.** A tick label within 20px of the last-price label (or the ↑/↓ clipped-extreme labels) is skipped rather than drawn under it.

- **Fonts: Manrope for UI, DM Mono for every number.** We first used Geist and Geist Mono. Both work, but Geist (like Inter) has become the default face of AI-generated templates, and the demo should look chosen, not defaulted. Manrope is rounded and reads as premium at 12–13px; DM Mono pairs with it and carries every number: prices, deltas, axes, legend, counters. A monospace face for numbers is functional, not decoration: every digit has the same width, so a live price never shifts its neighbours on each tick. Manrope also has a `tnum` feature, which we turn on page-wide, so the few numbers set in Manrope are tabular too. Both are self-hosted through @fontsource (dev dependencies of the demo only; the library ships no fonts and names the family in its theme). DM Mono stops at weight 500, so the hero price is 500, not 600.
- **`--text-3` raised from #5E6570 to #7D838E.** The old value was 3.2:1 on `--surface`, below WCAG AA, yet it carries axis labels and legend labels people actually read. #7D838E is 4.9:1 on `--surface` and 4.6:1 on `--surface-2`, and still clearly a step below `--text-2` (7.2:1), so the hierarchy holds. The light theme's equivalent went from #8A909A (3.2:1 on white) to #686E78 (5.1:1).

- **A second renderer to prove the portability claim.** "Core is renderer-agnostic" was an assertion until something other than the canvas consumed the Scene. `render-svg` (about 120 lines) turns the same draw list into SVG in plain Node and compiles with no DOM types. Golden tests pin a fixture chart (gap, backfill, correction, clipped outlier, tick trail, crosshair) to byte-identical SVG, so scale or layout regressions show up as diffs. It also gives server-side snapshots for free. It reuses the canvas theme object (plain data, no DOM); the change flash is settled before a still image is taken, because it is animation, not state.

## 7. Things we tried that didn't work

- **Time + price as the tick dedupe key.** Our first store deduped ticks by (receive time, price). Reviewing it against what we observed from Twelve Data (minute-floored timestamps), it can't separate a duplicate from two real trades at the same price, and it can't detect lost messages at all. Replaced by the relay's `seq`; the old key stays only as a fallback for feeds without one, and a test pins down the difference.
- **Receive time as the close order for late ticks.** The first rule moved a closed bar's close when a late tick's receive time was newer than the bar's last tick. Writing the fault-injection "late tick" made the flaw obvious: a delayed message always has the newest receive time, so every late tick rewrote the close. Now an older bucket's open/close are final; late ticks only widen the range.
- **Reordering flagged as loss.** The first `seq` version marked bars `dropped` on any forward jump and never unmarked them, so a simple reorder (hold 4 ticks, deliver newest first) left a permanent red mark and triggered a needless backfill. Added hole tracking in the store (heals when the stragglers arrive) and a 2 s "still missing?" check in the feed.
- **One name for two orderings.** The store's internal intra-bucket ordering key was called `seq`, which collided with the relay sequence number once we added it. Renamed to `at` (it is a receive time in ms) so the two can't be confused in code review.
- **Research sources that didn't hold up.** Two NinjaTrader threads we first cited now return 404, a WeChat link turned out to be a personal favourites page rather than a thread, and some links pointed at mirrors. We dropped or replaced them with official pages; every link here was checked with curl on 13 Dec.
- **Fractional `seq` for synthetic faults.** The first spike and late-tick injections were fake messages numbered `lastSeq + 0.001`. Relay seqs start at `Date.now() × 1000` (about 1.8e15), where a double has no room for 0.001, so the fake seq equalled a real one and the store correctly dropped it as a duplicate. The spike "did nothing" on the live demo. The fault panel now rewrites the next real message instead (`rewriteNext`), which keeps a genuine seq and is closer to what a bad print looks like anyway.
- **Assuming REST has the minute we just lost.** After a forced disconnect the backfill ran at once, but Twelve Data's REST `time_series` doesn't yet have the current minute, so that bar stayed "incomplete" forever. Same story at the history/live seam on page load. One rule now covers both: if the newest bar REST returns is older than the minute the loss ended in, retry once after 65 s. The earlier seam-only 45 s retry was removed.
- **`resize(w, h)` then `resize()`.** Building the harness page showed that a fixed size pinned the root element's CSS, so calling `resize()` with no arguments re-measured the pinned box and stayed 320×200. `resize()` now hands sizing back to the container (or `options.height`).

## 8. Measurements (13 Dec)

| What | How | Result |
| --- | --- | --- |
| Full rebuild + paint per pan step | demo page at 1024×668, DPR 1: key-pan, then time a synchronous `resize()` (layout + scene + both canvases), 150 steps | 120 bars visible: median 0.3 ms, p95 0.8 ms. 625 bars: median 0.5 ms, p95 0.8 ms |
| JS heap, demo page with live chart | `performance.memory` after load | 8.9 MB |
| Memory over time | `npm run soak`: 14 days of 1 tick/s (1.2 M ticks) through the core, a scene after every tick, `maxBars` 5,000 | heap flat at 9.4 MB from day 4 on (cap reached); 127 µs per tick + scene |
| Bundle | esbuild IIFE, minified | 47 KB, 16 KB gzipped, no dependencies |

We could not get honest rAF frame times from the automated browser: its pane was hidden, so the browser throttled animation frames. The numbers above time the same work synchronously instead. Frame pacing on a real device is still worth checking by hand.
