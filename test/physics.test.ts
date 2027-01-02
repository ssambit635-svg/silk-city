import * as BABYLON from '@babylonjs/core';
import { CAR, TRACK, RACE, NITRO, CAMERA } from '../src/game/config';
import { CinematicCamera } from '../src/game/Cameras';
import { physicsMods, PARTS, SLOTS, partOption } from '../src/game/Customisation';
import { migrate, DEFAULT_CUSTOM, type Customisation } from '../src/game/Save';
import { DEALERSHIP, EVENTS } from '../src/game/Catalog';
import { SHOWROOM_PRESETS } from '../src/game/Showroom';
import { Track } from '../src/game/Track';
import { VEHICLE_SPECS, SPEC_BY_ID, gearboxFor } from '../src/game/VehicleSpec';

let failures = 0;
let passes = 0;
function check(name: string, cond: boolean, info = '') {
  if (cond) { passes++; console.log(`PASS  ${name}${info ? ` — ${info}` : ''}`); }
  else { failures++; console.log(`FAIL  ${name}${info ? ` — ${info}` : ''}`); }
}

const track = new Track();

// --- circuit geometry -------------------------------------------------------
check('track is a long closed loop', track.length > 1800 && track.length < 4000, `${track.length.toFixed(0)} m`);
const n = track.samples.length;
const gap = Math.hypot(track.samples[0].x - track.samples[n - 1].x, track.samples[0].z - track.samples[n - 1].z);
check('loop closes on itself', gap < 6, `${gap.toFixed(2)} m`);
let minR = Infinity;
for (const s of track.samples) minR = Math.min(minR, 1 / Math.max(Math.abs(s.k), 1e-9));
check('no hairpin tighter than 15 m', minR > 15, `min radius ${minR.toFixed(1)} m`);
let minSelf = Infinity;
for (let i = 0; i < n; i += 3) {
  for (let j = i + 50; j < n; j += 3) {
    if (n - (j - i) < 50) continue;
    const d = Math.hypot(track.samples[i].x - track.samples[j].x, track.samples[i].z - track.samples[j].z);
    if (d < minSelf) minSelf = d;
  }
}
check('track never touches itself', minSelf > TRACK.width + 20, `closest ${minSelf.toFixed(0)} m`);
const st = track.samples[track.startIndex()];
check('start line sits on the main straight', Math.abs(st.tx) < 0.15 && st.tz < -0.9, `tan ${st.tx.toFixed(2)}, ${st.tz.toFixed(2)}`);

// --- lateral maths ----------------------------------------------------------
const probe = 5;
const hit = track.nearest(st.x + st.nx * probe, st.z + st.nz * probe);
check('lateral offset sign + magnitude', Math.abs(hit.lateral - probe) < 0.4, `got ${hit.lateral.toFixed(2)}`);
const hitL = track.nearest(st.x - st.nx * probe, st.z - st.nz * probe);
check('lateral offset is signed', hitL.lateral < -3, `got ${hitL.lateral.toFixed(2)}`);

// --- barriers ---------------------------------------------------------------
const wall = TRACK.width / 2 + TRACK.kerb + TRACK.runOff;
check('barrier sits outside the run-off', wall > TRACK.width / 2 + 5, `${wall.toFixed(1)} m from centre`);

// --- car tune ---------------------------------------------------------------
check('supercar top speed sane', CAR.maxSpeed > 50 && CAR.maxSpeed < 80, `${CAR.maxSpeed} m/s`);
check('steer range sane', CAR.steerMax > CAR.steerMin && CAR.steerMin > 0);
check('grip > drift grip', CAR.grip > CAR.driftGrip);
const a = CAR.engineForce / CAR.mass;
check('engine accel in supercar range', a > 12 && a < 30, `${a.toFixed(1)} m/s^2`);
check('car geometry matches the Corvette GLB', Math.abs(CAR.wheelBase - 2.727) < 0.05 && Math.abs(CAR.wheelRadius - 0.355) < 0.01);
check('race is a real race', RACE.laps >= 2 && RACE.opponents >= 3, `${RACE.laps} laps, ${RACE.opponents} rivals`);

// --- nitro + camera tuning -------------------------------------------------
check('nitro gives a real boost', NITRO.maxSpeedMul > 1.15 && NITRO.extraForce > 15000, `x${NITRO.maxSpeedMul}`);
check('nitro lasts a few seconds', NITRO.duration >= 2 && NITRO.duration <= 6, `${NITRO.duration}s`);
check('nitro double-tap window is human', NITRO.doubleTapMs >= 200 && NITRO.doubleTapMs <= 450, `${NITRO.doubleTapMs}ms`);
check('chase camera sits close to the car', CAMERA.chaseDist <= 6.5 && CAMERA.chaseHeight <= 2.5, `${CAMERA.chaseDist}m / ${CAMERA.chaseHeight}m high`);
check('360 orbit camera can circle the car', CAMERA.orbitMinDist < CAMERA.orbitDist && CAMERA.orbitDist < CAMERA.orbitMaxDist);
check('top speed FOV widens for speed feel', CAMERA.fovMax > CAMERA.fov + 8, `${CAMERA.fov}° -> ${CAMERA.fovMax}°`);
check('aero drag lets the car reach near its cap', (CAR.engineForce / CAR.mass) > CAR.dragA * CAR.maxSpeed * CAR.maxSpeed * 0.8,
  `engine ${(CAR.engineForce / CAR.mass).toFixed(1)} vs drag ${(CAR.dragA * CAR.maxSpeed * CAR.maxSpeed).toFixed(1)} m/s^2`);

console.log(failures === 0 ? `physics: ALL PASS (${passes})` : `physics: ${failures} FAILURE(S)`);

// --- main-camera mouse look -------------------------------------------------
// The player's own camera (chase / far / hood) must turn when the mouse moves,
// swing the camera around the car, and recentre when the mouse goes quiet.
{
  const engine = new BABYLON.NullEngine();
  const scene = new BABYLON.Scene(engine);
  const cam = new BABYLON.FreeCamera('test', new BABYLON.Vector3(0, 4, -8), scene);
  const rig = new CinematicCamera(scene, cam);
  const target = {
    pos: new BABYLON.Vector3(0, 0, 0),
    forward: new BABYLON.Vector3(0, 0, 1),
    speed: 20, boosting: 0, drifting: false, offTrack: false, yaw: 0,
  };
  const step = (frames: number) => { for (let i = 0; i < frames; i++) rig.update(1 / 60, target, false); };
  const bearing = () => Math.atan2(cam.position.x, cam.position.z);
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

  rig.setMode('chase');
  step(120);
  const rest = bearing();
  rig.dragOrbit(1.5, 0, 0);
  step(30);
  check('mouse look turns the main chase camera', Math.abs(rig.lookYaw - 1.5) < 1e-6 && Math.abs(wrap(bearing() - rest - 1.5)) < 0.15,
    `yaw ${rig.lookYaw.toFixed(2)} rad, camera swung ${(((bearing() - rest) * 180) / Math.PI).toFixed(0)}°`);

  const yRest = cam.position.y;
  rig.dragOrbit(0, 0.6, 0);
  step(30);
  check('main camera looks up when the mouse goes up', cam.position.y > yRest + 0.5, `+${(cam.position.y - yRest).toFixed(1)} m`);

  step(300); // 5 s of no mouse input
  check('main camera recentres after the mouse stops', Math.abs(rig.lookYaw) < 0.01 && Math.abs(rig.lookPitch) < 0.01,
    `yaw ${rig.lookYaw.toFixed(3)}, pitch ${rig.lookPitch.toFixed(3)}`);

  rig.dragOrbit(1.2, 0.3, 0);
  rig.setMode('hood');
  check('switching camera drops the look offsets', rig.lookYaw === 0 && rig.lookPitch === 0);

  rig.setMode('chase');
  step(120);
  const before = bearing();
  rig.dragOrbit(-1.1, 0, 0);
  step(30);
  check('the mouse can also swing the camera to the other side', Math.abs(wrap(bearing() - before + 1.1)) < 0.15,
    `${(((bearing() - before) * 180) / Math.PI).toFixed(0)}°`);
}

// --- orbit camera feature set -----------------------------------------------
// Full 360° yaw, clamped pitch, a holdable look that only recentres after the
// delay, speed-driven FOV, boom collision and frame-rate independent smoothing.
{
  const engine = new BABYLON.NullEngine();
  const scene = new BABYLON.Scene(engine);
  const cam = new BABYLON.FreeCamera('orbit', new BABYLON.Vector3(0, 4, -8), scene);
  const rig = new CinematicCamera(scene, cam);
  const target = {
    pos: new BABYLON.Vector3(0, 0, 0),
    forward: new BABYLON.Vector3(0, 0, 1),
    speed: 0, boosting: 0, drifting: false, offTrack: false, yaw: 0,
  };
  const step = (frames: number, t = target) => { for (let i = 0; i < frames; i++) rig.update(1 / 60, t, false); };
  const bearing = () => (Math.atan2(cam.position.x, cam.position.z) * 180) / Math.PI;
  const wrapDeg = (d: number) => ((d % 360) + 540) % 360 - 180;

  rig.setMode('chase');
  step(120);
  const rest = bearing();

  // 1. a full 360° of drag is available (the boom can swing all the way round)
  rig.lookHeld = true;                          // keep the framing while we sweep
  for (let i = 0; i < 30; i++) rig.dragOrbit(Math.PI / 60, 0, 0);
  step(90);
  const quarterTurn = wrapDeg(bearing() - rest);
  for (let i = 0; i < 30; i++) rig.dragOrbit(Math.PI / 60, 0, 0);
  step(90);
  const farSide = wrapDeg(bearing() - rest);
  check('orbit yaw is not capped before a full turn', Math.abs(quarterTurn) > 84 && Math.abs(quarterTurn) < 100,
    `${quarterTurn.toFixed(0)}° for a 90° drag`);
  check('orbit camera can swing a full 180° round the car',
    Math.abs(Math.abs(farSide) - 180) < 8, `${farSide.toFixed(0)}°`);
  rig.lookHeld = false;
  rig.setMode('chase');                         // back to a clean framing
  step(120);

  // 2. pitch is clamped to -5°..+45°
  for (let i = 0; i < 40; i++) rig.dragOrbit(0, 0.1, 0);
  check('camera pitch clamps at +45°', Math.abs(rig.lookPitch - (45 * Math.PI) / 180) < 1e-6,
    `${((rig.lookPitch * 180) / Math.PI).toFixed(0)}°`);
  for (let i = 0; i < 80; i++) rig.dragOrbit(0, -0.1, 0);
  check('camera pitch clamps at -5°', Math.abs(rig.lookPitch - (-5 * Math.PI) / 180) < 1e-6,
    `${((rig.lookPitch * 180) / Math.PI).toFixed(0)}°`);

  // 3. holding the mouse keeps the framing; letting go recentres it
  rig.setMode('chase');
  step(120);
  rig.dragOrbit(1.2, 0, 0);
  rig.lookHeld = true;
  step(360);                                   // 6 s with the button down
  const heldYaw = rig.lookYaw;
  rig.lookHeld = false;
  step(300);                                   // 5 s released
  check('the camera holds its framing while the mouse is held', Math.abs(heldYaw - 1.2) < 0.02,
    `${heldYaw.toFixed(2)} rad after 6 s held`);
  check('the camera recentres once the mouse is released', Math.abs(rig.lookYaw) < 0.01,
    `${rig.lookYaw.toFixed(3)} rad`);

  // 4. speed widens the field of view
  rig.dragOrbit(0, 0, 0);
  step(120, { ...target, speed: 0 });
  const fovSlow = rig.fovDegrees;
  step(240, { ...target, speed: 70 });
  const fovFast = rig.fovDegrees;
  check('field of view widens with speed', fovFast > fovSlow + 10,
    `${fovSlow.toFixed(0)}° -> ${fovFast.toFixed(0)}°`);

  // 5. the same input over the same wall-clock time lands in the same place at
  //    any frame rate (the spring is stepped, not per-frame-lerped)
  const run = (dt: number, seconds: number) => {
    const c2 = new BABYLON.FreeCamera('fps', new BABYLON.Vector3(0, 4, -8), new BABYLON.Scene(engine));
    const r2 = new CinematicCamera(c2.getScene(), c2);
    r2.setMode('chase');
    const t2 = { ...target, pos: new BABYLON.Vector3(0, 0, 0), forward: new BABYLON.Vector3(0, 0, 1), speed: 30 };
    for (let i = 0; i < seconds / dt; i++) r2.update(dt, t2, false);
    return c2.position.clone();
  };
  const at30 = run(1 / 30, 1.5);
  const at120 = run(1 / 120, 1.5);
  check('camera smoothing is frame-rate independent', BABYLON.Vector3.Distance(at30, at120) < 0.25,
    `30 fps vs 120 fps differ by ${BABYLON.Vector3.Distance(at30, at120).toFixed(3)} m`);

  // 6. a wall behind the car pulls the boom in instead of clipping through it
  const wall = BABYLON.MeshBuilder.CreateBox('grandstand', { width: 40, height: 12, depth: 1 }, scene);
  wall.position.set(0, 6, -3.2);
  wall.isPickable = true;
  const c3 = new BABYLON.FreeCamera('boom', new BABYLON.Vector3(0, 4, -8), scene);
  const r3 = new CinematicCamera(scene, c3);
  r3.setMode('chase');
  const t3 = { ...target, speed: 0 };
  for (let i = 0; i < 240; i++) r3.update(1 / 60, t3, false);
  check('the boom pulls in when a wall is behind the car', c3.position.z > -3.2,
    `camera at z=${c3.position.z.toFixed(2)}, wall face at z=-2.7`);
}


// --- customisation + dealership + save --------------------------------------
{
  const stock: Customisation = { ...DEFAULT_CUSTOM };
  const m0 = physicsMods(stock);
  check('stock parts leave the physics untouched',
    m0.powerMul === 1 && m0.gripMul === 1 && m0.massMul === 1 && m0.dragMul === 1,
    `power x${m0.powerMul}, grip x${m0.gripMul}`);

  const race: Customisation = {
    ...DEFAULT_CUSTOM, wheel: 'carbon', spoiler: 'race', splitter: 'track',
    exhaust: 'race', interior: 'stripped', decal: 'livery',
  };
  const m1 = physicsMods(race);
  check('race parts actually change the car', m1.powerMul > 1.05 && m1.gripMul > 1.1 && m1.massMul < 1,
    `power x${m1.powerMul.toFixed(2)}, grip x${m1.gripMul.toFixed(2)}, mass x${m1.massMul.toFixed(2)}`);
  check('every customisation slot has options', SLOTS.every((s) => PARTS[s.slot].length >= 3),
    `${SLOTS.length} slots`);

  const garbage = migrate({ credits: -50, cars: { stingray: { custom: { paint: 'nonsense' } } }, wins: 'lots' },
    [{ key: 'stingray', paint: 'red' }, { key: 'carx', paint: 'cyan' }], (k) => k === 'stingray');
  check('a corrupted save still boots', garbage.credits === 0 && garbage.wins === 0
    && garbage.cars.stingray.custom.paint === 'red' && garbage.cars.carx.owned === false,
    `paint ${garbage.cars.stingray.custom.paint}`);
  check('the starter car is always owned', garbage.cars.stingray.owned === true);

  check('dealership has 4 cars with rising prices', DEALERSHIP.length === 4
    && DEALERSHIP[0].price === 0 && DEALERSHIP[3].price > DEALERSHIP[2].price,
    DEALERSHIP.map((d) => d.price).join(' / '));
  check('events have escalating prizes', EVENTS.length >= 4
    && EVENTS[3].prize > EVENTS[0].prize && EVENTS.every((e) => e.laps >= 3),
    `${EVENTS.length} events`);
  check('showroom has lighting presets', SHOWROOM_PRESETS.length >= 4
    && SHOWROOM_PRESETS.every((p) => p.exposure > 0 && p.keyIntensity > 0),
    SHOWROOM_PRESETS.map((p) => p.key).join(', '));
  check('part prices are sane', partOption('spoiler', 'race').price > partOption('spoiler', 'lip').price);
}




// --- per-car specs: the dealership is no longer a skin (Phase 3/4 regression) ---
check('every car has its own spec', VEHICLE_SPECS.length === 4 && new Set(VEHICLE_SPECS.map((v) => v.id)).size === 4);
const masses = new Set(VEHICLE_SPECS.map((v) => v.mass));
check('masses are distinct', masses.size === 4, [...masses].join(' / '));
const tops = new Set(VEHICLE_SPECS.map((v) => v.topSpeedKmh));
check('top speeds are distinct', tops.size === 4);
check('the Atlantic is the lightest-power... no, the most powerful', SPEC_BY_ID.bugatti.powerHp > SPEC_BY_ID.stingray.powerHp);
check('the Car-X is the lightest', SPEC_BY_ID.carx.mass < SPEC_BY_ID.stingray.mass && SPEC_BY_ID.carx.mass < SPEC_BY_ID.bugatti.mass);
check('every car has a gearbox', VEHICLE_SPECS.every((v) => v.gears.length >= 6 && v.finalDrive > 2 && v.finalDrive < 5));
check('gear ratios fall monotonically', VEHICLE_SPECS.every((v) => v.gears.every((g, i) => i === 0 || g < v.gears[i - 1])));
check('gearbox picks a higher gear with speed', gearboxFor(SPEC_BY_ID.stingray, 10).gear < gearboxFor(SPEC_BY_ID.stingray, 55).gear);
check('gearbox rpm stays in range', (() => {
  for (const v of VEHICLE_SPECS) for (const sp of [0, 5, 20, 50, 80, 110]) {
    const g = gearboxFor(v, sp);
    if (g.rpm < v.idleRpm - 1 || g.rpm > v.redlineRpm + 1) return false;
  }
  return true;
})());
check('tyre grip is physical (1.1-1.5 mu)', VEHICLE_SPECS.every((v) => v.muTyre >= 1.1 && v.muTyre <= 1.5));
check('downforce and drag are non-negative', VEHICLE_SPECS.every((v) => v.dragK > 0 && v.downK >= 0));
check('every car has a wheel rig status', VEHICLE_SPECS.every((v) => v.wheelRig === 'rigged' || v.wheelRig === 'welded'));
check('only the corvette is rigged (assets checked)', VEHICLE_SPECS.filter((v) => v.wheelRig === 'rigged').map((v) => v.id).join() === 'stingray');

console.log(`\nphysics: ${failures === 0 ? 'ALL PASS' : `${failures} FAILED`} (${passes})`);
process.exit(failures === 0 ? 0 : 1);
