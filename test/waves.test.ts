import * as THREE from 'three';
import { BotManager, Bot } from '../src/game/enemies';
import { buildArena, GATES } from '../src/game/map';
import { waveConfig, WAVE } from '../src/game/config';
import { check, finish } from './helpers';

// wave formulas
{
  const w1 = waveConfig(1);
  const w5 = waveConfig(5);
  check('wave1: 9 bots, 100hp', w1.count === 9 && w1.hp === 100, `count=${w1.count}`);
  check('wave5 scales up', w5.count === 21 && w5.hp === 188 && w5.speed > w1.speed);
  check('speed caps at 3.4', waveConfig(50).speed === 3.4);
}

// enter -> hunt transition through gate
{
  const scene = new THREE.Scene();
  const arena = buildArena(scene);
  const bot = new Bot(GATES[0], 'ashigaru', 100, 3.2, 12, 'player', 42);
  scene.add(bot.group);
  const player = { pos: new THREE.Vector3(GATES[0].insideX, 0, GATES[0].insideZ), alive: true };
  let guard = 0;
  while (bot.state === 'enter' && guard++ < 60 * 20) {
    bot.update(1 / 60, player, [], arena.boxes, arena.circles, () => {}, () => {});
  }
  check('bot enters gate then hunts/attacks', bot.state === 'hunt' || bot.state === 'windup', `state=${bot.state} after ${(guard / 60).toFixed(1)}s`);
  check('bot passed through gate gap (inside walls)', Math.abs(bot.pos.x) < 28 && Math.abs(bot.pos.z) < 28,
    `pos=${bot.pos.x.toFixed(1)},${bot.pos.z.toFixed(1)}`);
}

// bot attacks player in range
{
  const scene = new THREE.Scene();
  const arena = buildArena(scene);
  const bot = new Bot(GATES[0], 'ashigaru', 100, 3.2, 12, 'player', 43);
  scene.add(bot.group);
  bot.state = 'hunt';
  bot.pos.set(0, 0, 0);
  const player = { pos: new THREE.Vector3(1.2, 0, 0), alive: true };
  let hits = 0;
  for (let i = 0; i < 60 * 6 && hits === 0; i++) {
    bot.update(1 / 60, player, [], arena.boxes, arena.circles, () => { hits++; }, () => {});
  }
  check('bot spear strike damages player in range', hits >= 1, `hits=${hits}`);
}

// separation: two bots converge then push apart
{
  const scene = new THREE.Scene();
  const arena = buildArena(scene);
  const a = new Bot(GATES[0], 'ashigaru', 100, 2.6, 12, 'player', 44);
  const b = new Bot(GATES[1], 'ashigaru', 100, 2.6, 12, 'player', 45);
  scene.add(a.group, b.group);
  a.pos.set(-0.5, 0, 0); b.pos.set(0.5, 0, 0);
  a.state = 'hunt'; b.state = 'hunt';
  const player = { pos: new THREE.Vector3(0, 0, 0.4), alive: true }; // between them-ish
  for (let i = 0; i < 60 * 2; i++) {
    a.update(1 / 60, player, [a, b], arena.boxes, arena.circles, () => {}, () => {});
    b.update(1 / 60, player, [a, b], arena.boxes, arena.circles, () => {}, () => {});
  }
  const d = Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
  check('pack separation keeps bots apart', d > 0.55, `dist=${d.toFixed(2)}`);
}

// manager: full wave lifecycle with auto-kill
{
  const scene = new THREE.Scene();
  const arena = buildArena(scene);
  const mgr = new BotManager(scene, GATES);
  const player = { pos: new THREE.Vector3(0, 0, 18), alive: true };
  let clearedWave = -1;
  let maxAliveSeen = 0;
  mgr.onWaveCleared = (w) => { clearedWave = w; };
  mgr.startWave(1);
  const total = waveConfig(1).count;
  let spawned = 0;
  for (let t = 0; t < 120 && clearedWave < 0; t += 1 / 60) {
    mgr.update(1 / 60, player, arena.boxes, arena.circles, () => {}, () => {});
    maxAliveSeen = Math.max(maxAliveSeen, mgr.aliveCount);
    for (const b of mgr.bots) {
      if (b.state === 'enter' || b.state === 'hunt') {
        spawned = Math.max(spawned, mgr.bots.length);
        b.damage(99999); // test-harness insta-kill
      }
    }
    mgr.update(1 / 60, player, arena.boxes, arena.circles, () => {}, () => {});
  }
  check('wave 1 cleared callback fired', clearedWave === 1);
  check('concurrent alive never exceeded cap', maxAliveSeen <= WAVE.maxAlive, `max=${maxAliveSeen}`);
  check('all wave bots eventually spawned', spawned > 0 && mgr.remaining === 0, `botsSeen=${spawned} expected=${total}`);
}

finish('waves');
