import { CONFIG, clamp } from '../config';

/*
 * Unified input: keyboard + mouse-look + touch (fed in by ui/touch.ts).
 * Everything downstream (player, horse, camera) reads ACTIONS from here,
 * never raw keys — so desktop and Android behave identically.
 *
 * Actions:
 *   moveX / moveY  - strafe / forward axes, -1..1 (touch joystick merged in)
 *   sprint         - held
 *   jumpQueued     - consume-once jump press
 *   mountQueued    - consume-once whistle/mount press
 *   look delta     - accumulated mouse/touch look, consumed by the camera
 */
export class Input {
  moveX = 0;
  moveY = 0;
  sprint = false;
  jumpQueued = false;
  mountQueued = false;

  /** Fed by ui/touch.ts */
  touch = { joyX: 0, joyY: 0, sprint: false };

  onToggleDebug: (() => void) | null = null;

  private keys = new Set<string>();
  private lookDX = 0;
  private lookDY = 0;
  private dragging = false;
  private lastMX = 0;
  private lastMY = 0;
  private canvas: HTMLCanvasElement;
  private disposers: (() => void)[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.bind();
  }

  private on<K extends keyof WindowEventMap>(
    target: Window | Document | HTMLElement,
    type: string,
    fn: (e: never) => void,
    opts?: AddEventListenerOptions,
  ) {
    target.addEventListener(type, fn as EventListener, opts);
    this.disposers.push(() => target.removeEventListener(type, fn as EventListener, opts));
  }

  private bind() {
    this.on(window, 'keydown', (e: KeyboardEvent) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Space') {
        this.jumpQueued = true;
        e.preventDefault();
      }
      if (e.code === 'KeyF') this.mountQueued = true;
      if (e.code === 'Backquote') this.onToggleDebug?.();
    });
    this.on(window, 'keyup', (e: KeyboardEvent) => this.keys.delete(e.code));
    this.on(window, 'blur', () => {
      this.keys.clear();
      this.dragging = false;
    });

    // Mouse look: pointer lock on canvas click (desktop), drag-look as fallback.
    this.on(this.canvas, 'mousedown', (e: MouseEvent) => {
      this.dragging = true;
      this.lastMX = e.clientX;
      this.lastMY = e.clientY;
      if (window.matchMedia('(pointer: fine)').matches && document.pointerLockElement !== this.canvas) {
        this.canvas.requestPointerLock();
      }
    });
    this.on(window, 'mouseup', () => (this.dragging = false));
    this.on(window, 'mousemove', (e: MouseEvent) => {
      if (document.pointerLockElement === this.canvas) {
        this.addLook(e.movementX, e.movementY);
      } else if (this.dragging) {
        this.addLook(e.clientX - this.lastMX, e.clientY - this.lastMY);
        this.lastMX = e.clientX;
        this.lastMY = e.clientY;
      }
    });
    this.on(document, 'contextmenu', (e: Event) => e.preventDefault());
  }

  addLook(dx: number, dy: number) {
    this.lookDX += dx;
    this.lookDY += dy;
  }

  queueJump() {
    this.jumpQueued = true;
  }
  queueMount() {
    this.mountQueued = true;
  }

  /** Recompute axes from keys + touch. Call once per frame before consumers read. */
  update() {
    const k = this.keys;
    let x = this.touch.joyX;
    let y = this.touch.joyY;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyW') || k.has('ArrowUp')) y += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y -= 1;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    this.moveX = clamp(x, -1, 1);
    this.moveY = clamp(y, -1, 1);
    this.sprint = k.has('ShiftLeft') || k.has('ShiftRight') || this.touch.sprint;
  }

  consumeJump(): boolean {
    const v = this.jumpQueued;
    this.jumpQueued = false;
    return v;
  }
  consumeMount(): boolean {
    const v = this.mountQueued;
    this.mountQueued = false;
    return v;
  }
  consumeLook(): [number, number] {
    const dx = this.lookDX * CONFIG.camera.lookSensitivity;
    const dy = this.lookDY * CONFIG.camera.lookSensitivity;
    this.lookDX = 0;
    this.lookDY = 0;
    return [dx, dy];
  }

  dispose() {
    this.disposers.forEach((d) => d());
    this.disposers = [];
  }
}
