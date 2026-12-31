import * as THREE from 'three';
import { Bot, BotManager } from '../src/game/enemies';
import { buildArena, GATES, type Box } from '../src/game/map';
import { KINDS, bowArrowSpeed, limbBendRad, waveConfig } from '../src/game/config';
import { WeaponSystem, type FireContext, type ShotTarget } from '../src/game/weapons';
import { ArrowManager, stepArrows, type ArrowEvents, type ArrowState } from '../src/game/arrows';
import { check, finish } from './helpers';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const DT = 1 / 60;

// ---- wave composition v3 ----
{
  const w1 = waveConfig(1), w2 = waveConfig(2), w3 = waveConfig(3), w4 = waveConfig(4), w5 = waveConfig(5);
  check('wave1 only ashigaru', w1.kinds.ashigaru === w1.count && w1.kinds.duelist === 0 && w1.kinds.archer === 0);
  check('wave2 runners, no duelists/archers', w2.kinds.runner > 0 && w2.kinds.duelist === 0 && w2.kinds.archer === 0);
  check('wave3 introduces duelists', w3.kinds.duelist >= 1, JSON.stringify(w3.kinds));
  check('wave4 still no archers', w4.kinds.archer === 0, JSON.stringify(w4.kinds));
  check('wave5 introduces archers', w5.kinds.archer >= 1 && w5.kinds.duelist >= 1, JSON.stringify(w5.kinds));
  let sumsOk = true;
  for (let w = 1; w <= 12; w++) {
    const c = waveConfig(w);
    const sum = c.kinds.ashigaru + c.kinds.runner + c.kinds.brute + c.kinds.duelist + c.kinds.archer;
    if (sum !== c.count || c.kinds.ashigaru < 3) sumsOk = false;
  }
  check('waves 1-12 kind counts sum to total (ashigaru >= 3)', sumsOk);
}

// ---- kind stats ----
{
  check('duelist faster windup than ashigaru', KINDS.duelist.windup < KINDS.ashigaru.windup);
  check('duelist hits harder', KINDS.duelist.dmgMul > KINDS.ashigaru.dmgMul);
  check('archer is ranged + fragile', KINDS.archer.attackRange >= 15 && KINDS.archer.hpMul < 1);
}

// ---- spawn queue: exact per-kind counts ----
{
  let ok = true;
  let info = '';
  for (let w = 1; w <= 8; w++) {
    const cfg = waveConfig(w);
    const q = BotManager.buildQueue(w);
    const cnt = (k: string) => q.filter((x) => x === k).length;
    const match =
      q.length === cfg.count &&
      cnt('ashigaru') === cfg.kinds.ashigaru &&
      cnt('runner') === cfg.kinds.runner &&
      cnt('duelist') === cfg.kinds.duelist &&
      cnt('archer') === cfg.kinds.archer &&
      cnt('brute') === cfg.kinds.brute;
    if (!match) { ok = false; info = `wave ${w}: q=${q.length} ${q.join(',')}`; }
  }
  check('buildQueue matches composition waves 1-8', ok, info);
}

// ---- mode assignment ----
{
  check('archer always hunts player', [0, 0.5, 0.99].every((r) => BotManager.assignMode('archer', 9, r) === 'player'));
  check('duelist core-capable from wave 3',
    BotManager.assignMode('duelist', 3, 0.2) === 'core' &&
    BotManager.assignMode('duelist', 3, 0.9) === 'player' &&
    BotManager.assignMode('duelist', 2, 0.1) === 'player');
}

// ---- bow projectile curves ----
{
  check('bowArrowSpeed endpoints', bowArrowSpeed(0) === 16 && bowArrowSpeed(1) === 42);
  check('bowArrowSpeed monotonic', bowArrowSpeed(0.5) > bowArrowSpeed(0.25) && bowArrowSpeed(0.5) < bowArrowSpeed(0.75));
  check('limbBendRad endpoints', limbBendRad(0) === 0 && Math.abs(limbBendRad(1) - 0.9) < 1e-9);
  check('limbBendRad mid between', limbBendRad(0.5) > 0 && limbBendRad(0.5) < 0.9);
}

// ---- duelist: damages player and lunges through the strike ----
{
  const scene = new THREE.Scene();
  const arena = buildArena(scene);
  const bot = new Bot(GATES[0], 'duelist', 110, 3.0, 16, 'player', 21);
  bot.state = 'hunt';
  bot.pos.set(0, 0, 0);
  scene.add(bot.group);
  const player = { pos: V(1.6, 0, 0), alive: true };
  let hits = 0;
  let xAtHit = -999;
  for (let i = 0; i < 60 * 4 && hits === 0; i++) {
    bot.update(DT, player, [], arena.boxes, arena.circles,
      () => { hits++; xAtHit = bot.pos.x; }, () => {});
  }
  check('duelist strikes the player', hits >= 1, `hits=${hits}`);
  let xAfter = bot.pos.x;
  for (let i = 0; i < 8; i++) {
    bot.update(DT, player, [], arena.boxes, arena.circles, () => {}, () => {});
    xAfter = bot.pos.x;
  }
  check('duelist lunges forward on strike', xAfter > xAtHit + 0.04, `xAtHit=${xAtHit.toFixed(2)} xAfter=${xAfter.toFixed(2)}`);
}

// ---- archer: keeps standoff and looses arrows at the player ----
{
  const scene = new THREE.Scene();
  const arena = buildArena(scene);
  const bot = new Bot(GATES[0], 'archer', 80, 2.0, 10, 'player', 22);
  bot.state = 'hunt';
  bot.pos.set(0, 0, 0);
  scene.add(bot.group);
  const player = { pos: V(12, 0, 0), alive: true };
  const shots: { from: THREE.Vector3; dir: THREE.Vector3 }[] = [];
  for (let i = 0; i < 60 * 7 && shots.length === 0; i++) {
    bot.update(DT, player, [], arena.boxes, arena.circles, () => {}, () => {},
      (from, dir) => shots.push({ from: from.clone(), dir: dir.clone() }));
  }
  check('archer looses an arrow', shots.length >= 1, `shots=${shots.length}`);
  if (shots.length > 0) {
    const toPlayer = V(12, 0, 0).sub(shots[0].from).setY(0).normalize();
    check('archer arrow aims at player', shots[0].dir.clone().setY(0).normalize().dot(toPlayer) > 0.85,
      `dot=${shots[0].dir.clone().setY(0).normalize().dot(toPlayer).toFixed(2)}`);
    check('archer arrow leaves from bow height', shots[0].from.y > 1.1 && shots[0].from.y < 1.8, `from.y=${shots[0].from.y.toFixed(2)}`);
  }
  const dNow = Math.hypot(player.pos.x - bot.pos.x, player.pos.z - bot.pos.z);
  check('archer holds standoff (does not charge in)', dNow > 6, `dist=${dNow.toFixed(1)}`);
}

// ---- physical arrows: gravity, ground stick, wall stick ----
const mkArrow = (pos: THREE.Vector3, vel: THREE.Vector3, friendly = true): ArrowState => ({
  pos: pos.clone(), vel: vel.clone(), alive: true, stuckT: 0,
  friendly, dmgMul: 1, damageAmt: 12, fromPos: pos.clone(),
});
const mkEvents = () => {
  const rec = { botHits: [] as { id: number; hs: boolean }[], wallHits: 0, playerHits: 0 };
  const events: ArrowEvents = {
    onBotHit: (_a, id, hs) => rec.botHits.push({ id, hs }),
    onWallHit: () => { rec.wallHits++; },
    onPlayerHit: () => { rec.playerHits++; },
  };
  return { rec, events };
};
{
  const a = mkArrow(V(0, 1.5, 0), V(20, 0, 0));
  const { events } = mkEvents();
  const arr = [a];
  for (let i = 0; i < 24; i++) stepArrows(arr, DT, [], [], null, events); // 0.4s
  check('arrow arcs under gravity', a.alive && a.pos.y < 1.1 && a.pos.y > 0.3 && a.pos.x > 6,
    `pos=${a.pos.x.toFixed(1)},${a.pos.y.toFixed(2)}`);
  for (let i = 0; i < 120 && a.alive; i++) stepArrows(arr, DT, [], [], null, events);
  check('arrow sticks in the ground', !a.alive && a.stuckT > 0 && a.pos.y <= 0.03, `stuckT=${a.stuckT.toFixed(2)}`);
}
{
  const wall: Box = { minX: 4.5, maxX: 5.5, minZ: -2, maxZ: 2, topY: 3 };
  const a = mkArrow(V(0, 1.5, 0), V(20, 0, 0));
  const { rec, events } = mkEvents();
  const arr = [a];
  for (let i = 0; i < 60 && a.alive; i++) stepArrows(arr, DT, [], [wall], null, events);
  check('arrow sticks in wall', !a.alive && rec.wallHits === 1 && a.pos.x < 5.5 && a.pos.x > 4.2,
    `x=${a.pos.x.toFixed(2)} wallHits=${rec.wallHits}`);
}

// ---- physical arrows: bot hits (headshot + body) ----
{
  const target: ShotTarget = { id: 42, head: V(5, 1.66, 0), body: V(5, 1.05, 0), alive: true };
  const body = mkArrow(V(0, 1.05, 0), V(25, 0, 0));
  const b = mkEvents();
  const arr = [body];
  for (let i = 0; i < 60 && !b.rec.botHits.length; i++) stepArrows(arr, DT, [target], [], null, b.events);
  check('arrow body-hit registers', b.rec.botHits.length === 1 && b.rec.botHits[0].id === 42 && b.rec.botHits[0].hs === false,
    JSON.stringify(b.rec.botHits));

  const head = mkArrow(V(0, 1.66, 0), V(25, 0, 0));
  const h = mkEvents();
  const arr2 = [head];
  for (let i = 0; i < 60 && !h.rec.botHits.length; i++) stepArrows(arr2, DT, [target], [], null, h.events);
  check('arrow headshot registers', h.rec.botHits.length === 1 && h.rec.botHits[0].hs === true,
    JSON.stringify(h.rec.botHits));
}

// ---- physical arrows: enemy arrow hits player capsule; friendly ignores it ----
{
  const capsule = { x: 5, z: 0, y0: 0.25, y1: 1.65, r: 0.42 };
  const enemy = mkArrow(V(0, 1.2, 0), V(20, 0, 0), false);
  const e = mkEvents();
  const arr = [enemy];
  for (let i = 0; i < 60 && e.rec.playerHits === 0; i++) stepArrows(arr, DT, [], [], capsule, e.events);
  check('enemy arrow hits player capsule', e.rec.playerHits === 1);

  const friendly = mkArrow(V(0, 1.2, 0), V(20, 0, 0), true);
  const f = mkEvents();
  const arr2 = [friendly];
  for (let i = 0; i < 60; i++) stepArrows(arr2, DT, [], [], capsule, f.events);
  check('friendly arrow ignores player capsule', f.rec.playerHits === 0);
}

// ---- WeaponSystem: bow looses a projectile when onArrowFire is provided ----
{
  const cam = new THREE.PerspectiveCamera(74, 1, 0.1, 100);
  const ws = new WeaponSystem(cam);
  let speed = -1, mul = -1, fires = 0, hitscanHits = 0;
  const mkCtx = (): FireContext => ({
    eye: V(0, 1.62, 0),
    dir: V(0, 0, -1),
    targets: [],
    walls: [],
    muzzleWorld: V(0.3, 1.5, -1),
    onBotHit: () => { hitscanHits++; },
    onWallHit: () => {},
    onShootSound: () => {},
    onDryFire: () => {},
    tracer: () => {},
    onArrowFire: (_from, _dir, s, m) => { fires++; speed = s; mul = m; },
  });
  // quick tap: slow lobbed arrow, 0.45x damage
  ws.tryFire(mkCtx());
  check('quick-tap looses weak projectile', fires === 1 && speed === 16 && mul === 0.45 && hitscanHits === 0,
    `speed=${speed} mul=${mul} hitscan=${hitscanHits}`);

  // full draw: fast arrow, full damage
  ws.update(1, { moving: false, speedNorm: 0, lookDX: 0, lookDY: 0 });
  ws.beginDraw();
  ws.update(0.6, { moving: false, speedNorm: 0, lookDX: 0, lookDY: 0 });
  fires = 0; speed = -1; mul = -1;
  ws.releaseDraw(mkCtx());
  check('full-draw looses fast full-damage projectile', fires === 1 && speed === 42 && mul === 1 && hitscanHits === 0,
    `speed=${speed} mul=${mul}`);
}

// ---- ArrowManager smoke: spawn, fly, clear (headless scene) ----
{
  const scene = new THREE.Scene();
  const mgr = new ArrowManager(scene);
  const dummy: ShotTarget = { id: 1, head: V(0, 1.66, -6), body: V(0, 1.05, -6), alive: true };
  mgr.firePlayer(V(0, 1.5, 0), V(0, 0, -1), 30, 1);
  let hitCount = 0;
  const events: ArrowEvents = {
    onBotHit: () => { hitCount++; },
    onWallHit: () => {},
    onPlayerHit: () => {},
  };
  for (let i = 0; i < 60; i++) mgr.update(DT, [dummy], [], null, events);
  check('ArrowManager flies arrow into bot', hitCount > 0);
  mgr.clear(); // must not throw
  check('ArrowManager clear runs', true);
}

finish('phase3');
