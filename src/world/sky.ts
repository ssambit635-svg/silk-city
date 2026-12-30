import * as THREE from 'three';
import { CONFIG, clamp } from '../config';

/*
 * Sky dome (gradient shader + sun glow), sun directional light and hemisphere
 * fill. One CONFIG.day.time value (0..1) drives everything:
 *   0.25 sunrise · 0.5 noon · 0.75 sunset · 0/1 midnight.
 * Change the value in config.ts to jump to any time of day.
 */
const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}`;
const SKY_FRAG = `
varying vec3 vDir;
uniform vec3 topColor;
uniform vec3 horizonColor;
uniform vec3 sunColor;
uniform vec3 sunDir;
void main() {
  float h = clamp(vDir.y, -0.12, 1.0);
  float t = pow(max(h, 0.0), 0.55);
  vec3 col = mix(horizonColor, topColor, t);
  float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
  col += sunColor * (pow(s, 220.0) * 1.4 + pow(s, 6.0) * 0.28);
  gl_FragColor = vec4(col, 1.0);
}`;

const DAY = {
  top: new THREE.Color('#4f8fc9'),
  horizon: new THREE.Color('#cfe4ef'),
  sun: new THREE.Color('#ffd9a8'), // warmer than pure white
  fog: new THREE.Color('#c3d9e6'),
};
const DUSK = {
  top: new THREE.Color('#4a5a8a'),
  horizon: new THREE.Color('#ffb37a'),
  sun: new THREE.Color('#ff9a3c'),
  fog: new THREE.Color('#e8b48a'),
};
const NIGHT = {
  top: new THREE.Color('#101a30'),
  horizon: new THREE.Color('#2a3854'),
  sun: new THREE.Color('#8fa8d8'),
  fog: new THREE.Color('#22304a'),
};

const DAY_GROUND = new THREE.Color('#66796a'); // cool grey-green bounce
const NIGHT_GROUND = new THREE.Color('#2e3a44');

export class Sky {
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  /** Unit vector pointing from scene toward the sun. */
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  private uniforms: {
    topColor: { value: THREE.Color };
    horizonColor: { value: THREE.Color };
    sunColor: { value: THREE.Color };
    sunDir: { value: THREE.Vector3 };
  };

  constructor(scene: THREE.Scene) {
    this.uniforms = {
      topColor: { value: new THREE.Color() },
      horizonColor: { value: new THREE.Color() },
      sunColor: { value: new THREE.Color() },
      sunDir: { value: this.sunDir },
    };
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(2600, 24, 14), skyMat);
    dome.frustumCulled = false;
    scene.add(dome);

    this.sun = new THREE.DirectionalLight('#fff1d6', 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(CONFIG.shadow.mapSize, CONFIG.shadow.mapSize);
    const ext = CONFIG.shadow.extent;
    const sc = this.sun.shadow.camera;
    sc.left = -ext;
    sc.right = ext;
    sc.top = ext;
    sc.bottom = -ext;
    sc.near = 10;
    sc.far = 520;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.35;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight('#bcd8ff', '#5f7268', 0.8); // cool ground vs warm sun = contrast
    scene.add(this.hemi);

    scene.fog = new THREE.FogExp2(new THREE.Color('#c3d9e6'), CONFIG.atmosphere.fogDensity);
    this.applyTime(CONFIG.day.time);
  }

  applyTime(t: number): void {
    // phi: 0 at sunrise, PI/2 at noon, PI at sunset, -PI/2 at midnight.
    const phi = (t - 0.25) * Math.PI * 2;
    const elevRaw = Math.sin(phi); // -1..1, drives day/night blending
    const elev = elevRaw * CONFIG.atmosphere.sunElevationScale; // lower arc → longer shadows
    const azim = Math.cos(phi);
    this.sunDir.set(azim * 0.85, Math.max(elev, -0.6), 0.42).normalize();

    const dayF = clamp((elevRaw - -0.06) / 0.4, 0, 1); // 0 night → 1 day
    const duskF = clamp(1 - Math.abs(elevRaw - 0.12) / 0.22, 0, 1) * (1 - dayF * 0.35);

    const top = this.uniforms.topColor.value.copy(NIGHT.top).lerp(DAY.top, dayF).lerp(DUSK.top, duskF * 0.6);
    const horizon = this.uniforms.horizonColor.value.copy(NIGHT.horizon).lerp(DAY.horizon, dayF).lerp(DUSK.horizon, duskF);
    this.uniforms.sunColor.value.copy(NIGHT.sun).lerp(DAY.sun, dayF).lerp(DUSK.sun, duskF);

    this.sun.color.copy(this.uniforms.sunColor.value);
    this.sun.intensity = 0.12 + dayF * 3.1;
    this.hemi.intensity = 0.22 + dayF * 0.75;
    this.hemi.color.copy(top).lerp(new THREE.Color('#ffffff'), 0.35);
    this.hemi.groundColor.copy(NIGHT_GROUND).lerp(DAY_GROUND, dayF);

    const fog = (this.sunFogTarget = this.sunFogTarget ?? new THREE.Color());
    fog.copy(NIGHT.fog).lerp(DAY.fog, dayF).lerp(DUSK.fog, duskF * 0.8);
    if (this.sceneFog) this.sceneFog.color.copy(fog);
  }

  private sunFogTarget: THREE.Color | null = null;
  private sceneFog: THREE.Fog | null = null;

  /** Called by Game after construction so fog colour tracks the sky. */
  bindFog(scene: THREE.Scene) {
    if (scene.fog instanceof THREE.Fog) {
      this.sceneFog = scene.fog;
      this.applyTime(CONFIG.day.time);
    }
  }

  /** Places the shadow frustum around a focus point (player/horse). */
  updateShadowFocus(focus: THREE.Vector3) {
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 240);
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();
  }
}
