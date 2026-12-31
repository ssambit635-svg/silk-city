import * as THREE from 'three';
import { PLAYER } from './config';
import { collideCircle, groundHeight, type Box, type Circle } from './map';

/*
 * First-person controller: pointer-lock mouse look (yaw/pitch), WASD,
 * sprint, jump/gravity, ground following (flat + shrine platform steps),
 * circle-vs-AABB/circle collision. Pure math on THREE objects — testable
 * headless with a stub collision set.
 */

export interface InputState {
  forward: boolean;
  back: boolean;
  left: boolean;
  right: boolean;
  sprint: boolean;
  jump: boolean;
}

export class Player {
  pos = new THREE.Vector3(0, 0, 18); // feet position
  vel = new THREE.Vector3();
  yaw = 0; // YXZ euler: yaw 0 faces -z (north, toward the shrine)
  pitch = 0;
  grounded = true;
  hp = PLAYER.maxHp;
  dead = false;
  bobPhase = 0;
  bobAmount = 0; // smoothed 0..1 (moving & grounded)
  landDip = 0;
  eyeY = PLAYER.eyeHeight;
  private wasGrounded = true;
  private fallSpeed = 0;
  /** touch joystick overrides (x: strafe, y: forward), each -1..1 */
  touchMove = { x: 0, y: 0 };

  constructor(spawn: { x: number; z: number }) {
    this.pos.set(spawn.x, groundHeight(spawn.x, spawn.z), spawn.z);
    this.yaw = 0; // face -z: toward the shrine
  }

  reset(spawn: { x: number; z: number }) {
    this.pos.set(spawn.x, groundHeight(spawn.x, spawn.z), spawn.z);
    this.vel.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = 0;
    this.hp = PLAYER.maxHp;
    this.dead = false;
    this.grounded = true;
    this.landDip = 0;
  }

  applyLook(dx: number, dy: number, sensMul = 1) {
    this.yaw -= dx * 0.0022 * sensMul;
    this.pitch -= dy * 0.0022 * sensMul;
    const lim = Math.PI / 2 - 0.02;
    this.pitch = Math.max(-lim, Math.min(lim, this.pitch));
  }

  forwardXZ(): { x: number; z: number } {
    // camera forward on ground plane for yaw (YXZ: yaw 0 -> -z)
    return { x: -Math.sin(this.yaw), z: -Math.cos(this.yaw) };
  }
  rightXZ(): { x: number; z: number } {
    return { x: Math.cos(this.yaw), z: -Math.sin(this.yaw) };
  }
  camDir(): THREE.Vector3 {
    // matches camera.rotation order 'YXZ', rotation.y=yaw, rotation.x=pitch
    const cp = Math.cos(this.pitch);
    return new THREE.Vector3(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp).normalize();
  }
  eyePos(): THREE.Vector3 {
    return new THREE.Vector3(this.pos.x, this.pos.y + this.eyeY, this.pos.z);
  }

  update(dt: number, input: InputState, boxes: Box[], circles: Circle[]) {
    if (this.dead) return;
    const f = this.forwardXZ();
    const r = this.rightXZ();
    let mx = (input.forward ? 1 : 0) - (input.back ? 1 : 0) + this.touchMove.y;
    let mz = (input.right ? 1 : 0) - (input.left ? 1 : 0) + this.touchMove.x;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }
    const speed = input.sprint ? PLAYER.sprintSpeed : PLAYER.walkSpeed;
    const wx = (f.x * mx + r.x * mz) * speed;
    const wz = (f.z * mx + r.z * mz) * speed;

    // horizontal velocity: snappy ground control, slight air drift retention
    const accel = this.grounded ? 14 : 3.5;
    this.vel.x += (wx - this.vel.x) * Math.min(1, accel * dt);
    this.vel.z += (wz - this.vel.z) * Math.min(1, accel * dt);

    // gravity + jump
    this.vel.y -= PLAYER.gravity * dt;
    if (input.jump && this.grounded) {
      this.vel.y = PLAYER.jumpVel;
      this.grounded = false;
    }
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.pos.y += this.vel.y * dt;

    const ground = groundHeight(this.pos.x, this.pos.z);
    this.wasGrounded = this.grounded;
    if (this.pos.y <= ground) {
      if (!this.wasGrounded) {
        this.fallSpeed = -this.vel.y;
        this.landDip = Math.min(0.22, this.fallSpeed * 0.035);
      }
      this.pos.y = ground;
      this.vel.y = 0;
      this.grounded = true;
    } else if (this.vel.y > 0 && this.pos.y - ground < 0.6 && this.wasGrounded) {
      // stepping up onto platform/steps while rising: keep feet glued when close
      // (prevents snagging on the ramp edge)
      this.pos.y = ground;
      this.vel.y = Math.min(this.vel.y, 0.5);
      this.grounded = true;
    } else {
      this.grounded = this.pos.y <= ground + 0.02;
    }

    // collision (arena clamp + structures)
    const p = { x: this.pos.x, z: this.pos.z };
    collideCircle(p, PLAYER.radius, boxes, circles, true);
    this.pos.x = p.x;
    this.pos.z = p.z;

    // head bob
    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    const moving = this.grounded && hSpeed > 0.6;
    this.bobAmount += ((moving ? 1 : 0) - this.bobAmount) * Math.min(1, dt * 8);
    if (moving) this.bobPhase += dt * hSpeed * 1.35;
    this.landDip = Math.max(0, this.landDip - dt * 0.55);

    const bobY = Math.sin(this.bobPhase * 2) * 0.038 * this.bobAmount;
    this.eyeY = PLAYER.eyeHeight + bobY - this.landDip;
  }

  camera(): { pos: THREE.Vector3; } {
    return { pos: new THREE.Vector3(this.pos.x, this.pos.y + this.eyeY, this.pos.z) };
  }
}
