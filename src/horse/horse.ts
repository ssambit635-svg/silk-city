import * as THREE from 'three';
import { CONFIG, clamp, damp, dampAngle, lerp, smoothstep, wrapPi } from '../config';
import type { Heightfield } from '../world/heightfield';
import { resolveObstacles, type CircleObstacle } from '../world/props';

/*
 * Placeholder horse: barrel body, neck/head, four two-segment legs, tail, saddle.
 * The gait is pure sine math — hip swing + knee flex per leg with phase offsets
 * that blend between walk (4-beat), trot (diagonal pairs) and gallop (bounding)
 * as speed rises. Acceleration and turn rate are deliberately heavy (config).
 *
 * Control modes:
 *   ridden (Game feeds input) · recall (AI trots/gallops to the player) · idle graze
 */
export type Gait = 'idle' | 'walk' | 'trot' | 'gallop';

export interface HorseInput {
  forward: number; // 0..1 requested pace magnitude
  turn: number; // -1..1 (positive = turn right)
  gallop: boolean; // sprint held
}

const MAT = {
  coat: new THREE.MeshStandardMaterial({ color: '#6e4a33', roughness: 0.9 }),
  coatDark: new THREE.MeshStandardMaterial({ color: '#54382a', roughness: 0.95 }),
  hair: new THREE.MeshStandardMaterial({ color: '#2b1d14', roughness: 1 }),
  hoof: new THREE.MeshStandardMaterial({ color: '#3a3632', roughness: 0.7 }),
  blanket: new THREE.MeshStandardMaterial({ color: '#8e2f26', roughness: 0.9 }),
  saddle: new THREE.MeshStandardMaterial({ color: '#4c3423', roughness: 0.75 }),
};

// Leg phase offsets [FL, FR, HL, HR]
const OFF_WALK: [number, number, number, number] = [0, Math.PI, Math.PI * 0.5, Math.PI * 1.5];
const OFF_TROT: [number, number, number, number] = [0, Math.PI, Math.PI, 0];
const OFF_GALLOP: [number, number, number, number] = [0, 0.35, Math.PI + 0.3, Math.PI + 0.65];

interface Leg {
  hip: THREE.Group;
  knee: THREE.Group;
  front: boolean;
}

export class Horse {
  readonly group = new THREE.Group();
  private body = new THREE.Group();
  readonly saddle = new THREE.Object3D();
  readonly pos = new THREE.Vector3();
  yaw = 0;
  speed = 0;
  gait: Gait = 'idle';

  private legs: Leg[] = [];
  private neck = new THREE.Group();
  private tail = new THREE.Group();
  private phase = 0;
  private time = 0;
  private ridden = false;
  private recallTarget: THREE.Vector3 | null = null;
  private groundY = 0;

  constructor(heights: Heightfield, x: number, z: number, yaw: number) {
    this.pos.set(x, heights.heightAt(x, z), z);
    this.yaw = yaw;
    this.groundY = this.pos.y;
    this.build();
    this.group.position.copy(this.pos);
    this.group.rotation.y = yaw;
  }

  private build() {
    this.group.add(this.body);

    // Barrel + chest + rump.
    const barrel = new THREE.Mesh(new THREE.CapsuleGeometry(0.44, 0.95, 4, 12), MAT.coat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.y = 1.42;
    this.body.add(barrel);
    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10), MAT.coat);
    chest.position.set(0, 1.44, 0.58);
    this.body.add(chest);
    const rump = new THREE.Mesh(new THREE.SphereGeometry(0.44, 12, 10), MAT.coat);
    rump.position.set(0, 1.47, -0.58);
    this.body.add(rump);

    // Neck + head (group pitches for graze / alert).
    this.neck.position.set(0, 1.66, 0.7);
    const neckMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.5, 4, 10), MAT.coat);
    neckMesh.position.set(0, 0.26, 0.1);
    neckMesh.rotation.x = 0.72;
    this.neck.add(neckMesh);
    const mane = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.72, 0.3), MAT.hair);
    mane.position.set(0, 0.34, -0.13);
    mane.rotation.x = 0.72;
    this.neck.add(mane);
    const head = new THREE.Group();
    head.position.set(0, 0.52, 0.34);
    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.3, 0.36), MAT.coat);
    head.add(skull);
    const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.2, 0.36), MAT.coatDark);
    muzzle.position.set(0, -0.1, 0.32);
    muzzle.rotation.x = 0.35;
    head.add(muzzle);
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.16, 6), MAT.coatDark);
      ear.position.set(sx * 0.09, 0.22, -0.06);
      head.add(ear);
    }
    this.neck.add(head);
    this.body.add(this.neck);

    // Tail.
    this.tail.position.set(0, 1.58, -0.88);
    const tailMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.65, 3, 8), MAT.hair);
    tailMesh.position.y = -0.42;
    this.tail.add(tailMesh);
    this.tail.rotation.x = 0.5;
    this.body.add(this.tail);

    // Saddle blanket + seat; `saddle` anchor is where the rider sits.
    const blanket = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.07, 0.88), MAT.blanket);
    blanket.position.set(0, 1.86, 0.02);
    this.body.add(blanket);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.13, 0.64), MAT.saddle);
    seat.position.set(0, 1.95, 0.02);
    this.body.add(seat);
    this.saddle.position.set(0, 2.0, 0.02);
    this.body.add(this.saddle);

    // Legs: hip pivot → upper → knee pivot → cannon + hoof.
    const legSpots: [number, number, boolean][] = [
      [-0.23, 0.62, true], // FL
      [0.23, 0.62, true], // FR
      [-0.24, -0.62, false], // HL
      [0.24, -0.62, false], // HR
    ];
    for (const [lx, lz, front] of legSpots) {
      const hip = new THREE.Group();
      hip.position.set(lx, 1.14, lz);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.6, 0.17), MAT.coat);
      upper.position.y = -0.28;
      hip.add(upper);
      const knee = new THREE.Group();
      knee.position.y = -0.56;
      const cannon = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.48, 0.12), MAT.coatDark);
      cannon.position.y = -0.24;
      knee.add(cannon);
      const hoof = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.1, 0.16), MAT.hoof);
      hoof.position.set(0, -0.5, 0.02);
      knee.add(hoof);
      hip.add(knee);
      this.body.add(hip);
      this.legs.push({ hip, knee, front });
    }

    this.body.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = false;
      }
    });
  }

  setRidden() {
    this.ridden = true;
    this.recallTarget = null;
  }
  setFree() {
    this.ridden = false;
  }
  get isRidden() {
    return this.ridden;
  }
  get isRecalling() {
    return this.recallTarget !== null;
  }

  /** Whistle: the horse comes to the given point. */
  recallTo(target: THREE.Vector3) {
    if (this.ridden) return;
    this.recallTarget = new THREE.Vector3(target.x, 0, target.z);
  }

  update(
    dt: number,
    input: HorseInput | null,
    heights: Heightfield,
    obstacles: CircleObstacle[],
  ) {
    this.time += dt;
    const cfg = CONFIG.horse;
    let ctrl: HorseInput = input ?? { forward: 0, turn: 0, gallop: false };

    // --- recall AI when free and called ---
    if (!input && this.recallTarget) {
      const dx = this.recallTarget.x - this.pos.x;
      const dz = this.recallTarget.z - this.pos.z;
      const dist = Math.hypot(dx, dz);
      const stop = CONFIG.mount.whistleStopDistance;
      if (dist <= stop) {
        // Arrived: stop, then turn to face the player.
        const faceYaw = Math.atan2(dx, dz);
        const diff = wrapPi(faceYaw - this.yaw);
        ctrl = { forward: 0, turn: Math.abs(diff) > 0.25 ? clamp(diff * 1.4, -1, 1) : 0, gallop: false };
        if (Math.abs(diff) <= 0.25 && this.speed < 0.4) this.recallTarget = null;
      } else {
        const desired = Math.atan2(dx, dz);
        const diff = wrapPi(desired - this.yaw);
        ctrl = {
          forward: dist > 16 ? 1 : 0.55,
          turn: clamp(diff * 1.7, -1, 1),
          gallop: dist > 38,
        };
      }
    }

    // --- pace target from gait mapping ---
    const f = clamp(ctrl.forward, 0, 1);
    let target = 0;
    if (f > 0.02) {
      if (ctrl.gallop) target = lerp(cfg.trotSpeed, cfg.gallopSpeed, f);
      else if (f < cfg.walkJoystickMax) target = cfg.walkSpeed * (f / cfg.walkJoystickMax);
      else target = lerp(cfg.walkSpeed, cfg.trotSpeed, (f - cfg.walkJoystickMax) / (1 - cfg.walkJoystickMax));
    }
    const accelRate = this.speed < target ? (target > cfg.gallopSpeed * 0.85 ? cfg.gallopAccel : cfg.accel) : cfg.brake;
    this.speed = clamp(this.speed + clamp(target - this.speed, -accelRate * dt, accelRate * dt), 0, cfg.gallopSpeed * 1.05);

    // --- steering: heavy, speed-sensitive ---
    const speedT = clamp(this.speed / cfg.gallopSpeed, 0, 1);
    const turnRate = lerp(cfg.turnRate, cfg.turnRateAtGallop, speedT);
    const authority = clamp(this.speed / 2.5, 0.25, 1);
    this.yaw += ctrl.turn * turnRate * authority * dt;
    const lean = -ctrl.turn * speedT * 0.09;

    // --- integrate position along facing ---
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    this.pos.x += fx * this.speed * dt;
    this.pos.z += fz * this.speed * dt;
    const bd = Math.hypot(this.pos.x, this.pos.z);
    if (bd > CONFIG.world.bound) {
      const s = CONFIG.world.bound / bd;
      this.pos.x *= s;
      this.pos.z *= s;
    }
    resolveObstacles(this.pos, 1.05, obstacles);
    this.groundY = damp(this.groundY, heights.heightAt(this.pos.x, this.pos.z), 10, dt);
    this.pos.y = this.groundY;

    // --- gait state + phase ---
    this.gait =
      this.speed < 0.35 ? 'idle' : this.speed < cfg.walkSpeed * 1.25 ? 'walk' : this.speed < cfg.trotSpeed * 1.18 ? 'trot' : 'gallop';
    if (this.speed > 0.25) this.phase += dt * (2.1 + this.speed * 1.12);

    const walkToTrot = smoothstep(cfg.walkSpeed * 1.1, cfg.trotSpeed * 0.9, this.speed);
    const trotToGallop = smoothstep(cfg.trotSpeed * 1.02, cfg.gallopSpeed * 0.78, this.speed);
    const ampBase = lerp(lerp(0.36, 0.5, walkToTrot), 0.74, trotToGallop);
    const amp = ampBase * clamp(this.speed / 1.4, 0, 1);
    const offsets: number[] = [
      lerp(lerp(OFF_WALK[0], OFF_TROT[0], walkToTrot), OFF_GALLOP[0], trotToGallop),
      lerp(lerp(OFF_WALK[1], OFF_TROT[1], walkToTrot), OFF_GALLOP[1], trotToGallop),
      lerp(lerp(OFF_WALK[2], OFF_TROT[2], walkToTrot), OFF_GALLOP[2], trotToGallop),
      lerp(lerp(OFF_WALK[3], OFF_TROT[3], walkToTrot), OFF_GALLOP[3], trotToGallop),
    ];
    this.legs.forEach((leg, i) => {
      const a = this.phase + offsets[i];
      leg.hip.rotation.x = Math.sin(a) * amp;
      const flex = Math.max(0, Math.sin(a + 0.9)) * amp * 0.95;
      leg.knee.rotation.x = leg.front ? flex : -flex * 0.85;
    });

    // --- body pitch/roll from slope + gallop suspension + turn lean ---
    const hF = heights.heightAt(this.pos.x + fx * 1.7, this.pos.z + fz * 1.7);
    const hB = heights.heightAt(this.pos.x - fx * 1.7, this.pos.z - fz * 1.7);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const hR = heights.heightAt(this.pos.x + rx * 1.3, this.pos.z + rz * 1.3);
    const hL = heights.heightAt(this.pos.x - rx * 1.3, this.pos.z - rz * 1.3);
    const slopePitch = clamp(Math.atan2(hB - hF, 3.4), -0.42, 0.42) * 0.65;
    const slopeRoll = clamp(Math.atan2(hR - hL, 2.6), -0.4, 0.4) * 0.5;
    const gallopPitch = trotToGallop * Math.sin(this.phase + 0.6) * 0.065;
    const bob =
      trotToGallop > 0.4
        ? Math.sin(this.phase) * 0.1 * trotToGallop
        : Math.sin(this.phase * 2) * 0.04 * walkToTrot;
    this.body.rotation.x = damp(this.body.rotation.x, slopePitch + gallopPitch, 8, dt);
    this.body.rotation.z = damp(this.body.rotation.z, slopeRoll + lean, 6, dt);
    this.body.position.y = bob * clamp(this.speed / 3, 0, 1);

    // --- neck: alert when ridden/moving, grazing at rest; tail swishes ---
    const grazing = !this.ridden && this.speed < 0.4 && !this.recallTarget;
    const neckTarget = grazing ? 0.72 + Math.sin(this.time * 0.6) * 0.07 : -0.06 + Math.sin(this.phase) * 0.04 * trotToGallop;
    this.neck.rotation.x = damp(this.neck.rotation.x, neckTarget, 3, dt);
    this.tail.rotation.y = Math.sin(this.time * 1.9) * 0.28;
    this.tail.rotation.x = damp(this.tail.rotation.x, 0.5 + speedT * 0.35, 3, dt);

    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
  }

  /** Sync yaw immediately (used when the rider dismounts beside the horse). */
  faceYaw(yaw: number) {
    this.yaw = dampAngle(this.yaw, yaw, 20, 1 / 60);
  }
}
