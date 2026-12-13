/**
 * Every listener, observer, animation frame and timer the chart creates goes through here,
 * so `destroy()` can release all of them and tests (and the demo's counter) can prove it.
 * Counts are module-level: the sum over all live charts on the page.
 */
export interface ResourceCounts {
  listeners: number;
  observers: number;
  frames: number;
  timers: number;
}

const counts: ResourceCounts = { listeners: 0, observers: 0, frames: 0, timers: 0 };

export function resourceCounts(): ResourceCounts {
  return { ...counts };
}

export class Resources {
  #disposers = new Set<() => void>();
  #disposed = false;

  get disposed(): boolean {
    return this.#disposed;
  }

  #track(kind: keyof ResourceCounts, release: () => void): () => void {
    if (this.#disposed) {
      release();
      return () => {};
    }
    counts[kind]++;
    const d = () => {
      if (!this.#disposers.delete(d)) return;
      counts[kind]--;
      release();
    };
    this.#disposers.add(d);
    return d;
  }

  listen<K extends string>(
    target: EventTarget,
    type: K,
    fn: (e: Event) => void,
    opts?: AddEventListenerOptions,
  ): () => void {
    target.addEventListener(type, fn, opts);
    return this.#track('listeners', () => target.removeEventListener(type, fn, opts));
  }

  /** One animation frame. Returns a cancel function; the count drops when it fires or is cancelled. */
  frame(fn: (t: number) => void): () => void {
    let release: () => void = () => {};
    const id = requestAnimationFrame((t) => {
      release();
      fn(t);
    });
    release = this.#track('frames', () => cancelAnimationFrame(id));
    return release;
  }

  timeout(fn: () => void, ms: number): () => void {
    let release: () => void = () => {};
    const id = setTimeout(() => {
      release();
      fn();
    }, ms);
    release = this.#track('timers', () => clearTimeout(id));
    return release;
  }

  observeResize(el: Element, fn: (w: number, h: number) => void): () => void {
    const ro = new ResizeObserver((entries) => {
      const r = entries[entries.length - 1]?.contentRect;
      if (r) fn(r.width, r.height);
    });
    ro.observe(el);
    return this.#track('observers', () => ro.disconnect());
  }

  disposeAll(): void {
    this.#disposed = true;
    for (const d of [...this.#disposers]) d();
  }
}
