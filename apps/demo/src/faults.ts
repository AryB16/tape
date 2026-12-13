import type { Tick } from '../../../packages/chart/index.ts';

/**
 * Sits in the feed's `transform` hook, i.e. between the network and the feed's bookkeeping,
 * so every fault here looks to the feed and the chart exactly like the real thing.
 */
export class FaultInjector {
  #dup = 0;
  #reorder = 0;
  #held: Tick[] = [];
  #dropUntil = 0;
  #rewrite: ((t: Tick) => Tick) | null = null;
  dropped = 0;
  onChange: () => void = () => {};

  get dropping(): boolean {
    return Date.now() < this.#dropUntil;
  }

  /** emit each of the next n ticks twice (same seq) */
  duplicate(n: number): void {
    this.#dup += n;
  }

  /** hold the next n ticks, then deliver them newest first */
  reorder(n: number): void {
    this.#reorder = n;
    this.#held = [];
  }

  /** swallow everything for ms (the relay's seq keeps counting, so the gap is visible) */
  drop(ms: number): void {
    this.#dropUntil = Date.now() + ms;
    this.dropped = 0;
  }

  /**
   * Alter the next real message (it keeps its real seq, so to the chart it is a genuine
   * message from the stream): a bad print, or a trade stamped minutes in the past.
   */
  rewriteNext(fn: (t: Tick) => Tick): void {
    this.#rewrite = fn;
  }

  transform = (t: Tick, emit: (t: Tick) => void): void => {
    if (this.#rewrite) {
      t = this.#rewrite(t);
      this.#rewrite = null;
    }
    if (this.dropping) {
      this.dropped++;
      this.onChange();
      return;
    }
    if (this.#reorder > 0) {
      this.#held.push(t);
      if (--this.#reorder === 0) {
        for (const h of this.#held.reverse()) emit(h);
        this.#held = [];
        this.onChange();
      }
      return;
    }
    emit(t);
    if (this.#dup > 0) {
      this.#dup--;
      emit({ ...t });
      if (this.#dup === 0) this.onChange();
    }
  };
}
