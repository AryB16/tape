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

## 3. Colours & typography

A custom palette, not framework defaults. Every text pairing below passes WCAG AA (measured, including the glass panel composited over `--surface`).

| Token | Value | Use |
|---|---|---|
| `--bg` | `#090B0F` | top bar, status bar, outermost frame |
| `--surface` | `#0E1117` | the chart |
| `--surface-2` | `#151A23` | menus, crosshair labels |
| glass | `rgba(18,21,28,0.86)` + `blur(16px)` | the floating Faults list only |
| hairline | `rgba(255,255,255,0.06)` | the two bar edges, timeline rail |
| `--text-hi` | `#F5F7FA` | hero price, active tab, its 2px underline |
| `--text` | `#EDEEF0` | values, primary text |
| `--text-2` | `#9BA1AB` | labels, secondary text |
| `--text-3` | `#7D838E` | axis labels, hints, micro-labels (5.2:1 on `--bg`, 4.6:1 on `--surface-2`) |
| `--accent` | `#5AB8FF` | focus ring and the EMA line, nothing else |
| `--up` | `#2BD9A1` | up candles, positive deltas, up glow |
| `--down` | `#FF5A6E` | down candles, negative deltas, down glow, Destroy hover |
| `--warn` | `#F2B33D` | Stale status, Corrected lane |

DATA lane: Original `rgba(255,255,255,.2)` · Backfilled `#5AB8FF` · Corrected `#F2B33D` · Incomplete `rgba(255,90,110,.6)` · Gap `#FF5A6E`. The same dots appear on fault rows (the colour that fault produces) and in the status-bar key.

Tokens live as CSS variables in `:root` of `apps/demo/src/style.css`; the canvas renderer mirrors them in `packages/render-canvas/theme.ts`.

**Geometry:** 4/8px grid · no radius on the layout · 6px on the delta pill · 8px on rows · 16px on the floating panel · hairlines are exactly 1px.

**Type:** Self-hosted `Manrope` with `font-variant-numeric: tabular-nums` for the page chrome and every number in it (hero price, deltas, tabs, telemetry bar, events, the chart's top-left readout). Text drawn *on the canvas* (axes, price and time labels, crosshair labels) is `DM Mono` with a monospace-only fallback stack, because canvas text cannot switch on tabular figures: Manrope's default digits are proportional ("1111" is 19.5 px, "0000" is 30 px at 12 px), so only a monospaced face keeps the live price label from jittering. Hero price 32px Manrope 600, tracking −0.025em, `--text-hi`. Micro-labels (ORDER / LOSS / VALUES / EVENTS) 10px uppercase, 0.08em tracking, `--text-3`. Telemetry bar 11px `tabular-nums`.

## 4. Materials

- **No bordered boxes around controls, anywhere.** Tabs, toggles and actions are plain text; state is shown by brightness, a 2px underline or a filled dot. Hover brightens text; press scales to 0.97.
- The layout is edge to edge: top bar and status bar on `--bg`, chart on `--surface`, separated by 1px hairlines. No cards.
- **Glass exists exactly once:** the floating Faults list, because it is the one layer that sits above the work. 1px `rgba(255,255,255,.08)` inner edge, 1px top highlight, one soft shadow.
- **One ambient light:** a radial glow at the top edge, tinted by the 24h direction (green up, red down), max 5% opacity, cross-fading over 600 ms. It is data, not decoration: it encodes the market's direction at a glance.
- Focus ring: 2px `--accent`, keyboard focus only.

## 5. Layout

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ BTC/USD ▾  47,677.45 (▲+0.05% 24h)    1m 5m 15m 1h    ● Integrity ● Robust …  Faults Harness │ top bar 56px
│                                         ‾‾                                     │
├──────────────────────────────────────────────────────────┬───────────────────┤
│ O … H … L … C …                                          │ ╭ FAULT INJECTION ╮│
│ EMA 20 …                                                 │ │ ORDER           ││
│                                                          │ │ Duplicate ×5 ○ 1││
│        candles + EMA + tick trail          price axis    │ │ …               ││ floating list, inset 16px
│                                                          │ │ EVENTS timeline ││ (open ≥1280px)
│ DATA lane ▁▁▁▁▁▁▁▁                                       │ │ Destroy chart   ││
├──────────────────────────────────────────────────────────┴─╰─────────────────╯┤
│ ● Live · rtt 340 ms   2,002 bars 0 dup 0 corr 0 gaps   listeners 13 …   ● Original ● Backfilled … │ status bar 24px
└──────────────────────────────────────────────────────────────────────────────┘
```

1. **Top bar (56px):** left = symbol ▾, hero price, 24h delta as a soft-tinted pill; centre = timeframe tabs as plain mono text with one 2px underline that slides to the active tab (180 ms, transform only); right = overlay toggles (dot filled = on, hollow = off, dot colour = what the overlay draws), a hairline divider, then `Faults` and `Harness` as text buttons.
2. **Chart:** full-bleed. While the Faults list is open (desktop), the chart gives up its right edge so the list never covers the price axis or the live candle. The chart is resized once, before the list slides in and after it slides out, never per frame.
3. **Faults list:** rows, not buttons, grouped ORDER / LOSS / VALUES. Each row: name · DATA-lane dot, with a one-line explanation on hover/focus. Then an events timeline (coloured dots, newest slides in), then `Destroy chart` in `--down` at the foot. No keyboard shortcuts for faults (they misfired when focus drifted); Esc closes the list.
4. **Status bar (24px, mono 11px):** connection + real round-trip latency · bars / dup / corr / gaps · runtime listeners / observers / frames / timers (green at zero) · DATA lane key.

**Mobile (<768px):** top bar = symbol + price + delta · timeframes, Faults, overlays and Harness share one sideways-scrolling text row · Faults opens as a bottom sheet · status bar shows connection + latency only.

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
| press | 120 ms, scale 0.97 |
| hover | 140 ms, colour only |
| tab underline | 180 ms, `cubic-bezier(0.32,0.72,0,1)`, translate + scaleX |
| panel slide | 260 ms, same curve; opacity 200 ms |
| glow cross-fade | 600 ms `ease` |
| intro | top bar fades down 8px (420 ms) → chart fades + scales 0.99→1 (520 ms, +60 ms) → panel slides in last (+280 ms); all done < 700 ms |
| ease-out | `cubic-bezier(0.23,1,0.32,1)` |

- Animate `transform` and `opacity` only. Never animate chart data, never delay a price or the data load for an animation: the intro is CSS and runs while history loads.
- A fired fault flashes its row (360 ms background fade).
- `prefers-reduced-motion`: no intro, no slides, no flashes, no halo; instant state changes.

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
