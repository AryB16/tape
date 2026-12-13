# Demo script (2:00)

**Format, per the organisers' pages:** code freeze at 19:12 Dubai time; live demos to Twelve Data's engineers from 19:45, no slides; judged on the chart against TradingView: speed, clarity, how it feels to use. This script works as the live walk-through. Lead with the chart itself, keep `npm run verify` and DECISIONS.md §9 (questions we expect) ready for questions.

## Open before recording, in this order

**Browser tabs**
1. https://tape-web-topaz.vercel.app at 1440×900 (the Faults list opens by itself at ≥1280 px). Load it 2 minutes early so the history/live seam backfill has settled.
2. https://tape-web-topaz.vercel.app/harness.html, scrolled to section 3 (four charts)
3. DevTools device toolbar set to iPhone 14 (or a real phone with tab 1 open), for the pinch shot.

**Editor tabs**
1. `packages/core/store.ts`, scrolled to `applyTick` / `#mergeTick`
2. `packages/core/scene.ts`, scrolled to `buildBase`
3. `packages/render-canvas/painter.ts`, `packages/render-svg/index.ts`, and `examples/flutter_painter.dart` side by side
4. `docs/snapshot.svg` in an image preview

**Terminal:** repo root, large font, `npm run verify` typed but not run. Run it once beforehand so the build is warm (it takes about 4 s).

Before you start: open tab 1 as `https://tape-web-topaz.vercel.app/#intro` so the welcome card shows (a first-time judge sees it too). Say its first line over the opening shot, then close it with its ×. Then click **Faults** in the top bar to close the Faults list, click the chart once and press **End** so it follows live. Keep the 30 px telemetry bar at the bottom in frame the whole time: it is the scoreboard.

---

## 0:00–0:20 · What it is, and the proof
*Tab 1, live chart, for about 8 seconds.*
> "This is Tape, a candlestick chart library we wrote from scratch: TypeScript and Canvas, no chart library, no framework, live BTC/USD from Twelve Data."

*Terminal: press Enter on `npm run verify`. Let the scorecard scroll, then point at the chaos line.*
> "Every claim we make is checked by one command. This line is the one we're proudest of: 200 random mixes of duplicates, reordering, drops and disconnects, 360,000 ticks, and after healing, every candle on every timeframe matches a clean feed. With healing switched off, it fails."

## 0:20–0:45 · Core mechanics
- Scroll-wheel to zoom over a candle: "Zoom keeps the candle under the cursor fixed."
- Drag left and let go: "Pan has inertia. The view stops following live, and this button…" Click **Back to live →**.
- Hover a candle: "The crosshair snaps to the close. The readout top-left shows OHLC, the EMA and the tick path: here the high came before the low."
- Click **5m**, **1h**, **1m** (the underline follows): "Timeframes are derived from 1-minute bars in the core. Switching is instant, with no refetch, and the right edge stays put."
- *Phone view:* pinch, then a one-finger drag: "Touch works too: pinch zooms at the midpoint, and long-press shows the crosshair."

## 0:45–1:10 · Fault injection, live
*Click **Faults**: the list slides in and the chart steps aside once so the price axis stays visible. Hover briefly to show the one-line explainer on a row, then click each fault; point at the events timeline, then the bottom telemetry counters.*
- **Duplicate ×5** → "Duplicates ignored: `dup` counts up and highlights amber in the telemetry bar while the candle doesn't change. The relay numbers every message, and we dedupe by that number."
- **Reorder ×4** → "A sequence jump marks the bar incomplete. When the stragglers arrive the mark clears: they were reordered, not lost."
- **Spike** → "A 6% bad print. Robust scale keeps the view, clips the wick with a chevron, and labels the true high on the axis."
- **Disconnect** → "Status goes to reconnecting, then live. We backfill from REST, and the integrity lane shows those bars in blue (backfilled) and amber (corrected). The dot on each row matches the lane key in the bottom bar."

## 1:10–1:35 · The code
- *Editor tab 1, store.ts:* "The core has no DOM. Every update rule lives here: duplicates, late ticks, gaps, sequence jumps. A late tick only widens an older bar's range, unless it was just reordered in transit: our test kit, `tape-chart/testing`, caught that case."
- *Tab 2, scene.ts:* "The core turns the visible range into a Scene: plain arrays of rectangles, lines and text."
- *Tab 3, painter.ts next to render-svg and flutter_painter.dart:* "Canvas paints that Scene in the browser. `render-svg` turns the same Scene into SVG in Node. And `flutter_painter.dart` maps the exact same six `DrawOp` cases onto Flutter's `CustomPainter`."
- *Tab 4, `docs/snapshot.svg`:* "That's the same chart, rendered to SVG in Node by `npm run verify` a minute ago. No browser touched it."

## 1:35–1:50 · Why these features
> "Three features we didn't find in the tools we studied. The integrity lane, because users can't tell which candles changed after a reconnect. Robust autoscale, because one bad print flattens a chart. The tick trail, because OHLC hides whether the high or the low came first."

## 1:50–2:00 · Cleanup
*Tab 1: click the red **Destroy chart** button at the bottom of the Faults panel; point at the bottom telemetry bar as `listeners`, `obs`, `frames` and `timers` drop to `0` and turn green. Then tab 2, click **destroy()** on one of the four charts.*
> "destroy() frees everything: the runtime counters read zero. Four charts on one page: destroy one, the rest keep ticking. Thanks."

---

**If something goes wrong live:** if the relay hiccups, the status dot turns amber or red and the chart reconnects on its own; say so and keep going. A gap at the right edge right after load is the REST seam; it fills within about a minute.
