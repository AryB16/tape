# Tape — design

A live trading instrument, not a dashboard. Premium dark terminal with Apple-level restraint: deep obsidian surfaces, surgical alignment, nothing decorative. The live data and the chart are the hero.

Reference feel: the density and seriousness of a professional terminal, with the restraint and finish of Apple's own apps. It should look designed by a person with taste, not generated.

---

## 1. Not AI-looking (hard rules)

**Never:**
- Gradients on backgrounds, text, buttons or borders. The only gradient-like effect allowed is the 1px top-edge highlight in section 4.
- Purple, violet or indigo anything. Neon, glows, coloured drop shadows.
- Glassmorphism / `backdrop-blur` panels.
- Sparkle ✨, magic-wand or "AI" icons and badges. Emoji anywhere.
- Card grids, floating metric tiles, nested boxes, icons inside coloured circles.
- Big centred headings, taglines, hero sections, marketing words ("seamless", "powerful", "insights", "unlock", "supercharge").
- An icon next to every label. Use icons only where they replace a word: copy, close, chevron, command, external link.
- shadcn defaults left untouched. Every component takes these tokens, radii and focus ring.
- Shimmer skeletons. Loading blocks are flat `--surface-2` with a slow opacity fade.
- Uniform density. The header is dense; the chart breathes.
- Placeholder copy, fake names, lorem ipsum, fake numbers.
- Tooltips on everything. Only on icon-only buttons and the latency readout.

**Always:**
- Numbers first, labels second. Labels in `--text-2`, values in `--text`.
- Right-align numeric columns; align decimal places.
- Show units: `ms`, `%`, `24h`, and the time zone where times are shown (e.g. `UTC+4`).
- Up/down never by colour alone: use `+` / `−` signs and ▲ ▼ where space allows.

## 2. Voice

Terse, sentence case, no exclamation marks. Status words: `Live`, `Stale`, `Offline`, `Reconnecting`. Buttons say what they do: `Copy`, `Copy agent link`, `Ask Gemini`, `Back to live`. Toasts are one line: "Connection lost · reconnecting", "Back live · 3 bars backfilled". The product name `Tape` appears once, small, top-left.

## 3. Tokens

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0A0B0D` | app background, outermost |
| `--surface` | `#111318` | chart, header, toolbar |
| `--surface-2` | `#171A21` | popovers, drawer, menus, crosshair labels |
| `--border` | `rgba(255,255,255,0.06)` | every divider and hairline |
| `--text` | `#EDEEF0` | values, primary text |
| `--text-2` | `#9BA1AB` | labels, secondary text |
| `--text-3` | `#5E6570` | axis labels, hints, gridline-level text only (not for essential info) |
| `--accent` | `#5B8CFF` | selection, focus ring, EMA line, links |
| `--up` | `#1FC07F` | up candles, positive deltas |
| `--down` | `#F0525E` | down candles, negative deltas |
| `--warn` | `#F5A524` | Stale status only |

Register for Tailwind v4 in `src/index.css`: raw values as CSS variables in `:root`, then map them in `@theme inline` as `--color-bg: var(--bg)`, `--color-surface: var(--surface)`, `--color-surface-2: var(--surface-2)`, `--color-border: var(--border)`, `--color-text: var(--text)`, `--color-text-2: var(--text-2)`, `--color-text-3: var(--text-3)`, `--color-accent: var(--accent)`, `--color-up: var(--up)`, `--color-down: var(--down)`, `--color-warn: var(--warn)`. Fonts: `--font-sans: "Geist Variable"`, `--font-mono: "Geist Mono Variable"`.

**Geometry:** 4/8px spacing grid only · radius 10px on controls, 14px on the drawer and popovers, 0 on the main layout (edge to edge) · hairlines are exactly 1px `--border`.

**Type:** Geist for UI; Geist Mono with `font-variant-numeric: tabular-nums` on every price, delta, timestamp, OHLC value and latency readout. Scale: 12 / 13 / 15 / 20 / 32px (32 = hero price only). Weights: 400 and 500 only; 600 for the hero price.

## 4. Materials

- The viewport is one instrument panel: header, toolbar and chart sit edge to edge on `--surface`, separated by 1px `--border` hairlines. No floating cards, no gaps showing `--bg` between them.
- Depth comes from the three surface levels, never from shadows on the main layout.
- Elevated things (drawer, popovers, menus, toasts) are `--surface-2` with a 1px top-edge highlight: `box-shadow: inset 0 1px 0 rgba(255,255,255,0.06)`, plus one soft shadow `0 8px 24px rgba(0,0,0,0.4)`. Nothing else casts a shadow.
- Focus ring: 2px `--accent`, 2px offset, visible on keyboard focus only.

## 5. Layout

```
┌──────────────────────────────────────────────────────────────────────┐
│ Tape  BTC/USD ▾   47,557.27   +0.42%   EMA 47,507.98       ● Live     │ header 56px
│ BTC/USD is up 0.42% over 24h, above its 20 EMA; RSI 58; normal vol.   │ summary line 28px, --text-2
├──────────────────────────────────────────────────────────────────────┤
│ [1m|5m|15m]  EMA  RSI            ⌘K   38 ms · 60 fps    Agent API →  │ toolbar 44px
├──────────────────────────────────────────────────────────────────────┤
│ O 47,550.10 H 47,561.00 L 47,548.20 C 47,557.27                      │ legend overlay, top-left
│                                                                      │
│                 candlesticks + EMA(20) + event markers                │ pane 1
│                                                    [Back to live →]  │
├──────────────────────────────────────────────────────────────────────┤
│                 RSI(14), 30/70 guides                                 │ pane 2, ~22% height
└──────────────────────────────────────────────────────────────────────┘
```

1. **Header:** `Tape` wordmark (13px, `--text-3`) · symbol switcher `BTC/USD ▾` · hero price 32px mono · delta badge (`+0.42%` in `--up`/`--down`, no background fill, or a 10% tint at most) · `EMA` readout · status dot + word, right-aligned.
2. **Summary line:** the `/summary` narrative in 13px `--text-2`. Updates in place with a crossfade (base duration).
3. **Toolbar:** segmented timeframe control · `EMA` and `RSI` toggles · `⌘K` trigger (stretch) · latency + FPS readout in mono 12px · `Agent API` button opening the drawer.
4. **Chart:** full-bleed. OHLC legend top-left as direct DOM (never React state). "Back to live →" pill bottom-right, only when scrolled away from the latest bar.
5. **Agent API drawer** (right, 420px, `--surface-2`): endpoint list with method + path in mono, a live JSON preview of the selected endpoint (syntax colours from tokens only: keys `--text-2`, strings `--text`, numbers `--accent`), `Copy` per endpoint, `Copy agent link` for the current view, `Ask Gemini` button with the 3-sentence answer shown below it (with a loading state, and a timestamp of when it was generated).

**Mobile (<768px):** header shows price, delta, status only · summary line wraps to 2 lines max · toolbar scrolls horizontally · RSI pane hidden by default · drawer becomes a bottom sheet · touch pan and pinch zoom on the chart.

## 6. Chart styling

- Background `--surface`; grid lines `rgba(255,255,255,0.04)`; no outer border; axis text 12px `--text-3`, mono.
- Candles `--up`/`--down`, wicks the same colour, no borders.
- Last-price line: dashed, 1px, coloured by direction, label on the price scale.
- EMA(20): 1.5px `--accent`, no price label. RSI(14): 1.5px `--text-2`, 30/70 guides as dotted `--border`-level lines.
- Crosshair: magnet mode, 1px `--text-3` lines, labels on `--surface-2` with `--text`.
- **Event markers** (`createSeriesMarkers`): small arrows/circles, never more than one per bar. Directional events in `--up`/`--down`; informational ones (`volatility_spike`) in `--text-2`. Text on markers 12px, 1–3 words max (`24h high`, `RSI 70`, `Vol ×3`). Hovering a bar with an event shows the event's `message` in the legend.
- `timeVisible: true`, local time, `rightOffset: 8`, `kineticScroll: { mouse: true, touch: true }`.

## 7. Motion

| Token | Value |
|---|---|
| fast | 120 ms (press, hover) |
| base | 180 ms (tabs, menus, tooltips, crossfades) |
| slow | 260 ms (drawer, page load) |
| easing | `[0.22, 1, 0.36, 1]` |
| spring | `{ type: "spring", stiffness: 500, damping: 40 }` |

- Animate `transform` and `opacity` only. Motion values, never React state, for anything that updates per tick.
- Never animate chart data, never delay a price for an animation.
- `prefers-reduced-motion`: no pulses, no tints, no stagger; instant state changes.

## 8. Feedback map (the "haptics")

| Input / event | Response |
|---|---|
| Any button or chip | `whileTap={{ scale: 0.97 }}`, fast |
| Timeframe switch | active pill moves with `layoutId` spring; chart swaps instantly from cache |
| Price tick | hero price text tints `--up`/`--down` for ≤250 ms, then back to `--text` |
| Status | `Live`: green dot, slow 2 s opacity pulse · `Stale` (>5 s): `--warn`, no pulse · `Offline`: `--down`, no pulse · `Reconnecting`: dot fades in/out |
| Disconnect / reconnect | one Sonner toast at a time, styled to tokens: "Connection lost · reconnecting" → "Back live · N bars backfilled" |
| Scrolled away from live | "Back to live →" pill slides up 8px + fades in (base); click scrolls to real time |
| New event detected | marker appears on the chart; summary line crossfades; no toast |
| Copy | icon swaps to a check for 1.2 s |
| Drawer | slides in from the right (slow, spring), scrim `rgba(0,0,0,0.4)` without blur |
| Page load | layout frame instantly → chart data fades in under 1 s → toolbar controls stagger 40 ms |

## 9. States

Every data area has four states, all in the same box size (no layout shift): loading (flat `--surface-2` block, slow opacity fade) · live · stale (values stay, dimmed to 70%, status shows `Stale`) · error (one line in `--text-2` with a `Retry` button). Never show an empty white or black box.

## 10. Verification

- Check at 1440×900 and 390×844: alignment to the 8px grid, nothing clipped, no layout shift when the price changes width.
- Text contrast: `--text` and `--text-2` on every surface pass WCAG AA; `--text-3` only for non-essential text.
- Run through section 1 as a checklist before calling any screen done.
- If a Playwright MCP server is connected, use it for screenshots at both sizes; otherwise skip (don't install anything new on the day).
