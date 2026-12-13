# Demo video script (2:00)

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

**Terminal:** repo root, `npm test && npm run render:svg` typed but not run.

Before you start: click **Faults** in the top bar to close the Faults list, click the chart once and press **End** so it follows live. Keep the 30 px telemetry bar at the bottom in frame the whole time: it is the scoreboard.

---

## 0:00–0:15 · What it is
*Tab 1, live chart.*
> "This is Tape, a candlestick chart library we wrote from scratch: TypeScript and Canvas, no chart library, no framework. It's live BTC/USD from Twelve Data through our relay. The candle on the right is forming from real ticks, about one a second. The status bar shows live, real round-trip latency, and how many bars, duplicates and corrections the chart has handled."

## 0:15–0:45 · Core mechanics
- Scroll-wheel to zoom over a candle: "Zoom keeps the candle under the cursor fixed."
- Drag left and let go: "Pan has inertia. The view stops following live, and this button…" Click **Back to live →**.
- Hover a candle: "The crosshair snaps to the close. The floating top-left HUD shows OHLC on row 1, and EMA 20 plus the intrabar tick path on row 2: here `high → low` shows the high came first."
- Toggle **EMA 20** or **Integrity lane** in the top bar: "Each layer switch has a one-line hover explainer and toggles live with zero layout shift."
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
- *Terminal:* run it → "74 tests in plain Node, no browser, then the same chart rendered to SVG." *Tab 4:* show `docs/snapshot.svg`.

## 1:35–1:50 · Why these features
> "Three features we didn't find in the tools we studied. The integrity lane, because users can't tell which candles changed after a reconnect. Robust autoscale, because one bad print flattens a chart. The tick trail, because OHLC hides whether the high or the low came first."

## 1:50–2:00 · Cleanup
*Tab 1: click the red **Destroy chart** button at the bottom of the Faults panel; point at the bottom telemetry bar as `listeners`, `obs`, `frames` and `timers` drop to `0` and turn green. Then tab 2, click **destroy()** on one of the four charts.*
> "destroy() frees everything: the runtime counters read zero. Four charts on one page: destroy one, the rest keep ticking. Thanks."

---

**If something goes wrong live:** if the relay hiccups, the status dot turns amber or red and the chart reconnects on its own; say so and keep going. A gap at the right edge right after load is the REST seam; it fills within about a minute.
