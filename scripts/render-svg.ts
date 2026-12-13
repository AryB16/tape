// npm run render:svg: render the fixture chart to docs/snapshot.svg in plain Node (no browser).
import { mkdirSync, writeFileSync } from 'node:fs';
import { sceneToSvg } from '../packages/render-svg/index.ts';
import { fixtureModel } from '../packages/render-svg/test/fixture.ts';

const svg = sceneToSvg(fixtureModel({ width: 1200, height: 560, pointer: true }).scene());
mkdirSync('docs', { recursive: true });
writeFileSync('docs/snapshot.svg', svg);
console.log(`docs/snapshot.svg · ${(svg.length / 1024).toFixed(1)} KB · rendered by the same core that drives the canvas`);
