import * as BABYLON from '@babylonjs/core';
import { CAR, TRACK, RACE, NITRO, CAMERA } from '../src/game/config';
import { CinematicCamera } from '../src/game/Cameras';
import { physicsMods, PARTS, SLOTS, partOption } from '../src/game/Customisation';
import { migrate, DEFAULT_CUSTOM, type Customisation } from '../src/game/Save';
import { DEALERSHIP, EVENTS } from '../src/game/Catalog';
import { SHOWROOM_PRESETS } from '../src/game/Showroom';
import { Track } from '../src/game/Track';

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


console.log(`\nphysics: ${failures === 0 ? 'ALL PASS' : `${failures} FAILED`} (${passes})`);
process.exit(failures === 0 ? 0 : 1);
