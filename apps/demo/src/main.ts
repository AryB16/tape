import { createChart } from '../../../packages/chart/index.ts';
import { simHistory, simTicker } from './sim.ts';

const chart = createChart(document.getElementById('chart')!, { timeZone: 'Asia/Dubai' });
const history = simHistory(3000, Date.now() / 1000);
chart.setHistory(history);
const next = simTicker(history[history.length - 1].close);
setInterval(() => chart.pushTick(next()), 1000);
(window as unknown as { chart: unknown }).chart = chart;
