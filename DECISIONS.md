# Decisions

Every non-obvious choice, why we made it, what we rejected and what didn't work. Updated as we go, not at the end.

## 1. Research (what users value, where they hit friction)

| Tool | What works (keep the idea) | Friction (sources) | What we take |
|---|---|---|---|
| **TradingView / Lightweight Charts** | Bar-index time scale (no empty nights), right offset, kinetic scroll, magnet crosshair, last-price line, Shift+click measure that users like. | Whitespace items still validated as OHLC and throw ([#1526](https://www.github.com/tradingview/lightweight-charts/issues/1526)); adding bars while scrolled causes time-scale jumps ([#1521](https://github-redirect.dependabot.com/tradingview/lightweight-charts/issues/1521)); behaviour when new data replaces whitespace changed between 4.0 and 4.1 ([release notes](https://tradingview.github.io/lightweight-charts/docs/release-notes)). Historical bars have no intrabar path; the order of high and low is guessed, and real intrabar data ("Bar Magnifier") is a paid backtesting feature ([TV blog](https://www.tradingview.com/blog/en/accurate-backtesting-with-bar-magnifier-31746), [support](https://www.tradingview.com:443/support/solutions/43000669285-what-s-bar-magnifier-backtesting-mode/), [community script "Intrabar Ambiguity"](https://in.tradingview.com/script/QXyp6oKQ-Intrabar-Ambiguity-Which-Hit-First-Stop-or-Target/)). Bad-data wicks are a known problem users diagnose by eye ([TV idea: spotting a database error](https://cn.tradingview.com/chart/UBS/FEWBayOf-How-to-spot-an-error-in-the-database-UBS-example)). Scripts "repaint" because live bars differ from stored history ([TV support](https://tradingview.com/support/solutions/43000478429-script-or-strategy-gives-different-results-after-refreshing-the-page-repainting)). | Interaction model (kinetic pan, zoom at cursor, magnet crosshair, right offset, back-to-live). Explicit upsert rules so scrolling while data arrives never jumps. |
| **Highcharts Stock** | Ordinal axis removes non-trading gaps; `gapSize` draws gaps; pixel-based data grouping ([docs](https://www.highcharts.com/docs/stock/data-grouping), [ordinal](https://api.highcharts.com/highstock/xAxis.ordinal)). | Grouping can push points past `gapSize` and make the graph disappear ([gapSize note](https://api.highcharts.com/highstock/series.ao.gapSize)); ordinal axis breaks with unaligned series; SVG node per point is slow (50k scatter 307 ms in [ApexCharts benchmark](https://apexcharts.com/blog/javascript-chart-library-benchmark/)). | Gaps must be a first-class, explicit object, not a side effect of a threshold. Canvas, not SVG. |
| **amCharts 5** | Dynamic data grouping, on-demand loading ([demo](https://www.amcharts.com/demos/data-grouping-50k-points/)). | Its own docs tell you to disable animations and simplify the scrollbar preview to stay fast ([performance](https://www.mintlify.com/amcharts/amcharts5/advanced/performance)); heavy object model per candle. | Plain arrays, no per-candle objects, no animation of data. |
| **ECharts** | `inside` dataZoom with pinch, large/progressive mode for 200k candles ([4.1 notes](https://mirrors.huaweicloud.com/apache/echarts/4.1.0/RELEASE_NOTE.txt)). | Needs many knobs (`large`, `progressive`, `filterMode`) to stay smooth; users report lag in dataZoom on real phones ([WeChat dev forum](https://developers.weixin.qq.com/community/personal/oCJUsw4zXl8kM9vXz_NXRnI8_2d8/fav)). | Fast by construction: render only the visible slice, no options to "make it fast". |
| **uPlot** | Tiny, fastest updates in independent benchmarks (~2,560 full 50k-point replacements/s vs Chart.js ~232, Highcharts ~13: [ApexCharts benchmark](https://apexcharts.com/blog/javascript-chart-library-benchmark/), [uPlot](https://leeoniya.github.io/uPlot)). Columnar arrays. | Not a trading chart: no kinetic pan, minimal touch, OHLC is an add-on. | Typed/columnar thinking, one canvas pass, no retained scene graph in the DOM. |
| **D3** | Scales are pure functions (`domain → range`), separated from rendering. | Toolkit, not a chart: you write all interaction yourself; SVG by default. | Our scales are pure functions in core, exactly the D3 idea, without D3. |
| **Other terminals** (NinjaTrader, cTrader, Zerodha, Sierra Chart) | – | Candles built live differ after reload and users can't tell which ones changed ([Zerodha](https://support.zerodha.com/category/trading-and-markets/charts-and-orders/charts/articles/value-of-historical-candles-on-refresh), [NinjaTrader](https://forum.ninjatrader.com/forum/ninjatrader-7/platform-technical-support/1092083-why-do-my-candles-change-every-time-i-click-reloading-historical-data), [cTrader](https://community.ctrader.com/forum/ctrader-web/38245/)). One bad tick wrecks autoscale; workaround is manual scale, losing auto-fit ([NinjaTrader](https://forum.ninjatrader.com/forum/ninjatrader-7/platform-technical-support/28972-bad-data-being-entered-into-chart-ruining-scaling?p=326913), [Sierra Chart](https://www.sierrachart.com/SupportBoard.php?ThreadID=103791), [MQL5](https://www.mql5.com/en/forum/480853)). | Two of our originals come straight from these complaints. |

## 2. Core feature set (built first, must be rock solid)

| Feature | Why |
|---|---|
| Candles + time axis + price axis with nice ticks | The minimum that is a trading chart. |
| History + live ticks, aggregated in core | Task requirement; aggregation in core keeps the Flutter port honest. |
| Timeframes 1m / 5m / 15m / 1h, derived from 1m | One source of truth; switching is instant (no refetch) and higher TFs can never disagree with 1m. |
| Pan (drag + kinetic), zoom (wheel at cursor, pinch at midpoint), keyboard (← → + − Home End) | The thing users do most. Zoom must keep the bar under the cursor fixed or it feels broken. |
| Crosshair with magnet to close + OHLC legend | Hover inspection is the task's own words. Magnet because a free crosshair reads a meaningless price. |
| Last-price line + label | Answers "where is it now" without reading the candle. |
| Back-to-live | When scrolled away, live bars must not yank the view; one tap returns. |
| EMA(20), incremental | One indicator to prove the indicator path (recompute from a corrected bar). More indicators are breadth, not depth. |
| Explicit update rules (dup / out-of-order / gap / replay) | Judged live with fault injection. Written below and unit-tested. |

## 3. Original features (not in TradingView, or awkward there)

1. **Data-integrity lane.** A 6 px strip under the candles: each bar slot shows whether its candle is *original* (from history or live ticks in order), *backfilled* (filled after a reconnect), *corrected* (changed by a late tick/bar after first being drawn), or a *gap* (no data; we never invent a candle). Hover shows what happened ("corrected · late tick +0.4 s · close 47,512 → 47,509"). Pain point: users on every platform see candles change after refresh/reconnect and cannot tell which ones (Zerodha, NinjaTrader, cTrader above; TradingView's own repainting doc). Nobody shows provenance per candle. It also makes our fault-injection demo self-explaining.
2. **Robust autoscale with overflow marks.** Autoscale fits the 1st–99th percentile of visible highs/lows (plus padding) instead of absolute min/max, *only when* the extreme is an outlier (more than 3× the robust range away). Clipped wicks are drawn to the edge with a small chevron and the true value in the hover legend. Pain point: one bad tick flattens the chart and the only fix elsewhere is manual scale, which then stops following price (NinjaTrader, Sierra Chart, MQL5 threads above). Toggle off for strict min/max.
3. **Intrabar tick trail.** For the live candle and recent ones (while ticks are retained, capped), draw the actual tick path inside the candle body as a thin polyline, so you see whether the high came before the low. Pain point: OHLC hides order; TradingView guesses it on historical bars and sells real intrabar detail as a premium backtesting mode (sources above). We have the ticks anyway (~1/s), so it costs nothing to keep them. Third priority: cut first if behind schedule.

### Rejected
- **Drag-to-measure as an "original".** TradingView already has Shift+click measure and users praise it ([TV support](https://th.tradingview.com/support/solutions/43000537228/), [Linnsoft users asking for TV's version](https://www.linnsoft.com/topic/measure-tool)). Not missing, so not original. May ship as a small convenience if time allows.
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
Canvas 2D, not SVG (node-per-candle cost, see Highcharts numbers) and not WebGL (2-4k visible candles max; Canvas 2D handles that in well under a frame, and WebGL adds context-loss handling and a shader layer a Flutter port can't reuse).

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
| Tick, older bucket (late) | high/low/volume merge. Close moves only if the tick is newer than that bucket's last tick; open moves only if older than its first tick. If the bar arrived whole (history/backfill), its provider close is kept. Changes → `corrected` + `late-tick` correction | A late tick cannot know it was the last trade of a bar that already closed. |
| Tick, same receive time + price as one already in that bucket | No-op | Dedupe, so volume is not double counted. Window = the retained tick buckets (240 base buckets by default); outside it a duplicate can only re-apply an idempotent high/low. |
| Tick older than the first retained bar | Reject | We can't place it honestly. |
| Tick in a missing bucket behind the newest | Creates that bar, flagged `corrected` (`gap-filled`) | It is real data; the lane shows it arrived late. |
| History over the cap (default 50k base bars) | Grow 10% past the cap, then drop the oldest back to the cap (amortised) | Bounded memory without trimming on every bar. |

**Ordering inside a bucket.** Twelve Data's WebSocket timestamps are whole seconds (and some providers floor to the minute), so two ticks can share a timestamp. The relay stamps `receivedAt` (ms) and the store orders by `receivedAt` when present, else by `time`. Trade-off: network jitter could reorder two ticks a few ms apart; at ~1 event/s that is far below the event spacing.

**Higher timeframes** (5m/15m/1h) are never stored: they are derived from the base series and rebuilt incrementally from the earliest changed bucket (one bucket for a live tick, plus the one before so its `partial` flag stays right). EMA recomputes only from the first changed index. Tested against full recomputes in `test/derive.test.ts`.

## 6. Smaller calls

- **Columnar arrays** (`time[]`, `open[]`, …) instead of an array of bar objects: hot loops touch one field across many bars, no per-bar allocation, and they map 1:1 to `Float64List` in Dart.
- **Scene draw ops are batched by style** (`rects` with packed `x,y,w,h` arrays) so the painter sets `fillStyle` a handful of times per frame, not once per candle. A frame allocates a few arrays; frames only happen when something changed.
- **Price-axis width only grows** while a chart lives (reset on `setHistory`). A price gaining a digit would otherwise shift the whole plot: the "layout jump" the task names.
- **Magnet crosshair to close** by default: a free crosshair reads a price nobody traded.
- **Zoom anchor:** around the pointer, except while following live, where it anchors on the newest bar so live zooming doesn't scroll you away from now.
- **Core compiles with `lib: ES2022` only** (`packages/core/tsconfig.json`): any DOM reference is a compile error, not a code-review promise.

## 7. Things we tried that didn't work
(filled in as they happen)
