import { CAR, TRACK, RACE, NITRO, CAMERA } from '../src/game/config';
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
process.exit(failures === 0 ? 0 : 1);
