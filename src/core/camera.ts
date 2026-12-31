import * as THREE from 'three';
import { CONFIG, clamp, damp } from '../config';
import type { Heightfield } from '../world/heightfield';
import { CAMERA_FAR } from '../world/demdata';

/*
 * Third-person follow camera.
 * yaw/pitch are driven by mouse or right-side touch drag (see Input).
 * Distance eases between the on-foot and mounted values from config,
 * so the camera noticeably pulls back on horseback.
 */
export class FollowCamera {
  readonly camera: THREE.PerspectiveCamera;
  yaw = Math.PI; // behind the spawn facing
  pitch = 0.32;
  distance: number = CONFIG.camera.footDistance;

  private focus = new THREE.Vector3();
  private smoothed = new THREE.Vector3();
  private desired = new THREE.Vector3();
  private initialized = false;

  constructor(aspect: number) {
    // Far plane: 4500 procedural; DEM mode raises it (12000) so the real
    // volcano (up to ~8 km away) stays in frame — see world/demdata.ts.
    this.camera = new THREE.PerspectiveCamera(58, aspect, 0.3, CAMERA_FAR);
  }

  /** Forward (horizontal) unit vector the camera is looking along. */
  forwardXZ(out: THREE.Vector3): THREE.Vector3 {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }
  rightXZ(out: THREE.Vector3): THREE.Vector3 {
    // Screen right = forward x up (right-handed): (-cosYaw, 0, sinYaw).
    // (The previous +cos/-sin was the exact negation: D went screen-left.)
    return out.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
  }

  update(
    target: THREE.Vector3,
    mounted: boolean,
    lookDX: number,
    lookDY: number,
    dt: number,
    heights: Heightfield,
  ) {
    this.yaw -= lookDX;
    this.pitch = clamp(this.pitch + lookDY, CONFIG.camera.pitchMin, CONFIG.camera.pitchMax);

    const distTarget = mounted ? CONFIG.camera.rideDistance : CONFIG.camera.footDistance;
    const heightTarget = mounted ? CONFIG.camera.rideHeight : CONFIG.camera.footHeight;
    this.distance = damp(this.distance, distTarget, 3.5, dt);

    // Focus point sits above the actor; the smoothed point lags behind turns
    // slightly, which is what makes the follow feel weighty instead of rigid.
    this.focus.set(target.x, target.y + heightTarget, target.z);
    if (!this.initialized) {
      this.smoothed.copy(this.focus);
      this.initialized = true;
    } else {
      const k = 1 - Math.exp(-CONFIG.camera.followLerp * dt);
      this.smoothed.lerp(this.focus, k);
    }

    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    // Camera offset: behind the yaw direction, raised by pitch.
    this.desired.set(
      this.smoothed.x - Math.sin(this.yaw) * cp * this.distance,
      this.smoothed.y + sp * this.distance,
      this.smoothed.z - Math.cos(this.yaw) * cp * this.distance,
    );
    // Never sink below the terrain (hills behind the camera).
    const groundY = heights.heightAt(this.desired.x, this.desired.z) + 0.7;
    if (this.desired.y < groundY) this.desired.y = groundY;

    this.camera.position.copy(this.desired);
    this.camera.lookAt(this.smoothed.x, this.smoothed.y + 0.35, this.smoothed.z);
  }

  resize(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
