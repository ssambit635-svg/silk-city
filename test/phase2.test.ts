import * as THREE from 'three';
import { Bot, BotManager } from '../src/game/enemies';
import { buildArena, GATES } from '../src/game/map';
import { CORE, KINDS, blastDamage, bowDrawMul, rollDrop, waveConfig, BOMB } from '../src/game/config';
import { WeaponSystem, type FireContext, type ShotTarget } from '../src/game/weapons';
import { Economy } from '../src/game/economy';
import { Pickups } from '../src/game/pickups';
import { check, finish } from './helpers';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// ---- wave composition ----
{
  const w1 = waveConfig(1);
  check('wave1 all ashigaru x9', w1.kinds.ashigaru === 9 && w1.kinds.runner === 0 && w1.kinds.brute === 0 && w1.count === 9);
  const w2 = waveConfig(2);
  check('wave2 introduces runners', w2.kinds.runner > 0 && w2.kinds.brute === 0, JSON.stringify(w2.kinds));
  const w4 = waveConfig(4);
  check('wave4 introduces brute', w4.kinds.brute >= 1, JSON.stringify(w4.kinds));
  const w5 = waveConfig(5);
  const sum = w5.kinds.ashigaru + w5.kinds.runner + w5.kinds.brute + w5.kinds.duelist + w5.kinds.archer;
  check('wave5 composition sums to total', sum === w5.count && w5.count === 21, `sum=${sum} count=${w5.count}`);
}

// ---- spawn queue shape ----
{
  const q1 = BotManager.buildQueue(1);
  check('queue w1 length 9 all ashigaru', q1.length === 9 && q1.every((k) => k === 'ashigaru'));
  const q4 = BotManager.buildQueue(4);
  check('queue w4 has brute not first', q4.includes('brute') && q4[0] !== 'brute', q4.join(','));
  const q3 = BotManager.buildQueue(3);
  check('queue lengths match wave totals', q3.length === waveConfig(3).count);
}

// ---- mode assignment ----
{
  check('runner always hunts player', BotManager.assignMode('runner', 9, 0.1) === 'player');
  check('brute mostly targets core', BotManager.assignMode('brute', 4, 0.5) === 'core' && BotManager.assignMode('brute', 4, 0.9) === 'player');
  check('ashigaru core only from wave 3', BotManager.assignMode('ashigaru', 2, 0.1) === 'player' && BotManager.assignMode('ashigaru', 3, 0.2) === 'core');
}

// ---- kind stats + shot targets ----
{
  const brute = new Bot(GATES[0], 'brute', 420, 1.5, 26, 'player', 5);
  const runner = new Bot(GATES[0], 'runner', 45, 3.7, 8, 'player', 6);
  check('brute kind stats', KINDS.brute.hpMul === 4.2 && KINDS.brute.scale === 1.45 && brute.scale === 1.45);
  const bt = brute.shotTarget();
  check('brute hitboxes scaled up', (bt.headR ?? 0) > 0.35 && (bt.bodyR ?? 0) > 0.6, `headR=${bt.headR?.toFixed(2)} bodyR=${bt.bodyR?.toFixed(2)}`);
  const rt = runner.shotTarget();
  check('runner hitboxes scaled down', (rt.headR ?? 1) < 0.27);
  check('brute head centre higher (scaled)', bt.head.y > 2.2, `y=${bt.head.y.toFixed(2)}`);
}

// ---- knockback resist (brute shrugs off shoves) ----
{
  const scene = new THREE.Scene();
  const arena = buildArena(scene);
  const player = { pos: V(-30, 0, 0), alive: true };
  const mk = (kind: 'ashigaru' | 'brute') => {
    const b = new Bot(GATES[0], kind, 9999, 2.4, 12, 'player', 8);
    b.state = 'hunt';
    b.pos.set(0, 0, 0);
    scene.add(b.group);
    return b;
  };
  const ash = mk('ashigaru');
  const bru = mk('brute');
  ash.damage(1, V(4, 0, 0));
  bru.damage(1, V(4, 0, 0));
  for (let i = 0; i < 24; i++) {
    ash.update(1 / 60, player, [], arena.boxes, arena.circles, () => {}, () => {});
    bru.update(1 / 60, player, [], arena.boxes, arena.circles, () => {}, () => {});
  }
  check('brute displaced less by same knockback', bru.pos.x < ash.pos.x * 0.85,
    `ashigaru x=${ash.pos.x.toFixed(2)} brute x=${bru.pos.x.toFixed(2)}`);
}

// ---- core-mode bot strikes the bell, ignores far player ----
{
  const scene = new THREE.Scene();
  const arena = buildArena(scene);
  const bot = new Bot(GATES[0], 'ashigaru', 100, 2.6, 12, 'core', 9);
  bot.state = 'hunt';
  bot.pos.set(0, 0, -6);
  scene.add(bot.group);
  const player = { pos: V(20, 0, 20), alive: true };
  let coreHits = 0, playerHits = 0;
  for (let i = 0; i < 60 * 10 && coreHits === 0; i++) {
    bot.update(1 / 60, player, [], arena.boxes, arena.circles,
      () => { playerHits++; }, () => { coreHits++; });
  }
  check('core-mode bot reaches bell and strikes it', coreHits >= 1, `coreHits=${coreHits} pos=${bot.pos.x.toFixed(1)},${bot.pos.z.toFixed(1)}`);
  check('core-mode bot never hit the player', playerHits === 0);
  check('core target point on platform approach', CORE.targetZ < -13 && CORE.targetZ > -24);
}

// ---- player-mode bot does NOT hit the core ----
{
  const scene = new THREE.Scene();
  const arena = buildArena(scene);
  const bot = new Bot(GATES[0], 'ashigaru', 100, 2.6, 12, 'player', 10);
  bot.state = 'hunt';
  bot.pos.set(0, 0, -13.5); // right at the bell point, but hunting the player far away
  scene.add(bot.group);
  const player = { pos: V(20, 0, 20), alive: true };
  let coreHits = 0;
  for (let i = 0; i < 60 * 2; i++) {
    bot.update(1 / 60, player, [], arena.boxes, arena.circles, () => {}, () => { coreHits++; });
  }
  check('player-mode bot leaves the bell alone', coreHits === 0);
}

// ---- bow draw curve + weapon integration ----
{
  check('bowDrawMul endpoints', bowDrawMul(0) === 0.45 && bowDrawMul(1) === 1 && bowDrawMul(0.5) > 0.7);
  const cam = new THREE.PerspectiveCamera(74, 1, 0.1, 100);
  const ws = new WeaponSystem(cam);
  const dummy: ShotTarget = { id: 77, head: V(0, 1.66, -6), body: V(0, 1.05, -6), alive: true };
  let capturedMul = -1;
  let capturedId = -1;
  const mkCtx = (): FireContext => ({
    eye: V(0, 1.62, 0),
    dir: V(0, 1.05, -6).sub(V(0, 1.62, 0)).normalize(),
    targets: [dummy],
    walls: [],
    muzzleWorld: V(0.3, 1.5, -1),
    onBotHit: (id, _hs, _pt, _knock, mul) => { capturedId = id; capturedMul = mul; },
    onWallHit: () => {},
    onShootSound: () => {},
    onDryFire: () => {},
    tracer: () => {},
  });
  // quick tap shot: weak (0.45x)
  capturedMul = -1;
  ws.tryFire(mkCtx());
  check('bow quick-tap is weak shot', capturedId === 77 && capturedMul === 0.45, `mul=${capturedMul}`);
  // full draw: cooldown must clear first
  ws.update(1, { moving: false, speedNorm: 0, lookDX: 0, lookDY: 0 });
  ws.beginDraw();
  ws.update(0.6, { moving: false, speedNorm: 0, lookDX: 0, lookDY: 0 });
  check('draw charge reaches 1', ws.drawCharge === 1);
  capturedMul = -1;
  ws.releaseDraw(mkCtx());
  check('full-draw release is full damage', capturedId === 77 && capturedMul === 1, `mul=${capturedMul}`);
  check('charge consumed after shot', ws.drawCharge === 0);
}

// ---- blast falloff ----
{
  check('blast centre max', blastDamage(0) === BOMB.maxDamage);
  check('blast edge zero', blastDamage(BOMB.radius) === 0 && blastDamage(BOMB.radius + 3) === 0);
  const mid = blastDamage(BOMB.radius / 2);
  check('blast mid substantial', mid > 70 && mid < BOMB.maxDamage, `mid=${mid}`);
}

// ---- drop rolls ----
{
  check('brute always drops health', rollDrop(() => 0.99, true) === 'health');
  check('low roll health', rollDrop(() => 0.01, false) === 'health');
  check('mid roll ammo', rollDrop(() => 0.06, false) === 'ammo');
  check('high roll nothing', rollDrop(() => 0.5, false) === null);
}

// ---- economy bombs ----
{
  const e = new Economy();
  check('bomb denied when poor', e.buyBomb() === false && e.bombs === 0);
  e.points = 1000;
  check('bomb bought (300)', e.buyBomb() === true && e.bombs === 1 && e.points === 700);
  e.buyBomb(); e.buyBomb();
  check('bomb carry caps at 3', e.bombs === 3 && e.buyBomb() === false);
  check('useBomb decrements', e.useBomb() === true && e.bombs === 2);
  const prompt = e.shopPrompt(80, 100);
  check('shop prompt mentions bomb', prompt.includes('Bomb'));
}

// ---- pickups collect on walk-over ----
{
  const scene = new THREE.Scene();
  const pickups = new Pickups(scene);
  const at = V(5, 0, 5);
  pickups.spawn('health', at);
  let got: string | null = null;
  pickups.update(0.016, V(20, 0, 20), (k) => { got = k; });
  check('far player does not collect', got === null);
  pickups.update(0.016, V(5.3, 0, 5.2), (k) => { got = k; });
  check('walk-over collects health pickup', got === 'health');
}

finish('phase2');
