// Tape in a TypeScript app: history, a live stream, events, cleanup. Typechecked with the repo.
import { createChart, type Bar } from '../packages/chart/index.ts'; // in your app: from 'tape-chart'

export async function mount(el: HTMLElement, relay: string, symbol = 'BTC/USD'): Promise<() => void> {
  const chart = createChart(el, { timeframe: '5m', timeZone: 'UTC' });

  const res = await fetch(`${relay}/history?symbol=${encodeURIComponent(symbol)}`);
  const { bars } = (await res.json()) as { bars: Bar[] };
  chart.setHistory(bars);

  const ws = new WebSocket(`${relay.replace(/^http/, 'ws')}/stream?symbols=${encodeURIComponent(symbol)}`);
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data as string);
    if (m.type === 'tick') chart.pushTick(m); // { time, price, receivedAt, seq }: dedupe and ordering are the core's job
  };

  const off = chart.on('gap', (g) => console.warn('missing data', g.from, g.to, g.reason));
  chart.on('crosshair', (c) => c && console.log(c.time, c.bar?.close));

  return () => { off(); ws.close(); chart.destroy(); }; // destroy() removes every listener, observer, frame and timer
}
