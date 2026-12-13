import { inertiaStep } from '../core/timescale.ts';
import type { Resources } from './resources.ts';
import type { Scheduler } from './scheduler.ts';

/** What input drives. The chart implements it by forwarding to core actions. */
export interface InputTarget {
  pan(dx: number): void;
  zoom(factor: number, anchorX: number): void;
  pointer(pos: { x: number; y: number } | null): void;
  scrollToLive(): void;
  plotWidth(): number;
  /** prefers-reduced-motion: a released drag stops where it is (no inertia) */
  reducedMotion?: boolean;
}

const LONG_PRESS_MS = 350;
const TAP_SLOP = 6;

/**
 * Pointer Events (mouse, touch, pen), wheel, keyboard → core actions.
 * - Mouse: hover = crosshair, drag = pan with inertia, wheel = zoom at cursor, horizontal
 *   wheel / shift+wheel = pan, trackpad pinch (ctrl+wheel) = zoom, double-click = back to live.
 * - Touch: one finger pans (with inertia), two fingers pinch-zoom around their midpoint and
 *   pan with it, tap toggles the crosshair, long-press then drag scrubs the crosshair.
 * - Keyboard: ← → pan, + − zoom, End back to live, Esc hides the crosshair.
 */
export function attachInput(el: HTMLElement, res: Resources, target: InputTarget, sched: Scheduler): void {
  const pts = new Map<number, { x: number; y: number }>();
  let dragging = false;
  let lastX = 0;
  let samples: { t: number; x: number }[] = [];
  let stopInertia: (() => void) | null = null;
  let pinchDist = 0;
  let pinchMid = 0;
  let downAt = 0;
  let downPos = { x: 0, y: 0 };
  let moved = false;
  let scrub = false;
  let crosshairPinned = false;
  let cancelLongPress: (() => void) | null = null;

  const pos = (e: PointerEvent | WheelEvent | MouseEvent) => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const halt = () => {
    stopInertia?.();
    stopInertia = null;
  };
  const clearLongPress = () => {
    cancelLongPress?.();
    cancelLongPress = null;
  };

  res.listen(el, 'pointerdown', (ev) => {
    const e = ev as PointerEvent;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    halt();
    el.focus({ preventScroll: true });
    const p = pos(e);
    pts.set(e.pointerId, p);
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    if (pts.size === 1) {
      dragging = true;
      lastX = p.x;
      samples = [{ t: e.timeStamp, x: p.x }];
      downAt = e.timeStamp;
      downPos = p;
      moved = false;
      scrub = false;
      if (e.pointerType !== 'mouse') {
        clearLongPress();
        cancelLongPress = res.timeout(() => {
          cancelLongPress = null;
          if (!moved && pts.size === 1) {
            scrub = true;
            dragging = false;
            crosshairPinned = true;
            target.pointer(downPos);
          }
        }, LONG_PRESS_MS);
      }
    } else if (pts.size === 2) {
      clearLongPress();
      dragging = false;
      scrub = false;
      const [a, b] = [...pts.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      pinchMid = (a.x + b.x) / 2;
    }
  });

  res.listen(el, 'pointermove', (ev) => {
    const e = ev as PointerEvent;
    const p = pos(e);
    if (!pts.has(e.pointerId)) {
      if (e.pointerType === 'mouse') target.pointer(p);
      return;
    }
    pts.set(e.pointerId, p);
    if (Math.abs(p.x - downPos.x) > TAP_SLOP || Math.abs(p.y - downPos.y) > TAP_SLOP) {
      if (!moved) clearLongPress();
      moved = true;
    }
    if (pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = (a.x + b.x) / 2;
      if (pinchDist > 0 && d > 0) target.zoom(d / pinchDist, mid);
      target.pan(mid - pinchMid);
      pinchDist = d;
      pinchMid = mid;
      return;
    }
    if (scrub) {
      target.pointer(p);
      return;
    }
    if (e.pointerType === 'mouse') target.pointer(p);
    if (dragging && moved) {
      if (e.pointerType !== 'mouse' && crosshairPinned) {
        crosshairPinned = false;
        target.pointer(null);
      }
      target.pan(p.x - lastX);
      lastX = p.x;
      samples.push({ t: e.timeStamp, x: p.x });
      if (samples.length > 6) samples.shift();
    }
  });

  const end = (ev: Event, cancelled: boolean) => {
    const e = ev as PointerEvent;
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    clearLongPress();
    if (pts.size === 1) {
      // pinch → one finger left: continue as a pan from where it is
      const [rest] = [...pts.values()];
      dragging = true;
      moved = true;
      lastX = rest.x;
      samples = [{ t: e.timeStamp, x: rest.x }];
      pinchDist = 0;
      return;
    }
    if (pts.size > 0) return;
    const wasTap = !moved && !scrub && e.timeStamp - downAt < 300;
    if (!cancelled && e.pointerType !== 'mouse' && wasTap) {
      crosshairPinned = !crosshairPinned;
      target.pointer(crosshairPinned ? pos(e) : null);
    }
    if (!cancelled && dragging && moved && samples.length >= 2) {
      const a = samples[0];
      const b = samples[samples.length - 1];
      const dt = b.t - a.t;
      const recent = e.timeStamp - b.t < 80;
      let v = dt > 0 && recent ? (b.x - a.x) / dt : 0;
      if (Math.abs(v) > 0.15 && !target.reducedMotion) {
        v = Math.max(-6, Math.min(6, v));
        stopInertia = sched.animate((frameDt) => {
          const s = inertiaStep(v, frameDt);
          target.pan(s.dx);
          v = s.velocity;
          return v !== 0;
        });
      }
    }
    dragging = false;
    scrub = false;
  };
  res.listen(el, 'pointerup', (e) => end(e, false));
  res.listen(el, 'pointercancel', (e) => end(e, true));
  res.listen(el, 'pointerleave', (ev) => {
    const e = ev as PointerEvent;
    if (e.pointerType === 'mouse' && !pts.has(e.pointerId)) target.pointer(null);
  });

  res.listen(
    el,
    'wheel',
    (ev) => {
      const e = ev as WheelEvent;
      e.preventDefault();
      halt();
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const dx = e.deltaX * scale;
      const dy = e.deltaY * scale;
      const p = pos(e);
      if (e.ctrlKey) {
        target.zoom(Math.exp(-dy * 0.01), p.x); // trackpad pinch
      } else if (e.shiftKey) {
        target.pan(-(dy || dx));
      } else if (Math.abs(dx) > Math.abs(dy)) {
        target.pan(-dx);
      } else {
        target.zoom(Math.exp(-dy * 0.0015), p.x);
      }
    },
    { passive: false },
  );

  res.listen(el, 'dblclick', () => target.scrollToLive());

  res.listen(el, 'keydown', (ev) => {
    const e = ev as KeyboardEvent;
    const w = target.plotWidth();
    let handled = true;
    switch (e.key) {
      case 'ArrowLeft':
        target.pan(w * 0.1);
        break;
      case 'ArrowRight':
        target.pan(-w * 0.1);
        break;
      case '+':
      case '=':
        target.zoom(1.25, w / 2);
        break;
      case '-':
      case '_':
        target.zoom(0.8, w / 2);
        break;
      case 'End':
        target.scrollToLive();
        break;
      case 'Escape':
        crosshairPinned = false;
        target.pointer(null);
        break;
      default:
        handled = false;
    }
    if (handled) {
      halt();
      e.preventDefault();
    }
  });
}
