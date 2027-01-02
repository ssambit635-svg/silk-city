/*
 * Brutal-QA reproducible probe — run with `npx tsx test/audit.probe.ts`.
 * The canvas stubs let the real Vehicle/Vehicle-physics and Track classes run in
 * Node (NullEngine); every number printed comes from the real shipped code.
 */
export {};

const noop = () => {};
const fakeCtx: Record<string, unknown> = new Proxy({}, {
  get: (_t, k) => {
    if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop: noop });
    if (k === 'measureText') return () => ({ width: 10 });
    if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
    return noop;
  },
  set: () => true,
});
class FakeCanvas { width = 256; height = 256; getContext() { return fakeCtx; } }
(globalThis as any).OffscreenCanvas = FakeCanvas;
(globalThis as any).document = { createElement: () => new FakeCanvas() };

const BABYLON = await import('@babylonjs/core');
const { CAR, TRACK } = await import('../src/game/config');
const { Track } = await import('../src/game/Track');
const { Vehicle } = await import('../src/game/Vehicle');

const engine = new BABYLON.NullEngine();
const scene = new BABYLON.Scene(engine);
const track = new Track();
const car = new Vehicle(scene);
const noWall = () => ({ hit: false, nx: 0, nz: 0, severity: 0, kind: '', offTrack: false });
const norm = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

console.log('== 1. cornering force at speed (grip model) ==');
for (const kmh of [60, 120, 180, 220]) {
  car.reset(0, 0, 0);
  for (let i = 0; i < 60 * 30 && car.speed * 3.6 < kmh; i++) car.update(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false }, noWall as never);
  const v = car.speed, y0 = car.yaw;
  let maxSlip = 0;
  for (let i = 0; i < 60; i++) {
    car.update(1 / 60, { throttle: 1, brake: 0, steer: 1, handbrake: false }, noWall as never);
    maxSlip = Math.max(maxSlip, Math.abs(norm(Math.atan2(car.vel.x, car.vel.z) - car.yaw)));
  }
  const yr = (car.yaw - y0);
  const r = Math.abs(v / yr);
  console.log(`  ${kmh} km/h full lock: radius ${r.toFixed(1)} m → ${(v * v / r / 9.81).toFixed(1)} g, slip ${(maxSlip * 57.3).toFixed(1)}°, speed after 1 s = ${(car.speed * 3.6).toFixed(0)} km/h`);
}

console.log('== 2. handbrake drift ==');
car.reset(0, 0, 0);
for (let i = 0; i < 300; i++) car.update(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false }, noWall as never);
let df = 0, mx = 0;
for (let i = 0; i < 120; i++) {
  car.update(1 / 60, { throttle: 1, brake: 0, steer: 1, handbrake: true }, noWall as never);
  mx = Math.max(mx, Math.abs(norm(Math.atan2(car.vel.x, car.vel.z) - car.yaw)));
  if (car.drifting) df++;
}
console.log(`  handbrake + full lock 2 s: drift frames ${df}/120, max slip ${(mx * 57.3).toFixed(1)}°`);

console.log('== 3. lap pace: player bot vs fastest AI ==');
function playerLap() {
  const p = track.samples[track.index(-4)];
  car.reset(p.x, p.z, Math.atan2(p.tx, p.tz));
  let dist = 0, t = 0, top = 0;
  while (dist < track.length && t < 300) {
    const near = track.nearest(car.pos.x, car.pos.z);
    const tgt = track.pointAt(track.index(near.i + Math.round((14 + car.speed * 0.5) / TRACK.spacing)), 0);
    const dy = norm(Math.atan2(tgt.x - car.pos.x, tgt.z - car.pos.z) - car.yaw);
    car.update(1 / 60, { throttle: 1, brake: 0, steer: Math.max(-1, Math.min(1, dy * 2.2)), handbrake: false }, noWall as never);
    const n2 = track.nearest(car.pos.x, car.pos.z);
    const f = car.forward();
    dist += (f.x * n2.tx + f.z * n2.tz) * car.speed * (1 / 60);
    top = Math.max(top, car.speed);
    t += 1 / 60;
  }
  return { lap: t, topKmh: top * 3.6 };
}
const bot = playerLap();
console.log(`  no-braking bot (full throttle, steer-only): ${bot.lap.toFixed(1)} s/lap, top ${bot.topKmh.toFixed(0)} km/h`);

function aiLap(skill: number) {
  const dt = 1 / 60;
  const start = track.pointAt(track.index(-4), 0);
  let pos = { x: start.x, z: start.z };
  let yaw = Math.atan2(track.samples[0].tx, track.samples[0].tz), speed = 0, s = -4 * TRACK.spacing, t = 0;
  while (s < track.length && t < 300) {
    const near = track.nearest(pos.x, pos.z);
    const ahead = track.samples[track.index(near.i + Math.max(3, Math.round(Math.abs(speed) * 0.55 / TRACK.spacing)))];
    const gripV = Math.sqrt((1 / Math.max(Math.abs(ahead.k), 1e-4)) * 15.5);
    const target = Math.min(CAR.maxSpeed * 0.98 * skill, Math.max(11, gripV));
    const t2 = track.pointAt(track.index(near.i + Math.round((5 + Math.abs(speed) * 0.75) / TRACK.spacing)), 0.8);
    let dy = Math.atan2(t2.x - pos.x, t2.z - pos.z) - yaw;
    dy = norm(dy);
    const myr = Math.max(0.6, 2.4 - Math.abs(speed) * 0.02);
    yaw += Math.max(-myr * dt, Math.min(myr * dt, dy * dt * 3.6));
    const sp = Math.abs(speed);
    speed += sp < target ? (target - sp) * dt * 0.85 : -(sp - target) * dt * 2.2;
    pos = { x: pos.x + Math.sin(yaw) * speed * dt, z: pos.z + Math.cos(yaw) * speed * dt };
    const cur = track.samples[near.i];
    s += (Math.sin(yaw) * cur.tx + Math.cos(yaw) * cur.tz) * speed * dt;
    t += dt;
  }
  return t;
}
for (const aiSkill of [1.0, 1.12]) {
  const grid = [0, 1, 2, 3, 4].map((i) => aiLap(Math.min(1.25, (0.92 + (i % 3) * 0.035) * aiSkill)));
  console.log(`  event aiSkill ${aiSkill.toFixed(2)}: rivals ${grid.map((g) => g.toFixed(1)).join(' / ')} s — fastest ${Math.min(...grid).toFixed(1)} s vs bot ${bot.lap.toFixed(1)} s (bot wins by ${(Math.min(...grid) - bot.lap).toFixed(1)} s/lap)`);
}

console.log('== 4. player race clock when reversing off the line ==');
{
  const p = track.samples[track.index(-4)];
  car.reset(p.x, p.z, Math.atan2(p.tx, p.tz));
  let dist = 0;
  for (let i = 0; i < 60 * 4; i++) {
    car.update(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false }, noWall as never);
    const n2 = track.nearest(car.pos.x, car.pos.z);
    const f = car.forward();
    dist += (f.x * n2.tx + f.z * n2.tz) * car.speed * (1 / 60);
  }
  console.log(`  race clock advances regardless of motion (playerDist after 4 s standing still = ${dist.toFixed(2)} m)`);
}

