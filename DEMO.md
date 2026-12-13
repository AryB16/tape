# Demo video script (2:00)

## Open before recording, in this order

**Browser tabs**
1. https://tape-web-topaz.vercel.app at 1440×900. Load it 2 minutes early so the history/live seam backfill has settled.
2. https://tape-web-topaz.vercel.app/harness.html, scrolled to section 3 (four charts)
3. DevTools device toolbar set to iPhone 14 (or a real phone with tab 1 open), for the pinch shot.

**Editor tabs**
1. `packages/core/store.ts`, scrolled to `applyTick` / `#mergeTick`
2. `packages/core/scene.ts`, scrolled to `buildBase`
3. `packages/render-canvas/painter.ts` and `packages/render-svg/index.ts` side by side
4. `docs/snapshot.svg` in an image preview

**Terminal:** repo root, `npm test && npm run render:svg` typed but not run.

Before you start, close the fault panel and press End so the chart is following live.

---

## 0:00–0:15 · What it is
*Tab 1, live chart.*
> "This is Tape, a candlestick chart library we wrote from scratch: TypeScript and Canvas, no chart library, no framework. It's live BTC/USD from Twelve Data through our relay. The candle on the right is forming from real ticks, about one a second."

## 0:15–0:45 · Core mechanics
- Scroll-wheel to zoom over a candle: "Zoom keeps the candle under the cursor fixed."
- Drag left and let go: "Pan has inertia. The view stops following live, and this button…" Click **Back to live →**.
- Hover a candle: "The crosshair snaps to the close. The legend shows OHLC and the tick path: here the high came before the low."
- Click **5m**, then **1h**, then **1m**: "Timeframes are derived from 1-minute bars in the core. Switching is instant, with no refetch, and the right edge stays put."
- *Phone view:* pinch, then a one-finger drag: "Touch works too: pinch zooms at the midpoint, and long-press shows the crosshair."

## 0:45–1:10 · Fault injection
*Open **Fault injection**. Point at the event log as each line appears.*
- **Duplicate ×5** → "Duplicates ignored. The relay numbers every message, and we dedupe by that number."
- **Reorder ×4** → "A sequence jump marks the bar incomplete. When the stragglers arrive the mark clears: they were reordered, not lost."
- **Spike** → "A 6% bad print. Robust scale keeps the view, clips the wick with a chevron, and labels the true high on the axis."
- **Disconnect** → "On reconnect we backfill from REST. The integrity lane under the axis shows those bars in blue (backfilled) and amber (corrected), so you can always see which candles were patched."

## 1:10–1:35 · The code
- *Editor tab 1, store.ts:* "The core has no DOM. Every update rule lives here: duplicates, late ticks, gaps, sequence jumps. A late tick only widens an older bar's range, unless it was just reordered in transit: our test kit, `tape-chart/testing`, caught that case."
- *Tab 2, scene.ts:* "The core turns the visible range into a Scene: plain arrays of rectangles, lines and text."
- *Tab 3, painter.ts next to render-svg:* "Canvas paints that Scene in the browser. This second renderer turns the same Scene into SVG in Node. A Flutter painter would be the third."
- *Terminal:* run it → "74 tests in plain Node, no browser, then the same chart rendered to SVG." *Tab 4:* show `docs/snapshot.svg`.

## 1:35–1:50 · Why these features
> "Three features we didn't find in the tools we studied. The integrity lane, because users can't tell which candles changed after a reconnect. Robust autoscale, because one bad print flattens a chart. The tick trail, because OHLC hides whether the high or the low came first."

## 1:50–2:00 · Cleanup
*Fault panel → **Destroy chart**, point at Runtime; then tab 2, click **destroy()** on one of the four charts.*
> "destroy() frees everything: Runtime reads zero. Four charts on one page: destroy one, the rest keep ticking. Thanks."

---

**If something goes wrong live:** if the relay hiccups, the status dot turns amber or red and the chart reconnects on its own; say so and keep going. A gap at the right edge right after load is the REST seam; it fills within about a minute.
