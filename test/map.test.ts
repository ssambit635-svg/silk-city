import * as THREE from 'three';
import { buildArena, groundHeight, collideCircle, PLAYER_SPAWN, GATES, PLATFORM } from '../src/game/map';
import { Player } from '../src/game/player';
import { ARENA_HALF } from '../src/game/config';
import { check, finish, approx } from './helpers';

const scene = new THREE.Scene();
const arena = buildArena(scene);

// ground profile
check('courtyard ground is 0', approx(groundHeight(0, 10), 0));
check('platform top is 0.55', approx(groundHeight(3, -18), PLATFORM.h));
check('steps mid ≈ half height', approx(groundHeight(0, -11.5), PLATFORM.h / 2, 0.05));
check('steps edge at courtyard ≈ 0', groundHeight(0, -10.01) < 0.06);
check('off-axis steps (x=5) stay ground', approx(groundHeight(5, -11.5), 0));

// arena data sanity
check('colliders populated', arena.boxes.length >= 8 && arena.circles.length >= 10,
  `boxes=${arena.boxes.length} circles=${arena.circles.length}`);
check('gates inside waypoints within walls', GATES.every((g) => Math.abs(g.insideX) < ARENA_HALF && Math.abs(g.insideZ) < ARENA_HALF));

// hall box blocks its interior
{
  const p = { x: 0, z: -19.5 }; // deep inside hall box
  collideCircle(p, 0.35, arena.boxes, arena.circles, true);
  const inside = p.x > -2.8 && p.x < 2.8 && p.z > -21.9 && p.z < -17.1;
  check('hall interior push-out', !inside, `pos=${p.x.toFixed(2)},${p.z.toFixed(2)}`);
}

// player movement: forward (north, toward shrine) + wall clamp
{
  const pl = new Player(PLAYER_SPAWN);
  const input = { forward: true, back: false, left: false, right: false, sprint: false, jump: false };
  const z0 = pl.pos.z;
  for (let i = 0; i < 60; i++) pl.update(1 / 60, input, arena.boxes, arena.circles);
  check('player walks north toward shrine', pl.pos.z < z0 - 3, `z ${z0.toFixed(1)} -> ${pl.pos.z.toFixed(1)}`);
  // sprint into the north wall area along x side: teleport near east wall, run east-facing (yaw such that forward=+x)
  pl.pos.set(26, 0, 10);
  pl.vel.set(0, 0, 0);
  // yaw=-PI/2 => forward (-sin, -cos) = (1, 0) east
  pl.yaw = -Math.PI / 2;
  for (let i = 0; i < 240; i++) pl.update(1 / 60, input, arena.boxes, arena.circles);
  check('player clamped inside east wall', pl.pos.x <= ARENA_HALF - 0.6 - 0.35 + 0.02, `x=${pl.pos.x.toFixed(2)}`);
}

// pillar collision: run at a pillar, stop at its surface
{
  const pl = new Player({ x: -3.4, z: 14 });
  pl.yaw = 0; // north toward pillar at (-3.4, 10) r=0.36
  const input = { forward: true, back: false, left: false, right: false, sprint: false, jump: false };
  for (let i = 0; i < 300; i++) pl.update(1 / 60, input, arena.boxes, arena.circles);
  const d = Math.hypot(pl.pos.x - -3.4, pl.pos.z - 10);
  check('pillar blocks player (no pass-through)', d >= 0.35 + 0.36 - 0.03, `dist=${d.toFixed(2)} z=${pl.pos.z.toFixed(2)}`);
}

// jump + land
{
  const pl = new Player(PLAYER_SPAWN);
  const up = { forward: false, back: false, left: false, right: false, sprint: false, jump: true };
  const idle = { ...up, jump: false };
  pl.update(1 / 60, up, arena.boxes, arena.circles);
  let maxY = pl.pos.y;
  for (let i = 0; i < 90; i++) {
    pl.update(1 / 60, idle, arena.boxes, arena.circles);
    maxY = Math.max(maxY, pl.pos.y);
  }
  check('jump rises then lands at ground 0', maxY > 0.35 && approx(pl.pos.y, 0, 0.02) && pl.grounded,
    `maxY=${maxY.toFixed(2)} y=${pl.pos.y.toFixed(2)}`);
}

finish('map');
