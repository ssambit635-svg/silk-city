import * as THREE from 'three';
import { raySphere, rayBox, computeShot, katanaTargets, WEAPONS, WeaponSystem, type ShotTarget, type FireContext } from '../src/game/weapons';
import { Bot } from '../src/game/enemies';
import { GATES } from '../src/game/map';
import { check, finish } from './helpers';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const eye = V(0, 1.62, 0);
const north = V(0, 0, -1);

function targetAt(x: number, z: number): ShotTarget {
  return { id: 1, head: V(x, 1.66, z), body: V(x, 1.05, z), alive: true };
}

// ray-sphere
check('raySphere centre hit', raySphere(eye, north, V(0, 1.62, -6), 0.4) > 5.5);
check('raySphere lateral miss', raySphere(eye, north, V(2, 1.62, -6), 0.4) === -1);
check('raySphere behind miss', raySphere(eye, north, V(0, 1.62, 6), 0.4) === -1);

// ray-box
const wall = { minX: -2, maxX: 2, minZ: -5, maxZ: -4.6, topY: 3.4 };
check('rayBox front hit', rayBox(eye, north, wall) > 4.4 && rayBox(eye, north, wall) < 4.7);
check('rayBox above top misses', rayBox(V(0, 5, 0), north, wall) === -1);
check('rayBox side miss', rayBox(V(3, 1.6, 0), north, wall) === -1);

// computeShot headshot vs body
{
  const t = [targetAt(0, -6)];
  const toHead = V(0, 1.66, -6).sub(eye).normalize();
  const rHead = computeShot(eye, toHead, t, []);
  check('headshot classified', rHead.kind === 'bot' && rHead.headshot, `kind=${rHead.kind}`);
  const toBody = V(0, 1.05, -6).sub(eye).normalize();
  const rBody = computeShot(eye, toBody, t, []);
  check('body shot classified', rBody.kind === 'bot' && !rBody.headshot);
  // wall in front occludes the bot
  const rWall = computeShot(eye, toBody, t, [wall]);
  check('wall occludes bot behind it', rWall.kind === 'wall');
  // nothing there
  const rNone = computeShot(eye, V(0, 1, 0).normalize(), t, []);
  check('sky shot misses everything', rNone.kind === 'none');
}

// katana arc
{
  const inFront = targetAt(0.6, -1.2);
  const behind = targetAt(0, 1.2);
  const far = targetAt(0, -4);
  const hits = katanaTargets(eye, north, [inFront, behind, far]);
  check('katana hits only in-arc in-range target', hits.length === 1 && hits[0] === inFront);
}

// bot damage/death + Game-side damage math replica
{
  const bot = new Bot(GATES[0], 'ashigaru', 100, 2.4, 12, 'player', 7);
  const bodyDmg = WEAPONS.bow.damage;
  const died1 = bot.damage(bodyDmg); // 110 > 100
  check('bow body shot kills wave-1 bot', died1 && !bot.alive);
  const bot2 = new Bot(GATES[0], 'ashigaru', 250, 2.4, 12, 'player', 8);
  const headDmg = WEAPONS.rifle.damage * WEAPONS.rifle.headshotMul; // 286
  const died2 = bot2.damage(headDmg, V(0, 0, -1));
  check('rifle headshot kills 250hp bot', died2);
  const bot3 = new Bot(GATES[0], 'ashigaru', 300, 2.4, 12, 'player', 9);
  check('rifle headshot does NOT kill 300hp bot', !bot3.damage(headDmg) && bot3.hp === 300 - Math.round(headDmg) || bot3.hp === 300 - headDmg);
}

// WeaponSystem firing state machine (headless camera rig)
{
  const cam = new THREE.PerspectiveCamera(74, 1, 0.1, 100);
  const ws = new WeaponSystem(cam);
  let reserve = 32;
  ws.getReserve = () => reserve;
  ws.setReserve = (n) => { reserve = n; };
  let sounds = 0;
  const mkCtx = (targets: ShotTarget[]): FireContext => ({
    eye: eye.clone(),
    dir: north.clone(),
    targets,
    walls: [],
    muzzleWorld: V(0.3, 1.5, -1),
    onBotHit: () => {},
    onWallHit: () => {},
    onShootSound: () => { sounds++; },
    onDryFire: () => {},
    tracer: () => {},
  });

  // bow: fires once, cooldown blocks immediate refire
  check('bow fires', ws.tryFire(mkCtx([])) === true && sounds === 1);
  check('bow cooldown blocks refire', ws.tryFire(mkCtx([])) === false);
  ws.update(1, { moving: false, speedNorm: 0, lookDX: 0, lookDY: 0 }); // burn 1s

  // rifle: needs ownership switch (system-level; Game gates it) — direct switch for test
  ws.switchTo('rifle');
  ws.magAmmo.rifle = 2;
  ws.update(1, { moving: false, speedNorm: 0, lookDX: 0, lookDY: 0 });
  check('rifle shot 1', ws.tryFire(mkCtx([])) === true && ws.magAmmo.rifle === 1);
  ws.update(1, { moving: false, speedNorm: 0, lookDX: 0, lookDY: 0 });
  check('rifle shot 2 empties mag + auto reload starts', ws.tryFire(mkCtx([])) === true && ws.magAmmo.rifle === 0 && ws.reloadingNow);
  ws.update(2, { moving: false, speedNorm: 0, lookDX: 0, lookDY: 0 }); // finish reload
  check('reload refills mag to full from reserve', ws.magAmmo.rifle === 8 && reserve === 24,
    `mag=${ws.magAmmo.rifle} reserve=${reserve}`);
}

finish('combat');
