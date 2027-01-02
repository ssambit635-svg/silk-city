import type { DriveInput } from './Vehicle';
import { NITRO } from './config';

/*
 * Keyboard + touch → DriveInput.
 * - Space = handbrake; a fast DOUBLE-TAP of Space fires nitro.
 * - Mouse drag / touch drag = free 360° orbit camera around the car.
 */

export class Input {
  keys = new Set<string>();
  touch = { left: false, right: false, gas: false, brake: false, hand: false };
  onCamera: (() => void) | null = null;
  onReset: (() => void) | null = null;
  onDebug: (() => void) | null = null;
  onNitro: (() => void) | null = null;
  onPause: (() => void) | null = null;
  onPhoto: (() => void) | null = null;
  onMusic: (() => void) | null = null;
  onWeather: (() => void) | null = null;
  onQuality: (() => void) | null = null;

  /** free-look orbit state, driven by pointer drag */
  orbitDragging = false;
  orbitYawDelta = 0; // rad accumulated since last read
  orbitPitchDelta = 0;
  orbitZoom = 0; // wheel delta
  orbitActive = false; // true while the player is looking around

  private nitroHeld = false;
  private spaceHeld = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private pointerId: number | null = null;
  private disposers: (() => void)[] = [];

  constructor() {
    const on = (t: Window | Document | HTMLElement, type: string, fn: (e: never) => void, opts?: AddEventListenerOptions) => {
      t.addEventListener(type, fn as EventListener, opts);
      this.disposers.push(() => t.removeEventListener(type, fn as EventListener, opts));
    };
    on(window, 'keydown', (e: KeyboardEvent) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.code === 'KeyC') this.onCamera?.();
      if (e.code === 'KeyR') this.onReset?.();
      if (e.code === 'Backquote') this.onDebug?.();
      if (e.code === 'Escape' || e.code === 'KeyP') this.onPause?.();
      if (e.code === 'KeyF') this.onPhoto?.();
      if (e.code === 'KeyM') this.onMusic?.();
      if (e.code === 'KeyT') this.onWeather?.();
      if (e.code === 'KeyG') this.onQuality?.();
      // Space is the handbrake, full stop. Nitro used to be a double-tap of
      // Space, and the detection ALSO suppressed the handbrake for the first
      // 120 ms of every press (so a tap did nothing and a hold drifted late).
      // Nitro is now its own key: Shift (or Enter for keyboards without one).
      if (e.code === 'Space') this.spaceHeld = true;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'Enter') {
        if (!this.nitroHeld) { this.nitroHeld = true; this.onNitro?.(); }
      }
    });
    on(window, 'keyup', (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      if (e.code === 'Space') this.spaceHeld = false;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'Enter') this.nitroHeld = false;
    });
    on(window, 'blur', () => {
      // never leave a key stuck: a lost focus while holding W used to keep the
      // throttle pinned until the player clicked back and released it
      this.keys.clear();
      this.spaceHeld = false;
      this.nitroHeld = false;
      this.touch = { left: false, right: false, gas: false, brake: false, hand: false };
    });
    on(document, 'contextmenu', (e: Event) => e.preventDefault());
    // touch: drag anywhere (except the touch pad) orbits the camera
    on(window, 'touchstart', ((e: TouchEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest && t.closest('#touchui, button, a, input')) return;
      if (e.touches.length !== 1) return;
      this.orbitDragging = true;
      this.orbitActive = true;
      this.lastPointerX = e.touches[0].clientX;
      this.lastPointerY = e.touches[0].clientY;
    }) as (e: never) => void, { passive: true });
    on(window, 'touchmove', ((e: TouchEvent) => {
      if (!this.orbitDragging || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - this.lastPointerX;
      const dy = e.touches[0].clientY - this.lastPointerY;
      this.lastPointerX = e.touches[0].clientX;
      this.lastPointerY = e.touches[0].clientY;
      this.orbitYawDelta -= dx * 0.008;
      this.orbitPitchDelta += dy * 0.005;
      this.orbitActive = true;
    }) as (e: never) => void, { passive: true });
    on(window, 'touchend', (() => { this.orbitDragging = false; }) as (e: never) => void, { passive: true });

    // ---- free 360° mouse look -------------------------------------------
    // right mouse button OR middle button drags the camera around the car
    on(window, 'mousedown', ((e: MouseEvent) => {
      // any button drags the free camera (left was reserved before, which is
      // why the 360 camera felt missing). Ignore clicks on UI controls.
      const t = e.target as HTMLElement | null;
      if (t && t.closest && t.closest('button, a, input, .hud, .overlay')) return;
      this.orbitDragging = true;
      this.orbitActive = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      e.preventDefault();
    }) as (e: never) => void);
    on(window, 'mousemove', ((e: MouseEvent) => {
      if (!this.orbitDragging) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.orbitYawDelta -= dx * 0.006;
      this.orbitPitchDelta += dy * 0.004;
      this.orbitActive = true;
    }) as (e: never) => void);
    on(window, 'mouseup', (() => {
      this.orbitDragging = false;
    }) as (e: never) => void);
    on(window, 'wheel', ((e: WheelEvent) => {
      this.orbitZoom += Math.sign(e.deltaY) * 0.6;
      this.orbitActive = true;
    }) as (e: never) => void, { passive: true });

    this.bindTouch();
    this.bindTouchOrbit();
  }

  private bindTouch() {
    if (!('ontouchstart' in window || navigator.maxTouchPoints > 0)) return;
    document.getElementById('touchui')?.classList.remove('hidden');
    const hold = (id: string, set: (v: boolean) => void) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('touchstart', (e) => { e.preventDefault(); set(true); el.style.background = 'rgba(255,215,94,.5)'; }, { passive: false });
      const end = (e: Event) => { e.preventDefault(); set(false); el.style.background = ''; };
      el.addEventListener('touchend', end, { passive: false });
      el.addEventListener('touchcancel', end, { passive: false });
    };
    hold('t-left', (v) => (this.touch.left = v));
    hold('t-right', (v) => (this.touch.right = v));
    hold('t-gas', (v) => (this.touch.gas = v));
    hold('t-brake', (v) => (this.touch.brake = v));
    hold('t-hand', (v) => (this.touch.hand = v));
    document.getElementById('t-cam')?.addEventListener('touchstart', (e) => { e.preventDefault(); this.onCamera?.(); }, { passive: false });
    document.getElementById('t-nitro')?.addEventListener('touchstart', (e) => { e.preventDefault(); this.onNitro?.(); }, { passive: false });
  }

  /** drag on the canvas (not the buttons) orbits the camera — touch equivalent */
  private bindTouchOrbit() {
    if (!('ontouchstart' in window || navigator.maxTouchPoints > 0)) return;
    const canvas = document.getElementById('game');
    if (!canvas) return;
    canvas.addEventListener('touchstart', (e: TouchEvent) => {
      const t = e.changedTouches[0];
      if (!t) return;
      this.pointerId = t.identifier;
      this.lastPointerX = t.clientX;
      this.lastPointerY = t.clientY;
    }, { passive: true });
    canvas.addEventListener('touchmove', (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== this.pointerId) continue;
        const dx = t.clientX - this.lastPointerX;
        const dy = t.clientY - this.lastPointerY;
        this.lastPointerX = t.clientX;
        this.lastPointerY = t.clientY;
        this.orbitYawDelta -= dx * 0.008;
        this.orbitPitchDelta += dy * 0.005;
        this.orbitActive = true;
      }
    }, { passive: true });
    canvas.addEventListener('touchend', () => { this.pointerId = null; }, { passive: true });
  }

  /** consume the orbit deltas accumulated since the last frame */
  takeOrbit() {
    const out = { yaw: this.orbitYawDelta, pitch: this.orbitPitchDelta, zoom: this.orbitZoom };
    this.orbitYawDelta = 0;
    this.orbitPitchDelta = 0;
    this.orbitZoom = 0;
    return out;
  }

  read(): DriveInput {
    const k = this.keys;
    let throttle = 0;
    let brake = 0;
    let steer = 0;
    if (k.has('KeyW') || k.has('ArrowUp') || this.touch.gas) throttle = 1;
    if (k.has('KeyS') || k.has('ArrowDown') || this.touch.brake) brake = 1;
    if (k.has('KeyA') || k.has('ArrowLeft') || this.touch.left) steer -= 1;
    if (k.has('KeyD') || k.has('ArrowRight') || this.touch.right) steer += 1;
    const handbrake = this.spaceHeld || this.touch.hand;
    return { throttle, brake, steer, handbrake };
  }

  dispose() {
    this.disposers.forEach((d) => d());
    this.disposers = [];
  }
}
