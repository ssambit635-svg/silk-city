import * as THREE from 'three';
import { CONFIG, clamp, damp, dampAngle } from '../config';
import type { Heightfield } from '../world/heightfield';
import { resolveObstacles, type CircleObstacle } from '../world/props';

/*
 * Placeholder protagonist: a clearly readable capsule figure —
 * indigo robe, crimson sash, conical straw hat, katana slung on the back.
 * This is a stand-in silhouette, NOT a final character model.
 *
 * On-foot movement: camera-relative WASD (fed in by Game), walk/sprint,
 * gravity + jump, terrain-following with slope-aware speed, obstacle push-out.
 */
const MAT = {
  robe: new THREE.MeshStandardMaterial({ color: '#3a4a6b', roughness: 0.85 }),
  robeDark: new THREE.MeshStandardMaterial({ color: '#2c3850', roughness: 0.9 }),
  sash: new THREE.MeshStandardMaterial({ color: '#a33327', roughness: 0.8 }),
  skin: new THREE.MeshStandardMaterial({ color: '#e8c39a', roughness: 0.7 }),
  straw: new THREE.MeshStandardMaterial({ color: '#c9a86a', roughness: 1 }),
  steel: new THREE.MeshStandardMaterial({ color: '#cfd6dd', roughness: 0.35, metalness: 0.85 }),
  scabbard: new THREE.MeshStandardMaterial({ color: '#5a2320', roughness: 0.6 }),
};

export class Player {
  readonly group = new THREE.Group();
  private body = new THREE.Group();
  /** Feet position (or saddle point while mounted). */
  readonly pos = new THREE.Vector3(CONFIG.spawn.x, 0, CONFIG.spawn.z);
  yaw = Math.PI;
  speed = 0; // current horizontal speed (debug readout)
  grounded = true;
  mounted = false;

  private vel = new THREE.Vector3();
  private vy = 0;
  private bobPhase = 0;
  private lean = 0;
  private time = 0;

  constructor(heights: Heightfield) {
    this.group.add(this.body);

    // Robe: capsule torso with a slightly flared skirt cone.
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.85, 4, 10), MAT.robe);
    torso.position.y = 1.02;
    this.body.add(torso);
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.52, 0.55, 12), MAT.robeDark);
    skirt.position.y = 0.48;
    this.body.add(skirt);
    // Head.
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 12, 10), MAT.skin);
    head.position.y = 1.68;
    this.body.add(head);
    // Conical straw hat (kasa) — the samurai read.
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.24, 14), MAT.straw);
    hat.position.y = 1.82;
    this.body.add(hat);
    // Crimson sash at the waist.
    const sash = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.39, 0.2, 12), MAT.sash);
    sash.position.y = 0.98;
    this.body.add(sash);
    // Katana slung diagonally on the back: scabbard + guard + handle + blade tip.
    const sword = new THREE.Group();
    const scabbard = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.95, 0.045), MAT.scabbard);
    scabbard.position.y = -0.1;
    sword.add(scabbard);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.3, 0.02), MAT.steel);
    blade.position.y = 0.5;
    sword.add(blade);
    const guard = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.03, 10), MAT.steel);
    guard.rotation.x = Math.PI / 2;
    guard.position.y = 0.38;
    sword.add(guard);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.2, 8), MAT.scabbard);
    grip.position.y = 0.5;
    sword.add(grip);
    sword.position.set(0.02, 1.25, -0.4);
    sword.rotation.z = 0.62;
    sword.rotation.x = 0.12;
    this.body.add(sword);

    this.body.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = false;
      }
    });
    this.pos.y = heights.heightAt(this.pos.x, this.pos.z);
    this.group.position.copy(this.pos);
  }

  /**
   * @param wish   desired move direction * magnitude (0..1), world XZ (y ignored)
   * @param sprint held
   * @param jump   consume-once jump press
   */
  update(
    dt: number,
    wish: THREE.Vector3,
    sprint: boolean,
    jump: boolean,
    heights: Heightfield,
    obstacles: CircleObstacle[],
  ) {
    this.time += dt;
    const cfg = CONFIG.player;

    if (jump && this.grounded) {
      this.vy = cfg.jumpVelocity;
      this.grounded = false;
    }
    this.vy += cfg.gravity * dt;

    const wishLen = Math.hypot(wish.x, wish.z);
    let speed = sprint ? cfg.sprintSpeed : cfg.walkSpeed;
    if (wishLen > 0.01) {
      // Slope-aware: climbing steep ground slows you to a scramble.
      const dx = wish.x / wishLen;
      const dz = wish.z / wishLen;
      const rise = heights.heightAt(this.pos.x + dx * 1.6, this.pos.z + dz * 1.6) - this.pos.y;
      const slopeAlong = rise / 1.6;
      speed *= clamp(1 - Math.max(0, slopeAlong) * 1.5, 0.28, 1.12);
    }
    const tx = (wishLen > 0.01 ? wish.x : 0) * speed * Math.min(1, wishLen);
    const tz = (wishLen > 0.01 ? wish.z : 0) * speed * Math.min(1, wishLen);
    const maxDelta = cfg.acceleration * dt;
    this.vel.x += clamp(tx - this.vel.x, -maxDelta, maxDelta);
    this.vel.z += clamp(tz - this.vel.z, -maxDelta, maxDelta);

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    // Soft world bound.
    const bd = Math.hypot(this.pos.x, this.pos.z);
    if (bd > CONFIG.world.bound) {
      const s = CONFIG.world.bound / bd;
      this.pos.x *= s;
      this.pos.z *= s;
    }
    resolveObstacles(this.pos, 0.55, obstacles);

    // Vertical: fall, land, and snap down gentle slopes while grounded.
    const wasGrounded = this.grounded;
    this.pos.y += this.vy * dt;
    const gy = heights.heightAt(this.pos.x, this.pos.z);
    if (this.pos.y <= gy) {
      this.pos.y = gy;
      this.vy = 0;
      this.grounded = true;
    } else if (wasGrounded && this.vy <= 0 && this.pos.y - gy < 0.8) {
      this.pos.y = gy;
      this.grounded = true;
    } else {
      this.grounded = false;
    }

    this.speed = Math.hypot(this.vel.x, this.vel.z);
    if (this.speed > 0.5) {
      const targetYaw = Math.atan2(this.vel.x, this.vel.z);
      this.yaw = dampAngle(this.yaw, targetYaw, cfg.turnRate, dt);
    }

    // Presentation: stride bob + forward lean that grows with speed.
    this.bobPhase += this.speed * dt * 1.65;
    const bob = this.grounded && this.speed > 0.6 ? Math.abs(Math.sin(this.bobPhase)) * 0.07 : 0;
    const leanTarget = this.speed > 5.5 ? 0.17 : this.speed > 0.6 ? 0.06 : 0;
    this.lean = damp(this.lean, leanTarget, 8, dt);
    this.body.position.y = bob;
    this.body.rotation.x = this.lean;
    // Idle breathing so the figure never looks like a statue.
    const breathe = this.speed < 0.4 ? 1 + Math.sin(this.time * 1.6) * 0.012 : 1;
    this.body.scale.set(1, breathe, 1);

    this.group.position.set(this.pos.x, this.pos.y, this.pos.z);
    this.group.rotation.set(0, this.yaw, 0);
  }

  /** While mounted the Game drives this from the horse saddle each frame. */
  setRiding(saddleWorld: THREE.Vector3, horseYaw: number) {
    this.mounted = true;
    this.pos.copy(saddleWorld);
    this.yaw = horseYaw;
    this.vel.set(0, 0, 0);
    this.vy = 0;
    this.body.position.y = 0;
    this.body.rotation.x = 0.05;
    this.group.position.copy(this.pos);
    this.group.rotation.set(0, this.yaw, 0);
  }

  /** Put the player back on foot at a ground position (dismount). */
  placeOnGround(x: number, z: number, heights: Heightfield, yaw: number) {
    this.mounted = false;
    this.pos.set(x, heights.heightAt(x, z), z);
    this.yaw = yaw;
    this.vel.set(0, 0, 0);
    this.vy = 0;
    this.grounded = true;
    this.group.position.copy(this.pos);
    this.group.rotation.set(0, this.yaw, 0);
  }
}
