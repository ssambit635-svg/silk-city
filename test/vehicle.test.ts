/*
 * Vehicle-physics regression tests.
 *
 * These run the REAL `Vehicle` under a Babylon NullEngine, so they fail if the
 * handling model regresses — not just if a constant changes. Covers the defects
 * that were reported in the rebuild audit:
 *   A1  no grip limit / 11 g cornering / drift impossible
 *   A3  every car driving identically
 *   A4  brake force ignoring weight parts
 *   A7  a graze scrubbing 38% of the speed
 *   A17 welded wheels must not pretend to spin
 */
const noop = () => {};
const fakeCtx: any = new Proxy({}, {
  get: (_t, k) => {
    if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop: noop });
    if (k === 'measureText') return () => ({ width: 10 });
    if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 });
    if (k === 'createImageData') return (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
    return noop;
  },
  set: () => true,
});
class FakeCanvas { width = 256; height = 256; getContext() { return fakeCtx; } }
(globalThis as any).OffscreenCanvas = FakeCanvas;
(globalThis as any).HTMLCanvasElement = FakeCanvas;
(globalThis as any).document = {
  createElement: () => new FakeCanvas(),
  addEventListener: noop,
  body: { appendChild: noop, classList: { add: noop, remove: noop, toggle: noop } },
};
(globalThis as any).self = globalThis;
(globalThis as any).window = globalThis;

import * as BABYLON from '@babylonjs/core';
import { VEHICLE_SPECS, SPEC_BY_ID } from '../src/game/VehicleSpec';
import { Vehicle } from '../src/game/Vehicle';

let failures = 0;
let passes = 0;
function check(name: string, cond: boolean, info = '') {
  if (cond) { passes++; console.log(`PASS  ${name}${info ? ` — ${info}` : ''}`); }
  else { failures++; console.log(`FAIL  ${name}${info ? ` — ${info}` : ''}`); }
}

const engine = new BABYLON.NullEngine();
const scene = new BABYLON.Scene(engine);
const car = new Vehicle(scene);
const noWall = () => ({ hit: false, nx: 0, nz: 0, severity: 0, kind: '', offTrack: false });
const dt = 1 / 60;
const GO = { throttle: 1, brake: 0, steer: 0, handbrake: false };

function drive(spec = VEHICLE_SPECS[0]) {
  car.applySpec(spec);
  car.reset(0, 0, 0);
}

function accelTime100() {
  drive();
  let t = 0;
  while (car.speed * 3.6 < 100 && t < 30) { car.update(dt, GO, noWall as never); t += dt; }
  return t;
}

// --- A3: cars must not drive identically ------------------------------------
const times: Record<string, number> = {};
for (const s of VEHICLE_SPECS) {
  car.applySpec(s);
  car.reset(0, 0, 0);
  let t = 0;
  while (car.speed * 3.6 < 100 && t < 30) { car.update(dt, GO, noWall as never); t += dt; }
  times[s.id] = t;
}
check('every car has its own 0-100 time', new Set(Object.values(times).map((t) => t.toFixed(2))).size >= 3,
  Object.entries(times).map(([k, v]) => `${k} ${v.toFixed(2)}s`).join(' | '));
check('the Atlantic is much faster than the Stingray', times.bugatti < times.stingray - 0.5,
  `${times.bugatti.toFixed(2)}s vs ${times.stingray.toFixed(2)}s`);
check('0-100 times are plausible (2-6 s)', Object.values(times).every((t) => t > 2 && t < 6));

// --- A1: there must be a grip limit -----------------------------------------
car.applySpec(SPEC_BY_ID.stingray);
car.reset(0, 0, 0);
for (let i = 0; i < 60 * 25 && car.speed * 3.6 < 120; i++) car.update(dt, GO, noWall as never);
let maxSlip = 0;
for (let i = 0; i < 60; i++) {
  car.update(dt, { throttle: 1, brake: 0, steer: 1, handbrake: false }, noWall as never);
  maxSlip = Math.max(maxSlip, Math.abs(car.slipAngle));
}
const radius = Math.abs(car.speed / Math.max(1e-4, Math.abs(car.yawRate)));
check('full lock at 120 km/h produces real slip', maxSlip > 0.02, `peak slip ${(maxSlip * 57.3).toFixed(1)}°`);
check('corner radius is in the physical range (60-260 m)', radius > 60 && radius < 260, `${radius.toFixed(0)} m`);
check('the car is not cornering at 11 g', (car.speed * car.speed) / Math.max(1, radius) / 9.81 < 4.0,
  `${((car.speed * car.speed) / Math.max(1, radius) / 9.81).toFixed(2)} g`);

// --- A1: handbrake must produce a drift -------------------------------------
drive(SPEC_BY_ID.stingray);
for (let i = 0; i < 60 * 6; i++) car.update(dt, GO, noWall as never);
let driftFrames = 0;
let driftSlip = 0;
for (let i = 0; i < 120; i++) {
  car.update(dt, { throttle: 0.6, brake: 0, steer: 1, handbrake: true }, noWall as never);
  if (car.drifting) driftFrames++;
  driftSlip = Math.max(driftSlip, Math.abs(car.slipAngle));
}
check('handbrake + lock produces a slide', driftFrames > 20 && driftSlip > 0.25,
  `${driftFrames}/120 frames, max slip ${(driftSlip * 57.3).toFixed(1)}°`);

// --- brakes actually stop the car -------------------------------------------
drive();
for (let i = 0; i < 60 * 20 && car.speed * 3.6 < 100; i++) car.update(dt, GO, noWall as never);
const z0 = car.pos.z;
let bt = 0;
while (car.speed > 0.2 && bt < 20) { car.update(dt, { throttle: 0, brake: 1, steer: 0, handbrake: false }, noWall as never); bt += dt; }
const stopDist = Math.abs(car.pos.z - z0);
check('100-0 km/h stop is in the 25-55 m band', stopDist > 25 && stopDist < 55, `${stopDist.toFixed(1)} m`);

// --- reverse works ----------------------------------------------------------
drive();
for (let i = 0; i < 120; i++) car.update(dt, { throttle: 0, brake: 1, steer: 0, handbrake: false }, noWall as never);
check('brake key reverses when stopped', car.speed < -0.5, `${(car.speed * 3.6).toFixed(0)} km/h`);

// --- A4: the brake force must use the car's real mass ------------------------
// A tyre-limited stop is mass-independent (a = mu*g) — that is correct physics.
// The defect shows up when the *brake hardware* is the limit instead, which is
// exactly what a massively overweight car does. Use a 4x mass multiplier.
const stopWith = (massMul: number) => {
  drive();
  car.mods = { powerMul: 1, gripMul: 1, massMul, dragMul: 1 };
  for (let i = 0; i < 60 * 40 && car.speed * 3.6 < 100; i++) car.update(dt, GO, noWall as never);
  const start = car.pos.z;
  let t = 0;
  while (car.speed > 0.2 && t < 30) { car.update(dt, { throttle: 0, brake: 1, steer: 0, handbrake: false }, noWall as never); t += dt; }
  car.mods = { powerMul: 1, gripMul: 1, massMul: 1, dragMul: 1 };
  return Math.abs(car.pos.z - start);
};
const dStock = stopWith(1);
const dHeavy = stopWith(4);
check('brake force follows the actual mass (a 4x heavier car stops much longer)',
  dHeavy > dStock * 1.8, `${dStock.toFixed(1)} m stock vs ${dHeavy.toFixed(1)} m at 4x mass`);

// --- A7: a graze must not scrub the speed like a head-on hit -----------------
drive();
for (let i = 0; i < 60 * 20 && car.speed * 3.6 < 200; i++) car.update(dt, GO, noWall as never);
const before = car.speed;
// a wall whose normal is almost perpendicular to travel = a graze
const graze = () => ({ hit: true, nx: Math.cos(0), nz: Math.sin(0), severity: 0.01, kind: 'wall', offTrack: false });
// driving along +z at yaw 0: normal (1,0) is a pure sideways graze
car.update(dt, GO, graze as never);
const after = car.speed;
check('a graze keeps >90% of the speed', after > before * 0.9, `${(before * 3.6).toFixed(0)} -> ${(after * 3.6).toFixed(0)} km/h`);

// --- gearbox is live ---------------------------------------------------------
drive();
car.update(dt, GO, noWall as never);
const g0 = car.gear;
for (let i = 0; i < 60 * 12; i++) car.update(dt, GO, noWall as never);
check('the gearbox shifts up as speed builds', car.gear > g0, `gear ${g0 + 1} -> ${car.gear + 1}`);
check('rpm stays in the 0..1 range', car.rpm >= 0 && car.rpm <= 1, car.rpm.toFixed(2));

// --- A17: welded models must not claim a working wheel rig -------------------
check('rigged/welded is recorded per car',
  VEHICLE_SPECS.filter((s) => s.wheelRig === 'welded').length === 3 &&
  VEHICLE_SPECS.filter((s) => s.wheelRig === 'rigged').length === 1);

// --- frame-rate independence of the new fixed-step sim -----------------------
const lapAt = (fps: number) => {
  const d = 1 / fps;
  drive();
  for (let i = 0; i < fps * 12; i++) car.update(d, GO, noWall as never);
  return car.speed;
};
const v60 = lapAt(60);
const v144 = lapAt(144);
const v30 = lapAt(30);
check('top speed is frame-rate independent', Math.abs(v60 - v144) < 0.4 && Math.abs(v60 - v30) < 0.8,
  `30fps ${(v30 * 3.6).toFixed(0)} / 60fps ${(v60 * 3.6).toFixed(0)} / 144fps ${(v144 * 3.6).toFixed(0)} km/h`);

console.log(`\nvehicle: ${failures === 0 ? 'ALL PASS' : `${failures} FAILED`} (${passes})`);
process.exit(failures === 0 ? 0 : 1);
