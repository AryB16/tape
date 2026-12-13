import type { Resources } from './resources.ts';

/**
 * One requestAnimationFrame loop per chart. Updates (ticks, pointer moves, resizes) only
 * mark things dirty and call `request()`; many updates between two frames cost one paint.
 * When nothing is dirty and no animation (inertia) runs, no frame is scheduled at all: an
 * idle chart uses zero CPU.
 */
export class Scheduler {
  #res: Resources;
  #onFrame: () => void;
  #cancel: (() => void) | null = null;
  #anims = new Set<(dtMs: number) => boolean>();
  #last = 0;

  constructor(res: Resources, onFrame: () => void) {
    this.#res = res;
    this.#onFrame = onFrame;
  }

  get pending(): boolean {
    return this.#cancel !== null;
  }

  request(): void {
    if (this.#cancel || this.#res.disposed) return;
    this.#cancel = this.#res.frame((t) => this.#tick(t));
  }

  /** Run `fn(dt)` every frame until it returns false. */
  animate(fn: (dtMs: number) => boolean): () => void {
    this.#anims.add(fn);
    this.request();
    return () => this.#anims.delete(fn);
  }

  stopAnimations(): void {
    this.#anims.clear();
  }

  #tick(t: number): void {
    this.#cancel = null;
    const dt = this.#last ? Math.min(64, t - this.#last) : 16.7;
    this.#last = t;
    for (const fn of [...this.#anims]) if (!fn(dt)) this.#anims.delete(fn);
    this.#onFrame();
    if (this.#anims.size) this.request();
    else this.#last = 0;
  }

  dispose(): void {
    this.#anims.clear();
    this.#cancel?.();
    this.#cancel = null;
  }
}
