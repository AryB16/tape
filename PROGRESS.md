# Progress (Tape build v2, own engine)

Repo: https://github.com/AryB16/tape (public)
Demo (Vercel, project tape-web): https://tape-web-topaz.vercel.app
Relay (Railway, project tape, service relay): https://relay-production-5d11cb0a.up.railway.app  (always pass `--service relay`)

## Status: All phases done (frozen 13:28); post-freeze round 2 done 14:20. **Core freeze at 16:30**: after that only bug fixes and visual polish. No deploys after 19:00; final push by 19:05.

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
- Tests: 74 passing (`npm test`)

## Next step (optional, polish only after 16:30)
- DEMO.md could mention render:svg, the test kit and the four-chart harness section
- break-ui on legend/labels with extreme prices

## Notes
- FRONTEND_ORIGIN on Railway = https://tape-web-topaz.vercel.app (localhost:5173 allowed in code)
- Vercel builds from repo root via vercel.json (`npm run build:demo`)
