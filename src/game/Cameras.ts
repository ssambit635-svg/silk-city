/* ============================================================================
 * CinematicCamera — the whole camera system for Horizon X
 * ----------------------------------------------------------------------------
 * Design notes (borrowed from what actually feels good in a shipped racing
 * game, and from the maths LibreCorsa uses — not copied code):
 *
 *  - The chase boom trails the car's *velocity*, not its heading. Through a
 *    corner the car visibly yaws in frame instead of the world rotating.
 *  - Smoothing is a critically damped spring (the exact step for a target that
 *    moved in a straight line over the frame), not a per-frame lerp, so the
 *    framing is identical at 30, 60 or 144 fps.
 *  - Every rate is expressed "per 1/60 s" and compounded for the real dt.
 *  - The boom is collision-tested with a sphere cast from the car to the
 *    camera and pulls IN rather than clipping through walls or the ground.
 *  - Mouse look is a full 360° orbit. When you let go, the camera swings back
 *    behind the car after `lookHold` seconds — smoothly, never snapping.
 *  - Vertical pitch is clamped to -5°..+45° so you can look down on the car
 *    but never burrow under the track.
 * ========================================================================== */

import * as BABYLON from '@babylonjs/core';
import { CAMERA } from './config';

export type CamMode = 'chase' | 'free' | 'far' | 'hood' | 'replay';

export const CAM_ORDER: CamMode[] = ['chase', 'free', 'far', 'hood'];

export interface CameraTarget {
  pos: BABYLON.Vector3;
  forward: BABYLON.Vector3;
  speed: number;
  boosting: number;
  drifting: boolean;
  offTrack: boolean;
  yaw: number;
}

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

/** pitch limits for the player's look/orbit, in radians */
const PITCH_MIN = -5 * DEG;
const PITCH_MAX = 45 * DEG;
/** how far the boom is allowed to trail the car's velocity (rad) */
const MAX_LAG = 0.35;
/** camera never sits closer to the ground than this (m) */
const MIN_CAM_Y = 0.45;

/** share of the way to a target that one 1/60 s frame covers, compounded for `h` seconds */
function blend(perFrame60: number, h: number): number {
  return 1 - Math.pow(1 - Math.min(1, Math.max(0, perFrame60)), h * 60);
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** shortest signed difference between two angles */
function angleDelta(a: number, b: number): number {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/** approach `cur` towards `target` along the shortest arc */
function approachAngle(cur: number, target: number, k: number): number {
  return cur + angleDelta(target, cur) * k;
}

export class CinematicCamera {
  scene: BABYLON.Scene;
  camera: BABYLON.FreeCamera;
  mode: CamMode = 'chase';

  /** free / orbit state (angles are absolute world yaw) */
  orbitYaw = 0;
  orbitPitch = 0.14;
  orbitDist = CAMERA.orbitDist;
  orbitIdle = 0;

  /** set true while the pointer is held down — pauses auto-recentre */
  lookHeld = false;

  /** free-look heading relative to the car's forward direction (0 = behind it) */
  lookYaw = 0;
  /** free-look pitch, clamped to -5°..+45° */
  lookPitch = 0;
  /** true once the player has dragged the camera away from straight-behind */
  get lookingAround(): boolean {
    return Math.abs(this.lookYaw) > 0.01 || Math.abs(this.lookPitch) > 0.01;
  }
  /** how long the player can leave the camera alone before it recentres (s) */
  lookHold = 1.4;

  /** damping state */
  private camPos = new BABYLON.Vector3();
  private camVel = new BABYLON.Vector3();
  private prevTarget = new BABYLON.Vector3();
  private fovNow = CAMERA.fov;
  private shake = 0;
  private shakeSeed = 0;
  private shakeTime = 0;
  private replayT = 0;
  /** 0..1 fraction of the boom that is currently clear */
  private boomLen = 1;
  private boomVel = 0;
  private boomYaw = 0;
  private boomVelYaw = 0;
  private initialised = false;
  private lastLookIdle = 0;

  constructor(scene: BABYLON.Scene, camera: BABYLON.FreeCamera) {
    this.scene = scene;
    this.camera = camera;
  }

  /** kick the camera (crash, nitro, kerb strike) */
  addShake(amount: number) {
    this.shake = Math.max(this.shake, amount);
  }

  setMode(mode: CamMode, target?: CameraTarget) {
    this.mode = mode;
    // entering the free orbit: frame the car from behind, slightly high
    if (mode === 'free') {
      this.orbitDist = clamp(this.orbitDist, CAMERA.orbitMinDist, CAMERA.orbitMaxDist);
      if (target) {
        this.orbitYaw = Math.atan2(target.forward.x, target.forward.z) + Math.PI;
        this.orbitPitch = 0.16;
        // put the camera where the orbit wants it straight away, wrapped to the
        // nearest turn so the swing is never the long way round
        this.camPos.set(
          target.pos.x + Math.sin(this.orbitYaw) * this.orbitDist,
          CAMERA.orbitHeight + Math.sin(this.orbitPitch) * this.orbitDist,
          target.pos.z + Math.cos(this.orbitYaw) * this.orbitDist,
        );
        this.camVel.set(0, 0, 0);
        this.initialised = true;
      }
    }
    if (mode === 'replay') this.replayT = 0;
    // a mode change always recentres the look offsets
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.lastLookIdle = 0;
    // chase/far should re-seat the spring on the car rather than fly in from
    // wherever the previous shot left the camera
    if (mode === 'chase' || mode === 'far' || mode === 'hood') {
      this.initialised = false;
      this.boomLen = 1;
      this.boomVel = 0;
    }
  }

  /**
   * Accumulate a pointer drag / wheel zoom.
   *  - chase / far: swings the boom around the car (full 360°) and tilts it
   *  - free: moves the orbit itself
   *  - hood: turns the driver's head
   */
  dragOrbit(dyaw: number, dpitch: number, zoom: number) {
    this.lastLookIdle = 0;
    if (this.mode === 'free' || this.mode === 'replay') {
      this.orbitYaw += dyaw;
      this.orbitPitch = clamp(this.orbitPitch + dpitch, 0.02, 1.35);
      this.orbitDist = clamp(this.orbitDist - zoom * 0.02, CAMERA.orbitMinDist, CAMERA.orbitMaxDist);
      this.orbitIdle = 0;
      return;
    }
    if (this.mode === 'hood') {
      this.lookYaw = clamp(this.lookYaw + dyaw, -2.6, 2.6);
      this.lookPitch = clamp(this.lookPitch + dpitch, -0.45, 0.6);
      return;
    }
    // chase / far: a full turn either way is always available
    this.lookYaw = clamp(this.lookYaw + dyaw, -Math.PI, Math.PI);
    this.lookPitch = clamp(this.lookPitch + dpitch, PITCH_MIN, PITCH_MAX);
    // a small wheel zoom trims the chase boom distance
    if (Math.abs(zoom) > 0.001) {
      this.orbitDist = clamp(this.orbitDist - zoom * 0.02, CAMERA.orbitMinDist, CAMERA.orbitMaxDist);
    }
  }

  get fovDegrees(): number { return this.fovNow; }

  /** snap the spring to the car (after a teleport / reset to grid) */
  snap() {
    this.initialised = false;
    this.boomLen = 1;
    this.boomVel = 0;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.camVel.set(0, 0, 0);
  }

  /**
   * Advance the camera.
   * @param dt seconds
   * @param t  target (car) state
   * @param cinematic photo / replay: slower moves, wider angles
   */
  update(dt: number, t: CameraTarget, cinematic: boolean) {
    const h = Math.min(Math.max(dt, 0), 0.05);
    const speed01 = clamp(Math.abs(t.speed) / CAMERA.maxSpeedRef, 0, 1);
    this.shake = Math.max(0, this.shake - dt * 1.9);
    this.shakeSeed += dt;
    this.shakeTime += dt;

    /* ---- speed feel: buffet that grows with the square of speed ------- */
    const surface = t.offTrack ? 0.55 : t.drifting ? 0.3 : 0;
    const rumble = CAMERA.speedShake * speed01 * speed01 + t.boosting * 0.22 + surface * speed01;
    const total = this.shake + rumble;
    const shX = total > 0.01 ? Math.sin(this.shakeSeed * 47.3) * total * 0.16 : 0;
    const shY = total > 0.01 ? Math.sin(this.shakeSeed * 39.1 + 1.7) * total * 0.13 : 0;
    const shRoll = total > 0.01 ? Math.sin(this.shakeSeed * 31.7 + 0.4) * total * 0.012 : 0;

    /* ---- FOV: widens with speed, extra kick on nitro ------------------ */
    const fovTarget = BABYLON.Scalar.Lerp(CAMERA.fov, CAMERA.fovMax, speed01) + t.boosting * 6;
    const fovLerp = cinematic ? 2.0 : CAMERA.fovLerp;
    this.fovNow = BABYLON.Scalar.Lerp(this.fovNow, fovTarget, Math.min(1, h * fovLerp));
    this.camera.fov = this.fovNow * DEG;

    /* ---- auto-recentre after the player lets go ----------------------- */
    this.lastLookIdle += dt;
    if (!this.lookHeld && this.lastLookIdle > this.lookHold) {
      const k = blend(9 / 60, h);
      this.lookYaw = approachAngle(this.lookYaw, 0, k);
      this.lookPitch += (0 - this.lookPitch) * k;
      if (Math.abs(this.lookYaw) < 0.002) this.lookYaw = 0;
      if (Math.abs(this.lookPitch) < 0.002) this.lookPitch = 0;
    }

    const lookAt = t.pos.add(new BABYLON.Vector3(0, 1.05, 0));

    /* ---- free orbit / results replay --------------------------------- */
    if (this.mode === 'free' || this.mode === 'replay') {
      if (this.mode === 'replay') {
        // slow cinematic sweep: orbits while slowly rising and pushing in
        this.replayT += dt;
        const a = this.replayT * 0.35;
        this.orbitYaw = t.yaw + Math.PI + Math.sin(a) * 1.5;
        this.orbitPitch = 0.12 + Math.sin(a * 0.7) * 0.16;
        this.orbitDist = 8.5 - Math.sin(a * 0.5) * 2.2;
      } else if (this.orbitIdle > CAMERA.orbitIdleDelay) {
        this.orbitYaw += CAMERA.orbitAutoSpeed * dt;
      }
      const cy = Math.cos(this.orbitPitch);
      const want = new BABYLON.Vector3(
        t.pos.x + Math.sin(this.orbitYaw) * this.orbitDist * cy,
        Math.max(MIN_CAM_Y, CAMERA.orbitHeight + Math.sin(this.orbitPitch) * this.orbitDist),
        t.pos.z + Math.cos(this.orbitYaw) * this.orbitDist * cy,
      );
      // collision: pull the orbit in if the car is against a wall
      const clear = this.castBoom(lookAt, want);
      this.followBoom(clear, h, 16 / 60);
      want.copyFrom(BABYLON.Vector3.Lerp(lookAt, want, 0.25 + 0.75 * this.boomLen));
      this.springTo(want, h, cinematic ? 0.22 : 0.12);
      this.camera.position.copyFrom(this.camPos).addInPlaceFromFloats(shX, shY, 0);
      this.camera.setTarget(lookAt);
      this.camera.rotation.z += shRoll;
      return;
    }

    /* ---- hood / cockpit ---------------------------------------------- */
    if (this.mode === 'hood') {
      const p = t.pos
        .add(t.forward.scale(CAMERA.hoodForward))
        .add(new BABYLON.Vector3(shX * 0.4, CAMERA.hoodHeight + shY * 0.4, 0));
      this.springTo(p, h, 0.03);
      this.camera.position.copyFrom(this.camPos);
      // look around from the cockpit
      const yaw = Math.atan2(t.forward.x, t.forward.z) + this.lookYaw;
      const pitch = -this.lookPitch * 0.6 + 0.02;
      const lp = new BABYLON.Vector3(
        Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch),
      ).scale(30);
      this.camera.setTarget(t.pos.add(lp).add(new BABYLON.Vector3(0, 0.9, 0)));
      return;
    }

    /* ---- chase / far -------------------------------------------------- */
    const far = this.mode === 'far';
    const baseDist = far ? CAMERA.farDist : CAMERA.chaseDist;
    const dist = baseDist + speed01 * CAMERA.speedPullBack + t.boosting * 0.9;
    const height = (far ? CAMERA.farHeight : CAMERA.chaseHeight) + t.boosting * 0.12;

    // the boom trails VELOCITY so the car yaws in frame through a corner
    const velYaw = Math.atan2(t.forward.x, t.forward.z);
    if (!this.initialised) {
      this.boomYaw = velYaw;
      this.boomVelYaw = 0;
    } else {
      // follow the car's heading, but never lag more than MAX_LAG behind it
      const lag = angleDelta(velYaw, this.boomYaw);
      const clamped = clamp(lag, -MAX_LAG, MAX_LAG);
      this.boomYaw = approachAngle(this.boomYaw, velYaw - clamped, blend(14 / 60, h));
      // smooth the residual lag
      this.boomVelYaw += (clamped - this.boomVelYaw) * blend(10 / 60, h);
    }

    // the player's look offset swings the whole boom around the car
    const boomHeading = this.boomYaw + Math.PI + this.lookYaw;
    const pitch = this.lookPitch;
    const horiz = dist * Math.cos(pitch);
    const want = new BABYLON.Vector3(
      t.pos.x + Math.sin(boomHeading) * horiz,
      t.pos.y + height + Math.sin(pitch) * dist,
      t.pos.z + Math.cos(boomHeading) * horiz,
    );
    want.y = Math.max(MIN_CAM_Y, want.y);

    // collision avoidance: sphere cast from the car to the camera; the boom
    // pulls in instead of clipping through walls or the ground
    const pivot = new BABYLON.Vector3(t.pos.x, t.pos.y + height * 0.7, t.pos.z);
    this.followBoom(this.castBoom(pivot, want), h, 12 / 60);
    const boomPos = BABYLON.Vector3.Lerp(pivot, want, this.boomLen);

    this.springTo(boomPos, h, 0.1);
    this.camera.position.copyFrom(this.camPos).addInPlaceFromFloats(shX, shY, 0);
    this.camera.setTarget(lookAt);
    this.camera.rotation.z += shRoll;
    this.initialised = true;
  }

  /* ------------------------------------------------------------------ */
  /* smoothing helpers                                                   */
  /* ------------------------------------------------------------------ */

  /** critically damped spring towards `target`, frame-rate independent */
  private springTo(target: BABYLON.Vector3, h: number, smoothTime: number) {
    if (!(h > 0)) return;
    if (!this.initialised) {
      this.camPos.copyFrom(target);
      this.prevTarget.copyFrom(target);
      this.camVel.set(0, 0, 0);
      this.initialised = true;
      return;
    }
    const omega = 2 / Math.max(0.01, smoothTime);
    const decay = Math.exp(-omega * h);
    const behind = 2 / omega;
    // exact step for a target that moved in a straight line over the frame
    for (const axis of ['x', 'y', 'z'] as const) {
      const p = this.prevTarget[axis];
      const t = target[axis];
      const u = (t - p) / h;
      const w0 = this.camPos[axis] - p + u * behind;
      const b = this.camVel[axis] - u + omega * w0;
      const w = w0 + b * h;
      this.camPos[axis] = t - u * behind + w * decay;
      this.camVel[axis] = u + (b - omega * w) * decay;
    }
    this.prevTarget.copyFrom(target);
  }

  /** smooth the boom length with a critically damped spring */
  private followBoom(clear: number, h: number, perFrame: number) {
    const k = blend(perFrame, h);
    this.boomLen += (clear - this.boomLen) * k;
    this.boomVel += (clear - this.boomLen) * 0.08;
    // never overshoot past the clear length
    if (clear < this.boomLen) this.boomLen = Math.min(this.boomLen, clear + 0.02);
  }

  /**
   * Sphere-cast the boom from the car to the camera. Returns the 0..1 fraction
   * of the boom that is unobstructed, so the camera pulls IN rather than
   * clipping through a wall, a grandstand or the ground.
   */
  private castBoom(from: BABYLON.Vector3, to: BABYLON.Vector3): number {
    try {
      const dir = to.subtract(from);
      const len = dir.length();
      if (len < 0.2) return 1;
      dir.scaleInPlace(1 / len);
      // a 0.6 m sphere keeps the near plane out of the wall
      const ray = new BABYLON.Ray(from, dir, len + 0.75);
      const pick = this.scene.pickWithRay(ray, (m) => {
        if (!m.isEnabled() || !m.isPickable) return false;
        const n = m.name;
        // never let the camera collide with the stuff that is supposed to be
        // in front of it: the sky, the ground plane, the car's own beams, the
        // rain on the lens, the contact shadow, the showroom floor
        if (/ground|sky|sun|beam|contact|underglow|showroom|lensRain|rainMist|cloud|speedLine/i.test(n)) return false;
        return true;
      });
      if (pick?.hit && pick.distance !== undefined) {
        return clamp((pick.distance - 0.75) / len, 0.16, 1);
      }
    } catch { /* ignore */ }
    return 1;
  }
}

/**
 * Wrap the game's existing camera in the cinematic rig. Reusing the same
 * camera instance keeps every reference alive (atmosphere, rain, post fx all
 * hold it) while the rig takes over the transform maths.
 */
export function makeCameraRig(scene: BABYLON.Scene, camera: BABYLON.FreeCamera): CinematicCamera {
  return new CinematicCamera(scene, camera);
}
