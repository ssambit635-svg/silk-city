import * as THREE from 'three';
import { BOT, CORE, KINDS, WAVE, waveConfig, type BotKind } from './config';
import { collideCircle, groundHeight, type Box, type Circle, type Gate } from './map';
import type { ShotTarget } from './weapons';

/*
 * Ashigaru bots (Phase 2: three kinds, two objectives).
 * - kinds: ashigaru (balanced), runner (fast/fragile), brute (slow tank)
 * - modes: 'player' hunts the player; 'core' marches to the shrine bell
 *   and strikes it. Bots enter via a gate waypoint first, then hunt.
 * All logic runs headless so tests drive it with dt steps.
 */

let nextBotId = 1;

const SKIN = ['#d9a066', '#c98d54', '#e2b07c'];

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type BotState = 'enter' | 'hunt' | 'windup' | 'dying' | 'gone';
export type BotMode = 'player' | 'core';

export interface PlayerLike {
  pos: THREE.Vector3;
  alive: boolean;
}

export class Bot {
  readonly id = nextBotId++;
  readonly kind: BotKind;
  readonly mode: BotMode;
  readonly scale: number;
  readonly knockResist: number;
  group = new THREE.Group();
  pos = new THREE.Vector3(); // feet
  hp: number;
  maxHp: number;
  speed: number;
  damageAmt: number;
  state: BotState = 'enter';
  gate: Gate;
  yaw = 0;
  private vel = new THREE.Vector3();
  private knock = new THREE.Vector3();
  private walkPhase = Math.random() * 6;
  private attackT = 0;
  private cooldown = 0;
  private flashT = 0;
  private deathT = 0;
  private struck = false;
  private cycleT = Math.random() * 1.2; // archer: time until next draw begins
  private windupT = 0; // archer: current draw progress

  private legL!: THREE.Group;
  private legR!: THREE.Group;
  private armR!: THREE.Group;
  private armL!: THREE.Group;
  private bodyParts: THREE.MeshStandardMaterial[] = [];

  constructor(gate: Gate, kind: BotKind, hp: number, speed: number, damageAmt: number, mode: BotMode, seed: number) {
    this.gate = gate;
    this.kind = kind;
    this.mode = mode;
    const def = KINDS[kind];
    this.scale = def.scale;
    this.knockResist = Math.max(0, def.knockResist);
    this.hp = this.maxHp = hp;
    this.speed = speed;
    this.damageAmt = damageAmt;
    this.pos.set(gate.x + (Math.random() - 0.5) * 2, 0, gate.z + (Math.random() - 0.5) * 3);
    this.group.position.copy(this.pos);
    this.group.scale.setScalar(def.scale);
    this.build(seed, kind);
  }

  private build(seed: number, kind: BotKind) {
    const rnd = mulberry(seed * 7919 + 13);
    const def = KINDS[kind];
    const skin = new THREE.MeshStandardMaterial({ color: SKIN[(rnd() * SKIN.length) | 0], roughness: 0.8 });
    const torsoMat = new THREE.MeshStandardMaterial({ color: def.torso, roughness: 0.9 });
    const legMat = new THREE.MeshStandardMaterial({ color: '#4a3b2c', roughness: 0.95 });
    const strawMat = new THREE.MeshStandardMaterial({ color: '#8a7a52', roughness: 1 });
    const woodMat = new THREE.MeshStandardMaterial({ color: '#5a4130', roughness: 0.9 });
    const steelMat = new THREE.MeshStandardMaterial({ color: '#aab3bb', roughness: 0.35, metalness: 0.7 });
    const ironMat = new THREE.MeshStandardMaterial({ color: '#4a4d55', roughness: 0.5, metalness: 0.6 });
    const torsoCol = new THREE.Color(def.torso);
    torsoCol.offsetHSL((rnd() - 0.5) * 0.03, (rnd() - 0.5) * 0.08, (rnd() - 0.5) * 0.09);
    this.bodyParts = [skin, new THREE.MeshStandardMaterial({ color: torsoCol, roughness: 0.9 })];

    const bx = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // legs (pivot at hip y=0.88)
    const mkLeg = (sx: number) => {
      const hip = new THREE.Group();
      hip.position.set(sx, 0.88, 0);
      this.group.add(hip);
      bx(0.15, 0.8, 0.17, legMat, 0, -0.42, 0, hip);
      bx(0.16, 0.09, 0.26, woodMat, 0, -0.83, 0.04, hip); // sandal foot
      return hip;
    };
    this.legL = mkLeg(-0.13);
    this.legR = mkLeg(0.13);

    // torso + belt (+ brute shoulder plates)
    bx(0.52, 0.62, 0.3, torsoMat, 0, 1.19, 0, this.group);
    bx(0.54, 0.1, 0.32, woodMat, 0, 0.92, 0, this.group);
    bx(0.3, 0.12, 0.32, skin, 0, 1.48, 0, this.group);
    if (kind === 'brute') {
      bx(0.34, 0.14, 0.4, ironMat, -0.38, 1.46, 0, this.group);
      bx(0.34, 0.14, 0.4, ironMat, 0.38, 1.46, 0, this.group);
      bx(0.56, 0.3, 0.34, ironMat, 0, 1.05, 0, this.group); // breastplate
    }
    // head + headgear variant (straw jingasa / kabuto horns / hood; brute: iron cap)
    bx(0.29, 0.32, 0.29, skin, 0, 1.68, 0, this.group);
    const gearRoll = rnd();
    if (kind === 'brute') {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.22, 10), ironMat);
      cap.position.set(0, 1.9, 0);
      cap.castShadow = true;
      this.group.add(cap);
    } else if (gearRoll < 0.5) {
      const hat = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.2, 12), strawMat);
      hat.position.set(0, 1.9, 0);
      hat.castShadow = true;
      this.group.add(hat);
      bx(0.3, 0.09, 0.3, strawMat, 0, 1.82, 0, this.group); // hat brim band
      if (kind === 'runner') {
        bx(0.3, 0.1, 0.3, new THREE.MeshStandardMaterial({ color: '#8a2f22', roughness: 0.9 }), 0, 1.86, 0, this.group); // hachimaki band
      }
    } else if (gearRoll < 0.78) {
      // kabuto: iron dome + golden horns
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.21, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), ironMat);
      dome.position.set(0, 1.78, 0);
      dome.castShadow = true;
      this.group.add(dome);
      const hornMat = new THREE.MeshStandardMaterial({ color: '#b08a3e', roughness: 0.4, metalness: 0.7 });
      for (const sx of [-1, 1]) {
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.26, 6), hornMat);
        horn.position.set(sx * 0.17, 1.98, 0);
        horn.rotation.z = -sx * 0.55;
        horn.castShadow = true;
        this.group.add(horn);
      }
    } else {
      // cloth hood
      const hoodMat = new THREE.MeshStandardMaterial({ color: torsoCol.clone().offsetHSL(0, 0, -0.08), roughness: 1 });
      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.27, 0.42, 9), hoodMat);
      hood.position.set(0, 1.84, -0.02);
      hood.castShadow = true;
      this.group.add(hood);
    }

    // arms (pivot at shoulder y=1.42)
    const mkArm = (sx: number) => {
      const sh = new THREE.Group();
      sh.position.set(sx, 1.42, 0);
      this.group.add(sh);
      bx(0.13, 0.55, 0.14, torsoMat, 0, -0.26, 0, sh);
      bx(0.11, 0.1, 0.12, skin, 0, -0.58, 0, sh);
      return sh;
    };
    this.armL = mkArm(-0.34);
    this.armR = mkArm(0.34);

    if (kind === 'duelist') {
      // katana in right hand (blade forward)
      const kat = new THREE.Group();
      kat.position.set(0, -0.55, 0.05);
      kat.rotation.x = Math.PI / 2 - 0.35;
      this.armR.add(kat);
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.26, 7), woodMat);
      handle.position.y = 0.05;
      kat.add(handle);
      const guard = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.018, 10), ironMat);
      guard.position.y = 0.19;
      kat.add(guard);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.78, 0.045), steelMat);
      blade.position.y = 0.6;
      blade.castShadow = true;
      kat.add(blade);
    } else if (kind === 'archer') {
      // bow in left hand + quiver on the back
      const bowG = new THREE.Group();
      bowG.position.set(0, -0.55, 0.04);
      this.armL.add(bowG);
      const gripB = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.3, 0.045), woodMat);
      bowG.add(gripB);
      for (const sgn of [1, -1]) {
        const limb1 = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.42, 0.026), woodMat);
        limb1.position.set(0, sgn * 0.34, -0.05);
        limb1.rotation.x = -sgn * 0.28;
        bowG.add(limb1);
        const limb2 = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.34, 0.022), woodMat);
        limb2.position.set(0, sgn * 0.66, -0.13);
        limb2.rotation.x = -sgn * 0.5;
        bowG.add(limb2);
      }
      const str = new THREE.Mesh(new THREE.BoxGeometry(0.008, 1.28, 0.008), strawMat);
      str.position.set(0, 0, 0.035);
      bowG.add(str);
      const quiver = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 0.55, 8), woodMat);
      quiver.position.set(0.1, 1.3, -0.24);
      quiver.rotation.x = 0.35;
      quiver.castShadow = true;
      this.group.add(quiver);
      for (let i = 0; i < 3; i++) {
        const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.4, 5), strawMat);
        sh.position.set(0.06 + i * 0.04, 1.62, -0.3);
        sh.rotation.x = 0.35;
        this.group.add(sh);
      }
      this.armL.rotation.x = -1.15; // bow arm raised (constant while archer updates)
    }

    // spear in right hand (ashigaru / runner / brute)
    const spear = new THREE.Group();
    spear.position.set(0, -0.55, 0.05);
    spear.rotation.x = Math.PI / 2 - 0.42; // shaft points forward +Z, slight up-tilt
    if (kind !== 'duelist' && kind !== 'archer') this.armR.add(spear);
    else spear.visible = false;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 2.5, 6), woodMat);
    shaft.position.y = 0.5;
    shaft.castShadow = true;
    spear.add(shaft);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.34, 6), steelMat);
    tip.position.y = 1.9;
    spear.add(tip);
  }

  get alive() { return this.state !== 'dying' && this.state !== 'gone'; }
  get windupTime() { return KINDS[this.kind].windup; }

  shotTarget(): ShotTarget {
    return {
      id: this.id,
      head: new THREE.Vector3(this.pos.x, this.pos.y + 1.66 * this.scale, this.pos.z),
      body: new THREE.Vector3(this.pos.x, this.pos.y + 1.05 * this.scale, this.pos.z),
      headR: 0.27 * this.scale,
      bodyR: 0.46 * this.scale,
      alive: this.alive,
    };
  }

  /** Returns true if this hit killed the bot. Knockback scaled by kind resist. */
  damage(amount: number, knockDir?: THREE.Vector3): boolean {
    if (!this.alive) return false;
    this.hp -= amount;
    this.flashT = 0.14;
    if (knockDir) {
      const k = 1 - this.knockResist;
      this.knock.x += knockDir.x * k;
      this.knock.z += knockDir.z * k;
    }
    if (this.hp <= 0) {
      this.state = 'dying';
      this.deathT = 0;
      return true;
    }
    return false;
  }

  private updateArcher(
    dt: number,
    player: PlayerLike,
    others: Bot[],
    boxes: Box[],
    circles: Circle[],
    onShootArrow?: (from: THREE.Vector3, dir: THREE.Vector3) => void,
  ) {
    const def = KINDS.archer;
    // enter state: walk through the gate gap to the inside waypoint first
    const enter = this.state === 'enter';
    const txp = enter ? this.gate.insideX : player.pos.x;
    const tzp = enter ? this.gate.insideZ : player.pos.z;
    const toPx = txp - this.pos.x;
    const toPz = tzp - this.pos.z;
    const dist = Math.hypot(toPx, toPz) || 0.001;
    const dirX = toPx / dist;
    const dirZ = toPz / dist;
    if (enter && dist < 1.4) this.state = 'hunt';

    // standoff movement: advance until comfortable range, back off if crowded
    const want = 11;
    let vx = 0, vz = 0;
    if (enter || dist > want + 2) {
      vx = dirX * this.speed;
      vz = dirZ * this.speed;
    } else if (dist < want - 3) {
      vx = -dirX * this.speed * 0.6;
      vz = -dirZ * this.speed * 0.6;
    }

    // separation velocity push (same as melee bots)
    for (const o of others) {
      if (o === this || !o.alive) continue;
      const sx = this.pos.x - o.pos.x, sz = this.pos.z - o.pos.z;
      const d2 = sx * sx + sz * sz;
      if (d2 < BOT.separation * BOT.separation && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = ((BOT.separation - d) / d) * this.speed * 2.6;
        vx += sx * push;
        vz += sz * push;
      }
    }

    // draw cycle: right arm pulls back during windup, then loose
    this.cycleT -= dt;
    if (!enter && this.cycleT <= 0) {
      this.windupT += dt;
      if (this.windupT >= def.windup) {
        this.windupT = 0;
        this.cycleT = 1.7 + Math.random() * 0.8;
        if (onShootArrow && player.alive) {
          const from = new THREE.Vector3(this.pos.x, this.pos.y + 1.45 * this.scale, this.pos.z);
          const aimAt = new THREE.Vector3(
            player.pos.x + (Math.random() - 0.5) * 0.5,
            player.pos.y + 1.2,
            player.pos.z + (Math.random() - 0.5) * 0.5,
          );
          const dir = aimAt.sub(from).normalize();
          onShootArrow(from, dir);
        }
      }
    }

    // knockback decay + smooth velocity (same pipeline as melee bots)
    this.knock.multiplyScalar(Math.max(0, 1 - dt * 7));
    vx += this.knock.x;
    vz += this.knock.z;
    const kk = Math.min(1, dt * 6);
    this.vel.x += (vx - this.vel.x) * kk;
    this.vel.z += (vz - this.vel.z) * kk;
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;

    const p = { x: this.pos.x, z: this.pos.z };
    collideCircle(p, BOT.radius, boxes, circles, !enter);
    this.pos.x = p.x;
    this.pos.z = p.z;

    // hard positional separation
    for (const o of others) {
      if (o === this || !o.alive) continue;
      const sx = this.pos.x - o.pos.x, sz = this.pos.z - o.pos.z;
      const minD = BOT.radius * 2 * (this.scale + o.scale) * 0.5 + BOT.radius * 0.4;
      const d2 = sx * sx + sz * sz;
      if (d2 < minD * minD && d2 > 1e-9) {
        const d = Math.sqrt(d2);
        const push = (minD - d) / d;
        this.pos.x += sx * push * 0.6;
        this.pos.z += sz * push * 0.6;
      }
    }
    this.pos.y = groundHeight(this.pos.x, this.pos.z);

    // face the player (smooth)
    const facingTarget = Math.atan2(toPx, toPz);
    let d = facingTarget - this.yaw;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.yaw += d * Math.min(1, dt * 8);

    const spd = Math.hypot(this.vel.x, this.vel.z);
    this.walkPhase += dt * (2 + spd * 1.9);
    const sw = Math.sin(this.walkPhase) * Math.min(1, spd / 2.5) * 0.55;
    this.legL.rotation.x = sw;
    this.legR.rotation.x = -sw;
    const drawP = this.windupT > 0 ? Math.min(1, this.windupT / def.windup) : 0;
    this.armR.rotation.x = -0.4 - drawP * 0.9; // draw arm pulls back
    this.armL.rotation.x = -1.15; // bow arm raised toward player

    // hit flash decay (shared with melee bots)
    if (this.flashT > 0) {
      this.flashT -= dt;
      const e = Math.max(0, this.flashT / 0.14) * 1.6;
      for (const m of this.bodyParts) {
        m.emissive.setRGB(e, e * 0.12, e * 0.08);
      }
    } else {
      for (const m of this.bodyParts) m.emissive.setRGB(0, 0, 0);
    }

    this.group.position.set(this.pos.x, this.pos.y + Math.abs(Math.sin(this.walkPhase)) * 0.035 * Math.min(1, spd / 2), this.pos.z);
    this.group.rotation.y = this.yaw;
  }

  update(
    dt: number,
    player: PlayerLike,
    others: Bot[],
    boxes: Box[],
    circles: Circle[],
    onPlayerHit: (dmg: number, fromPos: THREE.Vector3) => void,
    onCoreHit: (dmg: number) => void,
    onShootArrow?: (from: THREE.Vector3, dir: THREE.Vector3) => void,
  ) {
    // dying animation: tip over, then sink away
    if (this.state === 'dying') {
      this.deathT += dt;
      const t = Math.min(1, this.deathT / 0.4);
      this.group.rotation.x = -t * (Math.PI / 2) * 0.94;
      if (this.deathT > 2.2) {
        this.group.position.y = groundHeight(this.pos.x, this.pos.z) - (this.deathT - 2.2) * 0.5;
      }
      if (this.deathT > 3.2) {
        this.state = 'gone';
        this.group.visible = false;
      }
      return;
    }
    if (this.state === 'gone') return;

    if (this.kind === 'archer') {
      this.updateArcher(dt, player, others, boxes, circles, onShootArrow);
      return;
    }

    const def = KINDS[this.kind];
    // --- pick target point by state/mode ---
    let tx: number, tz: number;
    let targetIsPlayer = true;
    if (this.state === 'enter') {
      tx = this.gate.insideX; tz = this.gate.insideZ;
      const dx = tx - this.pos.x, dz = tz - this.pos.z;
      if (dx * dx + dz * dz < 1.4 * 1.4) this.state = 'hunt';
    } else if (this.mode === 'core') {
      tx = CORE.targetX; tz = CORE.targetZ;
      targetIsPlayer = false;
    } else {
      tx = player.pos.x; tz = player.pos.z;
    }
    const targetAlive = targetIsPlayer ? player.alive : true;

    const dx = tx - this.pos.x, dz = tz - this.pos.z;
    const distToTarget = Math.hypot(dx, dz) || 0.001;
    let vx = (dx / distToTarget) * this.speed;
    let vz = (dz / distToTarget) * this.speed;

    // separation from pack mates
    for (const o of others) {
      if (o === this || !o.alive) continue;
      const sx = this.pos.x - o.pos.x, sz = this.pos.z - o.pos.z;
      const d2 = sx * sx + sz * sz;
      if (d2 < BOT.separation * BOT.separation && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = ((BOT.separation - d) / d) * this.speed * 2.6;
        vx += sx * push;
        vz += sz * push;
      }
    }

    // attack state machine against current objective
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.state === 'hunt' && targetAlive && distToTarget < def.attackRange && this.cooldown <= 0) {
      // for core mode require arrival at the bell point, not just proximity
      this.state = 'windup';
      this.attackT = 0;
      this.struck = false;
    }
    if (this.state === 'windup') {
      this.attackT += dt;
      vx *= 0.15; vz *= 0.15;
      if (this.attackT >= def.windup && !this.struck) {
        this.struck = true;
        // recompute live distance to objective at strike moment
        const ox = targetIsPlayer ? player.pos.x : CORE.targetX;
        const oz = targetIsPlayer ? player.pos.z : CORE.targetZ;
        const dNow = Math.hypot(ox - this.pos.x, oz - this.pos.z);
        if (dNow < def.strikeRange) {
          if (targetIsPlayer) {
            if (player.alive) onPlayerHit(this.damageAmt, this.pos);
          } else {
            onCoreHit(this.damageAmt);
          }
        }
        if (this.kind === 'duelist') {
          // forward lunge through the strike
          const lx = ox - this.pos.x, lz = oz - this.pos.z;
          const ll = Math.hypot(lx, lz) || 1;
          this.knock.x += (lx / ll) * 4.5;
          this.knock.z += (lz / ll) * 4.5;
        }
      }
      if (this.attackT >= def.windup + BOT.recover) {
        this.state = 'hunt';
        this.cooldown = 0.5;
      }
    }

    // knockback decay
    this.knock.multiplyScalar(Math.max(0, 1 - dt * 7));
    vx += this.knock.x;
    vz += this.knock.z;

    // smooth velocity
    const k = Math.min(1, dt * 6);
    this.vel.x += (vx - this.vel.x) * k;
    this.vel.z += (vz - this.vel.z) * k;

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;

    const p = { x: this.pos.x, z: this.pos.z };
    collideCircle(p, BOT.radius, boxes, circles, this.state !== 'enter');
    this.pos.x = p.x;
    this.pos.z = p.z;
    // hard positional separation: never let two bodies overlap
    for (const o of others) {
      if (o === this || !o.alive) continue;
      const sx = this.pos.x - o.pos.x, sz = this.pos.z - o.pos.z;
      const minD = BOT.radius * 2 * (this.scale + o.scale) * 0.5 + BOT.radius * 0.4;
      const d2 = sx * sx + sz * sz;
      if (d2 < minD * minD && d2 > 1e-9) {
        const d = Math.sqrt(d2);
        const push = (minD - d) / d;
        this.pos.x += sx * push * 0.6;
        this.pos.z += sz * push * 0.6;
      }
    }
    this.pos.y = groundHeight(this.pos.x, this.pos.z);

    // facing (model faces +Z)
    const spd = Math.hypot(this.vel.x, this.vel.z);
    if (spd > 0.15) {
      const facingTarget = this.state === 'windup'
        ? Math.atan2(tx - this.pos.x, tz - this.pos.z)
        : Math.atan2(this.vel.x, this.vel.z);
      let d = facingTarget - this.yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.yaw += d * Math.min(1, dt * 8);
    }

    // walk cycle + bob
    this.walkPhase += dt * (2 + spd * 1.9);
    const sw = Math.sin(this.walkPhase) * Math.min(1, spd / 2.5) * 0.55;
    this.legL.rotation.x = sw;
    this.legR.rotation.x = -sw;
    this.armL.rotation.x = -sw * 0.7;

    // spear arm: idle carry vs windup/strike
    if (this.state === 'windup') {
      const t = this.attackT;
      if (t < def.windup) {
        const u = t / def.windup;
        this.armR.rotation.x = -0.5 - u * 1.5; // raise spear overhead/back
      } else {
        const u = Math.min(1, (t - def.windup) / 0.12);
        this.armR.rotation.x = -2.0 + u * 2.5; // thrust forward-down
      }
    } else {
      this.armR.rotation.x = -0.45 + Math.sin(this.walkPhase) * 0.06;
    }

    // hit flash decay
    if (this.flashT > 0) {
      this.flashT -= dt;
      const e = Math.max(0, this.flashT / 0.14) * 1.6;
      for (const m of this.bodyParts) {
        m.emissive.setRGB(e, e * 0.12, e * 0.08);
      }
    } else {
      for (const m of this.bodyParts) m.emissive.setRGB(0, 0, 0);
    }

    this.group.position.set(this.pos.x, this.pos.y + Math.abs(Math.sin(this.walkPhase)) * 0.035 * Math.min(1, spd / 2), this.pos.z);
    this.group.rotation.y = this.yaw;
  }
}

/* ---------------- wave manager ---------------- */

export class BotManager {
  bots: Bot[] = [];
  private queue: BotKind[] = [];
  private spawnTimer = 0;
  private gateFlip = false;
  private wave = 0;
  private active = false;
  onWaveCleared: ((wave: number) => void) | null = null;

  constructor(
    private scene: THREE.Scene,
    private gates: Gate[],
  ) {}

  get aliveCount() { return this.bots.filter((b) => b.alive).length; }
  get remaining() { return this.queue.length + this.aliveCount; }
  get currentWave() { return this.wave; }

  /** Spawn order: ashigaru stream, runners woven in, brute(s) mid-wave. */
  static buildQueue(wave: number): BotKind[] {
    const cfg = waveConfig(wave);
    const q: BotKind[] = [];

    // sprinkle a kind through the queue at even intervals (never duplicates)
    const sprinkle = (kind: BotKind, count: number) => {
      if (count <= 0 || q.length === 0) return;
      for (let n = 0; n < count; n++) {
        const at = Math.min(q.length, Math.floor(((n + 1) / (count + 1)) * q.length));
        q.splice(at, 0, kind);
      }
    };

    for (let i = 0; i < cfg.kinds.ashigaru; i++) q.push('ashigaru');
    sprinkle('runner', cfg.kinds.runner);
    sprinkle('duelist', cfg.kinds.duelist);
    sprinkle('archer', cfg.kinds.archer);
    // brutes arrive late-wave, never first
    for (let b = 0; b < cfg.kinds.brute; b++) {
      const at = Math.min(q.length, Math.floor(q.length * (0.7 + b * 0.15)));
      q.splice(at, 0, 'brute');
    }
    while (q.length < cfg.count) q.push('ashigaru');
    return q.slice(0, cfg.count);
  }

  /** Objective assignment per kind/wave. Exported for tests. */
  static assignMode(kind: BotKind, wave: number, roll: number): BotMode {
    if (kind === 'runner' || kind === 'archer') return 'player';
    if (kind === 'brute') return roll < 0.7 ? 'core' : 'player';
    if (wave >= 3) return roll < 0.4 ? 'core' : 'player';
    return 'player';
  }

  startWave(wave: number) {
    this.wave = wave;
    this.queue = BotManager.buildQueue(wave);
    this.spawnTimer = 0.4;
    this.active = true;
  }

  reset(scene: THREE.Scene) {
    for (const b of this.bots) scene.remove(b.group);
    this.bots = [];
    this.queue = [];
    this.active = false;
    this.wave = 0;
  }

  findBot(id: number): Bot | undefined {
    return this.bots.find((b) => b.id === id);
  }

  update(
    dt: number,
    player: PlayerLike,
    boxes: Box[],
    circles: Circle[],
    onPlayerHit: (dmg: number, fromPos: THREE.Vector3) => void,
    onCoreHit: (dmg: number) => void,
    onShootArrow?: (from: THREE.Vector3, dir: THREE.Vector3) => void,
  ) {
    // spawning
    if (this.active && this.queue.length > 0 && this.aliveCount < WAVE.maxAlive) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = WAVE.spawnInterval;
        const kind = this.queue.shift()!;
        this.gateFlip = !this.gateFlip;
        const gate = this.gates[this.gateFlip ? 0 : 1];
        const cfg = waveConfig(this.wave);
        const def = KINDS[kind];
        const mode = BotManager.assignMode(kind, this.wave, Math.random());
        const bot = new Bot(
          gate, kind,
          Math.round(cfg.hp * def.hpMul),
          cfg.speed * def.speedMul,
          Math.round(cfg.damage * def.dmgMul),
          mode,
          (this.wave * 131 + this.bots.length * 17 + ((Math.random() * 1000) | 0)),
        );
        this.scene.add(bot.group);
        this.bots.push(bot);
      }
    }

    for (const b of this.bots) {
      if (b.state !== 'gone') b.update(dt, player, this.bots, boxes, circles, onPlayerHit, onCoreHit, onShootArrow);
    }
    // prune fully gone
    if (this.bots.some((b) => b.state === 'gone')) {
      for (const b of this.bots) if (b.state === 'gone') this.scene.remove(b.group);
      this.bots = this.bots.filter((b) => b.state !== 'gone');
    }

    if (this.active && this.queue.length === 0 && this.aliveCount === 0) {
      this.active = false;
      this.onWaveCleared?.(this.wave);
    }
  }
}
