# Progress (Tape build v2, own engine)

Repo: https://github.com/AryB16/tape (public)
Demo (Vercel, project tape-web): https://tape-web-topaz.vercel.app
Relay (Railway, project tape, service relay): https://relay-production-5d11cb0a.up.railway.app  (always pass `--service relay`)

## Status: FROZEN (18:20). All phases, round 2, the layout redesign, the post-freeze fixes and the evidence pass are done and pushed. The live site is unchanged since 18:06 (the evidence pass is docs and tests only). Nothing further before the video (recording 19:12–20:12, script in DEMO.md). No deploys after 19:00.

## Done
- Phase 0 preflight (12:38)
- Phase 1 research + DECISIONS.md (originals: integrity lane, robust autoscale, intrabar tick trail)
- Phase 2 core engine + Node tests
- Phase 3 render-canvas (painter, surface, scheduler, input), createChart, IIFE build, destroy test
- Relay seq: dedupe, drop detection, hole healing; DECISIONS fixes (user feedback 12:55)
- Phase 4 relay deployed, feed adapter (stale/reconnect/backfill/seam), live demo on Vercel
- Phase 5 fault panel, verified live on production 13:16: dup, reorder (heals), late tick, late bar, spike (clipped, ↑ label), drop 75 s (68 missing → marked → backfilled), resource counter; disconnect verified 13:29 (65 s retry replaced the incomplete 13:29 bar and filled the seam gap)
- Phase 6 harness.html (IIFE <script> + <iframe> via postMessage + typed examples/quickstart.ts); mobile 390×844 (pinch/pan verified, legend wraps, header fits, bottom sheet); measurements in DECISIONS § 8
- Phase 7 README.md, DEMO.md (2-minute script), DECISIONS complete
- Design pass (toggles, Runtime panel, solid lane + DATA label + tooltip, change flash, axis collisions)
- Round 2 (13:59–14:20):
  - Manrope + DM Mono via @fontsource (Geist removed); --text-3 #7D838E (AA), light theme #686E78
  - DESIGN.md path fix + section 3 renamed 'Colours & typography'
  - render-svg: same Scene → SVG in Node, golden tests, `npm run render:svg` → docs/snapshot.svg
  - tape-chart/testing: createFaultyFeed + syntheticTicks (also Tape.testing); found and fixed a store bug (transit-reordered tick into older bucket now moves close)
  - harness section 3: four live instances, per-chart share, destroy one → others keep running
  - a11y: core describe() → live aria-label, role=application, focus ring, reduced motion (no inertia)
- Layout + atmosphere redesign (14:52): one 56 px top bar (plain-text tabs, sliding underline), IDE-style status bar (connection + real /health RTT, data counts, runtime counters, DATA-lane key), floating glass Faults list, top-edge glow by 24h direction, intro < 700 ms, custom palette (bg #090B0F, up #2BD9A1, down #FF5A6E, warn #F2B33D, accent #5AB8FF) mirrored in the canvas theme; chart gives up its right edge while the list is open so the price axis is never covered
- Antigravity pass (15:51–16:59): layer-switch chips, two-row bar below 1140 px, fault hover explainers, red Destroy, hotkeys 1–8 removed, Manrope tabular numerals in the chrome, Flutter painter example (examples/flutter_painter.dart, untested sketch)
- Review fixes (18:01): Scene now carries the legend as `legend.lines` (structured spans) + `legend.ops` (draw ops); the browser readout renders `lines` generically (no text parsing), themed, AA (5.4:1); canvas text back to DM Mono (canvas has no tabular figures); dead CSS removed; docs corrected; SVG goldens byte-identical
- Extreme-price stress test (18:05): 11 cases from 0.00001234 to 1.2e9, flat, 1–2 bars, phone, tiny embed, 1 → 1e6 jump; geometry clean; fixed legend precision (`priceDecimals`: 2 dp ≥ 10, 4 dp 1–10, 4 significant digits below 1) + unit test
- Evidence pass (18:10–18:20, docs and tests only, no deploy):
  - chaos convergence test: 200 random fault mixes, 360k ticks, all four timeframes equal a clean feed after healing; fails with healing off
  - `npm run verify`: a scorecard of every claim, grouped by the judging criteria (all 76 tests, no-DOM compile, browser-global scan, bundle size, API-key scan)
  - README "For judges": one command, a DevTools paste tested against production, five live fault actions, a criteria → evidence table
  - DECISIONS §9 Questions we expect, §10 Known limits (incl. a DST tick-alignment limit found while writing)
  - DEMO.md opens on `npm run verify`
- Front-end pass (18:20–18:33, core and backend frozen): Manrope back on the canvas with equal-width digits enforced in the painter (DECISIONS corrects the earlier DM Mono reasoning); Tape favicon; Faults panel with group captions, cards and visible expected results; grid lines 4% → 7%; first-visit welcome card over the chart (X, Esc or first touch closes it; `#intro` shows it again). Deployed 18:33.
- Final review (18:46–18:53): organisers' pages read (code freeze 19:12 Dubai, live demo 19:45, no slides, judged against TradingView on speed, clarity and feel; no repo or README rules); README gets a logo, demo screenshot, badges and a judge-first header; DEMO.md reframed as the live walk-through.
- Tests: 76 passing (`npm test`); `npm run verify` all green

## Next step
- None. Frozen. Record the video from DEMO.md.

## Notes
- FRONTEND_ORIGIN on Railway = https://tape-web-topaz.vercel.app (localhost:5173 allowed in code)
- Vercel builds from repo root via vercel.json (`npm run build:demo`)
