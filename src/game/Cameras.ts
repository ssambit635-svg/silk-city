import * as BABYLON from '@babylonjs/core';
import { CAMERA } from './config';

/*
 * Cinematic camera system.
 *
 * Modes:
 *   chase   — damped third-person follow, pulls back and widens with speed
 *   free    — unrestricted 360° orbit around the car (drag anywhere, wheel to
 *             zoom, slow auto-turntable when idle)
 *   far     — wide broadcast-style follow
 *   hood    — cockpit / hood view
 *   replay  — cinematic fly-around used while the results panel is up
 *
 * The chase and far cameras also do a sphere-cast against the world so the
 * camera never sinks into a barrier, grandstand or the terrain.
 */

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

export class CinematicCamera {
  scene: BABYLON.Scene;
  camera: BABYLON.FreeCamera;
  mode: CamMode = 'chase';

  /** free / orbit state */
  orbitYaw = 0;
  orbitPitch = 0.14;
  orbitDist = CAMERA.orbitDist;
  orbitIdle = 0;

  /** mouse-look offsets for the player camera (chase / far / hood) */
  lookYaw = 0;
  lookPitch = 0;
  private lookIdle = 0;
  /** how long the player can leave the camera alone before it recentres (s) */
  lookHold = 1.4;

  /** damping state */
  private camPos = new BABYLON.Vector3();
  private fovNow = CAMERA.fov;
  private shake = 0;
  private shakeSeed = 0;
  private replayT = 0;
  private collisionLen = 1;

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
    if (target && (mode === 'free' || mode === 'replay')) {
      this.orbitYaw = target.yaw + Math.PI;
      this.orbitPitch = 0.16;
      this.orbitDist = mode === 'replay' ? 9.5 : CAMERA.orbitDist;
      this.orbitIdle = 0;
    }
    if (mode === 'replay') this.replayT = 0;
    // switching camera drops any head-turn offsets straight away
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.lookIdle = 999;
  }

  /** called by the input layer while the user drags */
  dragOrbit(dyaw: number, dpitch: number, zoom: number) {
    if (this.mode === 'free' || this.mode === 'replay') {
      this.orbitYaw += dyaw;
      this.orbitPitch = Math.max(-0.35, Math.min(1.15, this.orbitPitch + dpitch));
      this.orbitDist = Math.max(CAMERA.orbitMinDist, Math.min(CAMERA.orbitMaxDist, this.orbitDist + zoom));
      this.orbitIdle = 0;
      return;
    }
    // main camera (chase / far / hood): moving the mouse turns your head —
    // the camera orbits around the car and recentres when you let go
    this.lookYaw = Math.max(-2.4, Math.min(2.4, this.lookYaw + dyaw));
    this.lookPitch = Math.max(-0.5, Math.min(0.78, this.lookPitch + dpitch));
    this.lookIdle = 0;
  }

  /** true while the player is looking around in the main camera */
  get lookingAround(): boolean {
    return Math.abs(this.lookYaw) > 0.002 || Math.abs(this.lookPitch) > 0.002;
  }

  get fovDegrees(): number { return this.fovNow; }

  /**
   * Advance the camera.
   * @param dt seconds
   * @param t  target (car) state
   * @param cinematic photo/replay: slower moves, wider angles
   */
  update(dt: number, t: CameraTarget, cinematic: boolean) {
    const speed01 = Math.min(1, Math.abs(t.speed) / CAMERA.maxSpeedRef);
    this.shake = Math.max(0, this.shake - dt * 1.9);
    this.shakeSeed += dt;

    // road-condition shake: kerbs/off-track rattle, more at speed
    const surface = t.offTrack ? 0.55 : t.drifting ? 0.3 : 0;
    const rumble = CAMERA.speedShake * speed01 * speed01 + t.boosting * 0.22 + surface * speed01;
    const total = this.shake + rumble;
    const shX = total > 0.01 ? Math.sin(this.shakeSeed * 47.3) * total * 0.16 : 0;
    const shY = total > 0.01 ? Math.sin(this.shakeSeed * 39.1 + 1.7) * total * 0.13 : 0;
    const shRoll = total > 0.01 ? Math.sin(this.shakeSeed * 31.7 + 0.4) * total * 0.012 : 0;

    // FOV: widens with speed, extra kick on nitro
    const fovTarget = BABYLON.Scalar.Lerp(CAMERA.fov, CAMERA.fovMax, speed01) + t.boosting * 6;
    const fovLerp = cinematic ? 2.0 : CAMERA.fovLerp;
    this.fovNow = BABYLON.Scalar.Lerp(this.fovNow, fovTarget, Math.min(1, dt * fovLerp));
    this.camera.fov = this.fovNow * (Math.PI / 180);

    const lookAt = t.pos.add(new BABYLON.Vector3(0, 1.05, 0));

    // mouse-look recentres when the player stops moving the mouse
    this.lookIdle += dt;
    if (this.lookIdle > this.lookHold) {
      const k = 1 - Math.exp(-3.5 * dt);
      this.lookYaw += (0 - this.lookYaw) * k;
      this.lookPitch += (0 - this.lookPitch) * k;
    }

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
        CAMERA.orbitHeight + Math.sin(this.orbitPitch) * this.orbitDist,
        t.pos.z + Math.cos(this.orbitYaw) * this.orbitDist * cy,
      );
      const k = 1 - Math.exp(-(cinematic ? 5 : 9) * dt);
      this.camPos = BABYLON.Vector3.Lerp(this.camPos, want, k);
      this.camera.position.copyFrom(this.camPos).addInPlace(new BABYLON.Vector3(shX, shY, 0));
      this.camera.setTarget(lookAt);
      this.camera.rotation.z += shRoll;
      return;
    }

    if (this.mode === 'hood') {
      const p = t.pos
        .add(t.forward.scale(CAMERA.hoodForward))
        .add(new BABYLON.Vector3(shX * 0.4, CAMERA.hoodHeight + shY * 0.4, 0));
      const k = 1 - Math.exp(-22 * dt);
      this.camPos = BABYLON.Vector3.Lerp(this.camPos, p, k);
      this.camera.position.copyFrom(this.camPos);
      // look around from the cockpit: rotate the look target by the offsets
      const yaw = Math.atan2(t.forward.x, t.forward.z) + this.lookYaw;
      const pitch = -this.lookPitch * 0.6 + 0.02;
      const lp = new BABYLON.Vector3(
        Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch),
      ).scale(30);
      this.camera.setTarget(t.pos.add(lp).add(new BABYLON.Vector3(0, 0.9, 0)));
      return;
    }

    // ---- chase / far ------------------------------------------------------
    const far = this.mode === 'far';
    const dist = (far ? CAMERA.farDist : CAMERA.chaseDist) + speed01 * CAMERA.speedPullBack + t.boosting * 0.9;
    const height = (far ? CAMERA.farHeight : CAMERA.chaseHeight) + t.boosting * 0.12;
    // mouse-look: swing the boom around the car instead of pointing straight back
    const boomYaw = Math.atan2(t.forward.x, t.forward.z) + Math.PI + this.lookYaw;
    const horiz = dist * Math.cos(this.lookPitch * 0.8);
    const want = new BABYLON.Vector3(
      t.pos.x + Math.sin(boomYaw) * horiz,
      t.pos.y + height + Math.sin(this.lookPitch * 0.8) * dist,
      t.pos.z + Math.cos(boomYaw) * horiz,
    );

    // collision avoidance: shorten the boom if the line from the car to the
    // camera hits geometry
    const hit = this.castBoom(new BABYLON.Vector3(t.pos.x, height * 0.85, t.pos.z), want);
    this.collisionLen += (hit - this.collisionLen) * Math.min(1, dt * 14);
    const boomPos = BABYLON.Vector3.Lerp(
      new BABYLON.Vector3(t.pos.x, height * 0.85 + 0.6, t.pos.z),
      want,
      Math.max(0.25, this.collisionLen),
    );

    const k = 1 - Math.exp(-CAMERA.lerp * dt);
    this.camPos = BABYLON.Vector3.Lerp(this.camPos, boomPos, k);
    this.camera.position.copyFrom(this.camPos).addInPlace(new BABYLON.Vector3(shX, shY, 0));
    this.camera.setTarget(lookAt);
    this.camera.rotation.z += shRoll;
  }

  /** returns 0..1 fraction of the boom that is unobstructed */
  private castBoom(from: BABYLON.Vector3, to: BABYLON.Vector3): number {
    try {
      const dir = to.subtract(from);
      const len = dir.length();
      if (len < 0.1) return 1;
      dir.scaleInPlace(1 / len);
      const ray = new BABYLON.Ray(from, dir, len + 0.6);
      const pick = this.scene.pickWithRay(ray, (m) => {
        if (!m.isEnabled() || !m.isPickable) return false;
        const n = m.name;
        if (/ground|sky|sun|beam|contact|underglow/i.test(n)) return false;
        return true;
      });
      if (pick?.hit && pick.distance !== undefined) {
        return Math.max(0.2, (pick.distance - 0.8) / len);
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
