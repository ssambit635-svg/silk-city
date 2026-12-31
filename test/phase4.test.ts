import * as THREE from 'three';
import { KATANA_SWINGS, WeaponSystem, katanaTargets, type FireContext, type KatanaSwingKind, type ShotTarget } from '../src/game/weapons';
import { waveConfig } from '../src/game/config';
import { check, finish } from './helpers';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const OPTS = { moving: false, speedNorm: 0, lookDX: 0, lookDY: 0 };

function mkKatana() {
  const cam = new THREE.PerspectiveCamera(74, 1, 0.1, 100);
  const ws = new WeaponSystem(cam);
  ws.current = 'katana';
  const kinds: KatanaSwingKind[] = [];
  const ctx: FireContext = {
    eye: V(0, 1.62, 0),
    dir: V(0, 0, -1),
    targets: [],
    walls: [],
    muzzleWorld: V(0, 1.4, -1),
    onBotHit: () => {},
    onWallHit: () => {},
    onShootSound: () => {},
    onDryFire: () => {},
    tracer: () => {},
    onKatanaSwing: (k) => kinds.push(k),
  };
  const step = (s: number) => {
    const n = Math.round(s * 60);
    for (let i = 0; i < n; i++) ws.update(1 / 60, OPTS);
  };
  return { ws, kinds, ctx, step };
}

// ---- swing table + min-two-hits damage model ----
{
  const all = Object.values(KATANA_SWINGS);
  check('all swings have sane timing', all.every((d) => d.duration > 0 && d.hitT > 0 && d.hitT < 1));
  check('damage ladder light < finisher < heavy < spin',
    KATANA_SWINGS.light1.damage < KATANA_SWINGS.finisher.damage &&
    KATANA_SWINGS.heavy.damage > KATANA_SWINGS.finisher.damage &&
    KATANA_SWINGS.spin.damage > KATANA_SWINGS.heavy.damage);
  const w1Hp = waveConfig(1).hp; // ashigaru base 100
  check('ashigaru takes exactly 2 light hits (wave 1)',
    Math.ceil(w1Hp / KATANA_SWINGS.light1.damage) === 2, `hp=${w1Hp} dmg=${KATANA_SWINGS.light1.damage}`);
  check('spin is full 360', KATANA_SWINGS.spin.minDot === -1);
}

// ---- tap = 3-hit combo chain, then resets ----
{
  const { ws, kinds, ctx, step } = mkKatana();
  const tap = () => { ws.katanaPress(); ws.katanaRelease(ctx); };
  tap(); step(0.5);
  tap(); step(0.5);
  tap(); step(0.6);
  tap(); step(0.5);
  check('combo chain light1-light2-finisher-light1', kinds.join(',') === 'light1,light2,finisher,light1', kinds.join(','));
}

// ---- blade-pass timing: no hit before the window, exactly one inside ----
{
  const { ws, ctx, step } = mkKatana();
  ws.katanaPress();
  ws.katanaRelease(ctx); // light1, duration .30, hitT .38 -> pass at .114s
  check('no hit at swing start', ws.consumeSwingHit() === null);
  step(0.06);
  check('no hit before blade pass', ws.consumeSwingHit() === null);
  step(0.08); // t=0.14s > 0.114s
  check('hit lands at blade pass', ws.consumeSwingHit() === 'light1');
  check('hit fires only once', ws.consumeSwingHit() === null);
}

// ---- hold = heavy, full charge = spin ----
{
  const { ws, kinds, ctx, step } = mkKatana();
  ws.katanaPress();
  step(0.35); // past 0.20 heavy threshold, below 0.65 spin
  check('partial hold is not full charge', ws.katanaCharged === false);
  ws.katanaRelease(ctx);
  step(0.7);
  ws.katanaPress();
  step(0.5);
  check('charge builds with hold time', ws.katanaCharged === false, 'at 0.5s hold');
  step(0.25); // hold 0.75s -> charge 1
  check('full charge at 0.65s+ hold', ws.katanaCharged === true);
  ws.katanaRelease(ctx);
  check('hold-release picks heavy then spin', kinds.join(',') === 'heavy,spin', kinds.join(','));
}

// ---- combo expires after the window ----
{
  const { ws, kinds, ctx, step } = mkKatana();
  ws.katanaPress(); ws.katanaRelease(ctx); // light1
  step(0.4); // swing done
  step(1.2); // idle past combo window
  kinds.length = 0;
  ws.katanaPress(); ws.katanaRelease(ctx);
  check('combo resets after window', kinds[0] === 'light1', kinds.join(','));
}

// ---- tryFire tap path (compat) + swing lockout ----
{
  const { ws, kinds, ctx, step } = mkKatana();
  const first = ws.tryFire(ctx);
  const second = ws.tryFire(ctx); // mid-swing: refused
  check('tryFire starts light1, refuses mid-swing', first === true && second === false && kinds[0] === 'light1');
  step(0.5);
  check('tryFire works again after swing', ws.tryFire(ctx) === true);
}

// ---- spin arc hits behind; light arc does not ----
{
  const eye = V(0, 1.5, 0);
  const dir = V(0, 0, -1);
  const behind: ShotTarget = { id: 9, head: V(0, 1.66, 2), body: V(0, 1.1, 2), alive: true };
  const lightHits = katanaTargets(eye, dir, [behind], KATANA_SWINGS.light1.range, KATANA_SWINGS.light1.minDot);
  const spinHits = katanaTargets(eye, dir, [behind], KATANA_SWINGS.spin.range, KATANA_SWINGS.spin.minDot);
  check('light arc misses behind', lightHits.length === 0);
  check('spin hits all around', spinHits.length === 1);
}

// ---- trail smoke: swing with per-frame updates must not throw ----
{
  const { ws, ctx } = mkKatana();
  ws.katanaPress();
  ws.katanaRelease(ctx);
  let threw = false;
  try {
    for (let i = 0; i < 40; i++) ws.update(1 / 60, OPTS);
    // charge hold + spin swing (trail active longest)
    ws.katanaPress();
    for (let i = 0; i < 45; i++) ws.update(1 / 60, OPTS);
    ws.katanaRelease(ctx);
    for (let i = 0; i < 40; i++) ws.update(1 / 60, OPTS);
  } catch {
    threw = true;
  }
  check('katana swing + trail updates run clean', !threw);
}

// ---- animation travel: centred idle, swing crosses the whole screen ----
{
  const { ws, ctx, step } = mkKatana();
  const holder = (ws as unknown as { katanaHolder: THREE.Group }).katanaHolder;
  const idleX = holder.position.x;
  check('katana idle stance is screen-centre', Math.abs(idleX + 0.27) < 0.02, `idleX=${idleX.toFixed(2)}`);
  ws.katanaPress();
  ws.katanaRelease(ctx); // light1 forehand
  step(0.06); // t~0.2 windup peak (cocked right)
  const windupX = holder.position.x;
  step(0.07); // t~0.43 blade-pass (swept left)
  const passX = holder.position.x;
  check('light1 travels right->left across screen', windupX > idleX + 0.1 && passX < idleX - 0.1,
    `windup=${windupX.toFixed(2)} pass=${passX.toFixed(2)} idle=${idleX.toFixed(2)}`);
  step(0.4); // swing complete -> back to ready stance
  check('katana returns to centre stance', Math.abs(holder.position.x - idleX) < 0.02,
    `x=${holder.position.x.toFixed(2)}`);
}

finish('phase4');
