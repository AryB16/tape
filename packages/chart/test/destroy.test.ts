import { test } from 'node:test';
import assert from 'node:assert/strict';

// A deliberately tiny fake DOM. It counts listeners, frames, timers and observers itself,
// independently of the chart's own bookkeeping, so the test checks reality, not our counter.

const live = { listeners: 0, frames: new Set<unknown>(), observers: 0 };
const origAdd = EventTarget.prototype.addEventListener;
const origRemove = EventTarget.prototype.removeEventListener;
const registered = new Set<string>();
let ids = 0;
const keyOf = (t: EventTarget, type: string, fn: unknown) => {
  const tt = t as unknown as { __id?: number };
  tt.__id ??= ++ids;
  const ff = fn as { __id?: number };
  ff.__id ??= ++ids;
  return `${tt.__id}:${type}:${ff.__id}`;
};
EventTarget.prototype.addEventListener = function (type: string, fn: never, opts?: never) {
  const k = keyOf(this, type, fn);
  if (!registered.has(k)) {
    registered.add(k);
    live.listeners++;
  }
  return origAdd.call(this, type, fn, opts);
};
EventTarget.prototype.removeEventListener = function (type: string, fn: never, opts?: never) {
  const k = keyOf(this, type, fn);
  if (registered.delete(k)) live.listeners--;
  return origRemove.call(this, type, fn, opts);
};

const g = globalThis as Record<string, unknown>;
g.devicePixelRatio = 2;
g.requestAnimationFrame = (fn: (t: number) => void) => {
  const h = setTimeout(() => {
    live.frames.delete(h);
    fn(performance.now());
  }, 4);
  live.frames.add(h);
  return h;
};
g.cancelAnimationFrame = (h: ReturnType<typeof setTimeout>) => {
  live.frames.delete(h);
  clearTimeout(h);
};
g.ResizeObserver = class {
  #cb: (e: unknown[]) => void;
  constructor(cb: (e: unknown[]) => void) {
    this.#cb = cb;
  }
  observe() {
    live.observers++;
    this.#cb([{ contentRect: { width: 800, height: 400 } }]);
  }
  disconnect() {
    live.observers--;
  }
};
g.matchMedia = () => new EventTarget();

const ctx = new Proxy({}, { get: (_t, p) => (p === 'measureText' ? () => ({ width: 72 }) : () => {}), set: () => true });
class El extends EventTarget {
  style: Record<string, string> = {};
  children: El[] = [];
  parent: El | null = null;
  tabIndex = 0;
  textContent = '';
  type = '';
  width = 0;
  height = 0;
  ownerDocument = doc;
  tag: string;
  constructor(tag: string) {
    super();
    this.tag = tag;
  }
  setAttribute() {}
  appendChild(c: El) {
    c.parent = this;
    this.children.push(c);
    return c;
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  getBoundingClientRect() {
    return { width: 800, height: 400, left: 0, top: 0 };
  }
  getContext() {
    return ctx;
  }
  focus() {}
  setPointerCapture() {}
}
const doc = { createElement: (tag: string) => new El(tag), fonts: { ready: Promise.resolve() } };

// Event fields like timeStamp are read-only getters, so define them instead of assigning
const withProps = (e: Event, props: Record<string, unknown>) => {
  for (const [k, v] of Object.entries(props)) Object.defineProperty(e, k, { value: v });
  return e;
};
const pointer = (type: string, x: number, extra: Record<string, unknown> = {}) =>
  withProps(new Event(type), { pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: 100, timeStamp: performance.now(), ...extra });

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

test('destroy() releases every listener, observer, frame and timer, and removes the canvases', async () => {
  const { createChart, resourceCounts } = await import('../index.ts');
  const before = { listeners: live.listeners, frames: live.frames.size, observers: live.observers };
  const container = new El('div');
  const chart = createChart(container as unknown as HTMLElement, { timeZone: 'UTC' });
  const T0 = 1_765_584_000;
  chart.setHistory(Array.from({ length: 500 }, (_, i) => ({ time: T0 + i * 60, open: 100, high: 101, low: 99, close: 100.5 })));
  const handler = () => {};
  chart.on('crosshair', handler);
  chart.on('viewport', handler);

  const root = container.children[0];
  assert.ok(root, 'chart mounted');
  // exercise input: hover, drag with a fling (starts inertia), wheel, touch long-press (starts a timer)
  root.dispatchEvent(pointer('pointermove', 300));
  root.dispatchEvent(pointer('pointerdown', 400));
  root.dispatchEvent(pointer('pointermove', 380, { timeStamp: performance.now() + 5 }));
  root.dispatchEvent(pointer('pointermove', 300, { timeStamp: performance.now() + 10 }));
  root.dispatchEvent(pointer('pointerup', 300, { timeStamp: performance.now() + 12 }));
  root.dispatchEvent(withProps(new Event('wheel', { cancelable: true }), { deltaX: 0, deltaY: -50, deltaMode: 0, clientX: 300, clientY: 100 }));
  root.dispatchEvent(pointer('pointerdown', 200, { pointerId: 2, pointerType: 'touch' }));
  for (let i = 0; i < 20; i++) chart.pushTick({ time: T0 + 500 * 60 + i, price: 100 + i / 10, receivedAt: (T0 + 500 * 60 + i) * 1000, seq: i });

  const during = resourceCounts();
  assert.ok(during.listeners > 0 && during.observers === 1, `resources in use: ${JSON.stringify(during)}`);
  assert.ok(live.listeners > before.listeners);
  assert.ok(during.timers >= 1, 'long-press timer pending');
  assert.ok(during.frames >= 1, 'a frame is pending');

  chart.destroy();
  await settle();

  assert.deepEqual(resourceCounts(), { listeners: 0, observers: 0, frames: 0, timers: 0 });
  assert.equal(live.listeners, before.listeners, 'every addEventListener was removed (counted by the fake DOM)');
  assert.equal(live.frames.size, before.frames, 'no animation frame pending');
  assert.equal(live.observers, before.observers, 'ResizeObserver disconnected');
  assert.equal(container.children.length, 0, 'canvases removed');

  // calls after destroy are safe no-ops
  chart.pushTick({ time: T0 + 999 * 60, price: 1 });
  chart.setTimeframe('5m');
  chart.resize(100, 100);
  chart.destroy();
  assert.equal(chart.getState().destroyed, true);
  await settle();
  assert.deepEqual(resourceCounts(), { listeners: 0, observers: 0, frames: 0, timers: 0 });
});

test('an idle chart schedules no frames', async () => {
  const { createChart, resourceCounts } = await import('../index.ts');
  const container = new El('div');
  const chart = createChart(container as unknown as HTMLElement, { timeZone: 'UTC' });
  chart.setHistory([{ time: 1_765_584_000, open: 1, high: 2, low: 0.5, close: 1.5 }]);
  await settle(80);
  assert.equal(resourceCounts().frames, 0, 'nothing dirty → no rAF loop');
  chart.pushTick({ time: 1_765_584_010, price: 1.7 });
  assert.equal(resourceCounts().frames, 1, 'one tick → exactly one frame requested');
  for (let i = 0; i < 50; i++) chart.pushTick({ time: 1_765_584_011 + i / 100, price: 1.7 + i / 1000 });
  assert.equal(resourceCounts().frames, 1, '50 more ticks before the frame → still one frame (coalesced)');
  chart.destroy();
});
