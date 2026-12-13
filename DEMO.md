# Demo video script (2:00)

## Open before recording, in this order

**Browser tabs**
1. https://tape-web-topaz.vercel.app at 1440×900. Load it 2 minutes early so the history/live seam backfill has settled.
2. https://tape-web-topaz.vercel.app/harness.html
3. DevTools device toolbar set to iPhone 14 (or a real phone with tab 1 open), for the pinch shot.

**Editor tabs**
1. `packages/core/store.ts`, scrolled to `applyTick` / `#mergeTick`
2. `packages/core/scene.ts`, scrolled to `buildBase`
3. `packages/render-canvas/painter.ts`
4. `packages/core/tsconfig.json` (the `"lib": ["ES2022"]` line)

**Terminal:** repo root, `npm test` typed but not run.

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
- **Duplicate next 5 ticks** → "Duplicates ignored. The relay numbers every message, and we dedupe by that number."
- **Reorder next 4 ticks** → "A sequence jump marks the bar incomplete. When the stragglers arrive the mark clears: they were reordered, not lost."
- **Bad print (spike)** → "A 6% bad print. Robust scale keeps the view, clips the wick with a chevron, and labels the true high on the axis."
- **Force disconnect** → "On reconnect we backfill from REST. The integrity lane under the axis shows those bars in blue (backfilled) and amber (corrected), so you can always see which candles were patched."
- Optionally, **Provider corrects an old bar** → hover it: "The legend shows the before and after."

## 1:10–1:35 · The code
- *Editor tab 1, store.ts:* "The core has no DOM. Every update rule lives here: duplicates, late ticks, gaps, sequence jumps. An older bar's open and close are final; a late tick only widens its range."
- *Tab 2, scene.ts:* "The core turns the visible range into a Scene: plain arrays of rectangles, lines and text."
- *Tab 3, painter.ts:* "The canvas layer just paints that. A Flutter port rewrites this file and the input handler, and reuses the core."
- *Tab 4, tsconfig:* "The core compiles without DOM types, so the compiler enforces that."
- *Terminal:* run `npm test` → "60 tests in plain Node, no browser."

## 1:35–1:50 · Why these features
> "Three features we didn't find in the tools we studied. The integrity lane, because users can't tell which candles changed after a reconnect. Robust autoscale, because one bad print flattens a chart. The tick trail, because OHLC hides whether the high or the low came first."

## 1:50–2:00 · Cleanup
*Fault panel → **Destroy chart**. Point at the toolbar counter.*
> "destroy() removes every listener, observer, animation frame and timer. The counter is at zero. There's a harness page with the same chart from a plain script tag and inside an iframe. Thanks."

---

**If something goes wrong live:** if the relay hiccups, the status dot turns amber or red and the chart reconnects on its own; say so and keep going. A gap at the right edge right after load is the REST seam; it fills within about a minute.
