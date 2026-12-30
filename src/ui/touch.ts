import type { Input } from '../core/input';

/*
 * Touch controls (Android Chrome):
 *   - left virtual joystick (floating knob in a fixed base)
 *   - right-side look area: drag to orbit the camera
 *   - buttons: JUMP, MOUNT (whistle), SPRINT (hold)
 * All of it writes into the shared Input actions — same paths as keyboard/mouse.
 * The DOM lives in index.html; this module only wires behaviour.
 * Shown only on touch devices (body.touch class gates the CSS).
 */
export function initTouch(input: Input) {
  if (!('ontouchstart' in window || navigator.maxTouchPoints > 0)) return;
  document.body.classList.add('touch');

  const joyBase = document.getElementById('joyBase')!;
  const joyKnob = document.getElementById('joyKnob')!;
  const lookArea = document.getElementById('lookArea')!;
  const btnJump = document.getElementById('btnJump')!;
  const btnMount = document.getElementById('btnMount')!;
  const btnSprint = document.getElementById('btnSprint')!;

  // --- joystick ---
  const JOY_R = 46;
  let joyId: number | null = null;
  const setKnob = (dx: number, dy: number) => {
    joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  joyBase.addEventListener('pointerdown', (e) => {
    joyId = e.pointerId;
    joyBase.setPointerCapture(e.pointerId);
    joyMove(e);
  });
  joyBase.addEventListener('pointermove', (e) => {
    if (e.pointerId === joyId) joyMove(e);
  });
  const joyEnd = (e: PointerEvent) => {
    if (e.pointerId !== joyId) return;
    joyId = null;
    input.touch.joyX = 0;
    input.touch.joyY = 0;
    setKnob(0, 0);
  };
  joyBase.addEventListener('pointerup', joyEnd);
  joyBase.addEventListener('pointercancel', joyEnd);

  function joyMove(e: PointerEvent) {
    const r = joyBase.getBoundingClientRect();
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    const len = Math.hypot(dx, dy);
    if (len > JOY_R) {
      dx = (dx / len) * JOY_R;
      dy = (dy / len) * JOY_R;
    }
    input.touch.joyX = dx / JOY_R;
    input.touch.joyY = -dy / JOY_R; // push up = forward
    setKnob(dx, dy);
  }

  // --- look area (right side drag) ---
  let lookId: number | null = null;
  let lastX = 0;
  let lastY = 0;
  lookArea.addEventListener('pointerdown', (e) => {
    lookId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    lookArea.setPointerCapture(e.pointerId);
  });
  lookArea.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookId) return;
    input.addLook(e.clientX - lastX, e.clientY - lastY);
    lastX = e.clientX;
    lastY = e.clientY;
  });
  const lookEnd = (e: PointerEvent) => {
    if (e.pointerId === lookId) lookId = null;
  };
  lookArea.addEventListener('pointerup', lookEnd);
  lookArea.addEventListener('pointercancel', lookEnd);

  // --- buttons ---
  const holdButton = (el: HTMLElement, onDown: () => void, onUp?: () => void) => {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      el.classList.add('active');
      onDown();
    });
    const release = () => {
      el.classList.remove('active');
      onUp?.();
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', release);
  };
  holdButton(btnJump, () => input.queueJump());
  holdButton(btnMount, () => input.queueMount());
  holdButton(
    btnSprint,
    () => (input.touch.sprint = true),
    () => (input.touch.sprint = false),
  );
}
