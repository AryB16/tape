import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createFeed } from '../index.ts';
import type { Bar, BarSource, Tick } from '../../core/types.ts';

class FakeWS {
  static last: FakeWS | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeWS.last = this;
  }
  send(msg: object) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  close() {
    this.onclose?.();
  }
}

const T = 1_765_584_000;
const tick = (seq: number, sec: number) => ({ type: 'tick', symbol: 'BTC/USD', price: 100 + seq / 100, time: T + Math.floor(sec / 60) * 60, receivedAt: (T + sec) * 1000, seq });

function setup() {
  const fetches: string[] = [];
  const ticks: Tick[] = [];
  const bars: { b: Bar; src?: BarSource }[] = [];
  let lastBar: number | null = T;
  const fetchImpl = (async (url: string) => {
    fetches.push(url);
    return { ok: true, status: 200, json: async () => ({ bars: [{ time: T + 60, open: 1, high: 2, low: 0.5, close: 1.5 }] }) };
  }) as unknown as typeof fetch;
  const feed = createFeed(
    {
      url: 'https://relay.test',
      symbol: 'BTC/USD',
      WebSocketImpl: FakeWS as unknown as typeof WebSocket,
      fetchImpl,
      lastBarTime: () => lastBar,
      transform: (t, emit) => emit(t),
    },
    { pushTick: (t) => ticks.push(t), pushBar: (b, src) => bars.push({ b, src }) },
  );
  return { feed, fetches, ticks, bars, setLast: (v: number | null) => (lastBar = v) };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

test('feed: a sequence jump triggers one backfill from the bucket before the loss', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { feed, fetches, bars } = setup();
  feed.start();
  const ws = FakeWS.last!;
  ws.send({ type: 'hello' });
  ws.send(tick(1, 5));
  ws.send(tick(2, 10));
  ws.send(tick(9, 70)); // 3..8 lost
  ws.send(tick(10, 75));
  mock.timers.tick(2100);
  await flush();
  assert.equal(fetches.length, 1);
  assert.match(fetches[0], new RegExp(`from=${T - 60}`));
  assert.equal(bars[0].src, 'backfill');
  feed.stop();
  mock.timers.reset();
});

test('feed: reordered messages (hole filled within 2 s) cost no REST call', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { feed, fetches, ticks } = setup();
  feed.start();
  const ws = FakeWS.last!;
  ws.send({ type: 'hello' });
  ws.send(tick(1, 5));
  ws.send(tick(4, 8));
  ws.send(tick(3, 7));
  ws.send(tick(2, 6));
  mock.timers.tick(2100);
  await flush();
  assert.equal(fetches.length, 0);
  assert.equal(ticks.length, 4, 'every tick still reaches the chart (the store orders them)');
  feed.stop();
  mock.timers.reset();
});

test('feed: reconnect backfills; stop() leaves no timers behind', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { feed, fetches } = setup();
  feed.start();
  FakeWS.last!.send({ type: 'hello' });
  FakeWS.last!.send(tick(1, 5));
  feed.dropConnection();
  assert.equal(feed.status, 'reconnecting');
  mock.timers.tick(20_000);
  FakeWS.last!.send({ type: 'hello' });
  assert.equal(feed.status, 'live');
  mock.timers.tick(2100);
  await flush();
  assert.equal(fetches.length, 1);
  feed.stop();
  assert.equal(feed.status, 'offline');
  mock.timers.reset();
});

test('feed: the history/live seam is backfilled, and retried once when REST lags', async () => {
  // wall clock is in the minute T+120; REST (fake) only has T+60
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: (T + 130) * 1000 });
  const { feed, fetches } = setup();
  feed.start();
  FakeWS.last!.send({ type: 'hello' });
  FakeWS.last!.send(tick(1, 125)); // history ends at T, first tick in T+120
  mock.timers.tick(2100);
  await flush();
  assert.equal(fetches.length, 1, 'immediate seam fetch');
  mock.timers.tick(65_000);
  mock.timers.tick(2100);
  await flush();
  assert.equal(fetches.length, 2, 'one retry, since REST lacked the minute the loss ended in');
  mock.timers.tick(200_000);
  await flush();
  assert.ok(fetches.length <= 3, 'retries are bounded');
  feed.stop();
  mock.timers.reset();
});
