# Progress (Tape build v2, own engine)

Repo: https://github.com/AryB16/tape (public)
Demo (Vercel, project tape-web): https://tape-web-topaz.vercel.app
Relay (Railway, project tape, service relay): https://relay-production-5d11cb0a.up.railway.app  (always pass `--service relay`)

## Done
- Phase 0 preflight (12:38)
- Phase 1 research + DECISIONS.md (originals: integrity lane, robust autoscale, intrabar tick trail)
- Phase 2 core engine + Node tests
- Phase 3 render-canvas (painter, surface, scheduler, input), createChart, IIFE build, destroy test
- Relay seq: dedupe, drop detection, hole healing; DECISIONS fixes (user feedback 12:55)
- Phase 4 relay deployed, feed adapter (stale/reconnect/backfill/seam), live demo on Vercel
- Phase 5 (most): fault-injection panel, resource counter, destroy/recreate in demo
- Tests: 59 passing (`npm test`: core, chart destroy, feed)

## Next step
Phase 5 finish: verify every fault live on production; then Phase 6: harness pages (IIFE script tag + iframe + TS example), mobile check 390×844, polish, perf measurement.

## Notes
- FRONTEND_ORIGIN on Railway = https://tape-web-topaz.vercel.app (localhost:5173 allowed in code)
- Vercel builds from repo root via vercel.json (`npm run build:demo`)
