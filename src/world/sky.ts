import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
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
  col += sunColor * (pow(s, 220.0) * 0.85 + pow(s, 6.0) * 0.12);
  gl_FragColor = vec4(col, 1.0);
}`;

const DAY = {
  top: new THREE.Color('#4f8fc9'),
  horizon: new THREE.Color('#cfe4ef'),
  sun: new THREE.Color('#ffd9a8'), // warmer than pure white
  fog: new THREE.Color('#b7c9d6'), // soft blue-grey distance haze
};
const DUSK = {
  top: new THREE.Color('#4a5a8a'),
  horizon: new THREE.Color('#ffb37a'),
  sun: new THREE.Color('#ff9a3c'),
  fog: new THREE.Color('#e6bd93'),
};
const NIGHT = {
  top: new THREE.Color('#101a30'),
  horizon: new THREE.Color('#2a3854'),
  sun: new THREE.Color('#8fa8d8'),
  fog: new THREE.Color('#22304a'),
};

const DAY_GROUND = new THREE.Color('#66796a'); // cool grey-green bounce
const FOG_BLUEGREY = new THREE.Color('#b4c6d4'); // golden-hour distance gets a blue-grey lift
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
  private cloudTex: THREE.Texture | null = null;
  private dome: THREE.Mesh | null = null;
  private cloudMesh: THREE.Mesh | null = null;

  constructor(scene: THREE.Scene, renderer?: THREE.WebGLRenderer) {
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
    this.dome = dome;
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

    scene.fog = new THREE.FogExp2(new THREE.Color('#b7c9d6'), CONFIG.atmosphere.fogDensity);
    this.applyTime(CONFIG.day.time);
    if (renderer) this.installEnvironment(scene, renderer);
    this.buildClouds(scene);
  }

  /**
   * Procedural HDRI: a 1024x512 half-float equirect (self-authored at boot —
   * no downloaded asset, zero asset weight, CC0 by construction) built from
   * the current sky gradient + a hot sun disc, prefiltered through PMREM and
   * installed as scene.environment. This is what gives water/rock/props real
   * sky reflections and soft sky-light fill under the golden-hour grade.
   */
  private installEnvironment(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    const W = 1024;
    const H = 512;
    const data = new Uint16Array(W * H * 4);
    const top = this.uniforms.topColor.value;
    const horizon = this.uniforms.horizonColor.value;
    const sun = this.uniforms.sunColor.value;
    const ground = this.hemi.groundColor;
    const sunDir = this.sunDir.clone().normalize();
    const sunFlat = new THREE.Vector2(sunDir.x, sunDir.z).normalize();
    const col = new THREE.Color();
    for (let j = 0; j < H; j++) {
      const v = j / (H - 1); // 0 = bottom (nadir), 1 = top (zenith) for DataTexture rows
      const el = (v - 0.5) * Math.PI;
      const cy = Math.sin(el);
      const ch = Math.cos(el);
      for (let i = 0; i < W; i++) {
        const th = ((i / (W - 1)) - 0.5) * Math.PI * 2;
        const dir = new THREE.Vector3(ch * Math.cos(th), cy, ch * Math.sin(th));
        if (dir.y >= 0) {
          col.copy(horizon).lerp(top, Math.pow(dir.y, 0.55));
        } else {
          col.copy(horizon).lerp(ground, clamp(-dir.y * 1.8, 0, 1));
        }
        const sd = Math.max(dir.dot(sunDir), 0);
        const flatLen = Math.hypot(dir.x, dir.z);
        const az = flatLen > 0.001 ? Math.max((dir.x * sunFlat.x + dir.z * sunFlat.y) / flatLen, 0) : 0;
        const warmBand = Math.pow(az, 3) * Math.exp(-Math.abs(dir.y) * 6) * 0.45;
        const disc = Math.pow(sd, 700) * 7 + Math.pow(sd, 24) * 0.7 + Math.pow(sd, 4) * 0.18;
        const boost = disc + warmBand;
        col.r += sun.r * boost;
        col.g += sun.g * boost;
        col.b += sun.b * boost;
        const o = (j * W + i) * 4;
        data[o] = THREE.DataUtils.toHalfFloat(Math.max(col.r, 0));
        data[o + 1] = THREE.DataUtils.toHalfFloat(Math.max(col.g, 0));
        data[o + 2] = THREE.DataUtils.toHalfFloat(Math.max(col.b, 0));
        data[o + 3] = THREE.DataUtils.toHalfFloat(1);
      }
    }
    const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromEquirectangular(tex);
    scene.environment = envRT.texture;
    scene.environmentIntensity = CONFIG.sky.environmentIntensity;
    pmrem.dispose();
    tex.dispose();
  }

  /** Soft cloud decks: ONE merged draw of horizontal alpha planes over the peaks, texture-scrolled to drift. */
  private buildClouds(scene: THREE.Scene) {
    if (typeof document === 'undefined') return; // headless harness: no canvas
    const cnv = document.createElement('canvas');
    cnv.width = 256;
    cnv.height = 128;
    const ctx = cnv.getContext('2d')!;
    let s = 2027;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const blob = (x: number, y: number, r: number, a: number) => {
      for (const ox of [-256, 0, 256]) {
        const g = ctx.createRadialGradient(x + ox, y, 0, x + ox, y, r);
        g.addColorStop(0, `rgba(255,252,248,${a})`);
        g.addColorStop(0.55, `rgba(255,248,238,${a * 0.45})`);
        g.addColorStop(1, 'rgba(255,248,238,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x + ox, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    for (let i = 0; i < 38; i++) {
      blob(rnd() * 256, 34 + rnd() * 60, 16 + rnd() * 34, 0.32 + rnd() * 0.4);
    }
    const tex = new THREE.CanvasTexture(cnv);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cloudTex = tex;

    const base = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const parts: THREE.BufferGeometry[] = [];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    for (let i = 0; i < CONFIG.sky.cloudCount; i++) {
      const x = (rnd() * 2 - 1) * 1250;
      const z = (rnd() * 2 - 1) * 1250;
      const y = CONFIG.sky.cloudHeight + (rnd() * 2 - 1) * (CONFIG.sky.cloudHeightSpread / 2);
      const len = 260 + rnd() * 280;
      const wid = 90 + rnd() * 130;
      e.set(0, rnd() * Math.PI * 2, 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(len, 1, wid));
      const g = base.clone();
      g.applyMatrix4(m4);
      parts.push(g);
    }
    const geo = mergeGeometries(parts, false)!;
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: CONFIG.sky.cloudOpacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      color: new THREE.Color('#ffe9d2'),
    });
    const mesh = new THREE.Mesh(geo, mat);
    this.cloudMesh = mesh;
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  /** Per-frame sky animation (cloud drift). Called by Game with the frame dt. */
  tick(dt: number) {
    if (this.cloudTex) {
      this.cloudTex.offset.x = (this.cloudTex.offset.x + dt * CONFIG.sky.cloudDriftSpeed * 0.0032) % 1;
    }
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
    const goldenF = clamp(1 - Math.abs(elevRaw - 0.31) / 0.3, 0, 1); // peaks near the default ~0.70 time

    const top = this.uniforms.topColor.value.copy(NIGHT.top).lerp(DAY.top, dayF).lerp(DUSK.top, duskF * 0.6).lerp(DUSK.top, goldenF * 0.3);
    const horizon = this.uniforms.horizonColor.value.copy(NIGHT.horizon).lerp(DAY.horizon, dayF).lerp(DUSK.horizon, duskF).lerp(DUSK.horizon, goldenF * 0.55);
    this.uniforms.sunColor.value.copy(NIGHT.sun).lerp(DAY.sun, dayF).lerp(DUSK.sun, duskF).lerp(DUSK.sun, goldenF * 0.45);

    this.sun.color.copy(this.uniforms.sunColor.value);
    this.sun.intensity = 0.12 + dayF * 3.0 + goldenF * 0.65;
    this.hemi.intensity = 0.18 + dayF * 0.5; // PMREM env now carries part of the sky fill
    this.hemi.color.copy(top).lerp(new THREE.Color('#ffffff'), 0.35);
    this.hemi.groundColor.copy(NIGHT_GROUND).lerp(DAY_GROUND, dayF);

    const fog = (this.sunFogTarget = this.sunFogTarget ?? new THREE.Color());
    fog.copy(NIGHT.fog).lerp(DAY.fog, dayF).lerp(DUSK.fog, duskF * 0.8).lerp(FOG_BLUEGREY, goldenF * 0.35);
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
    // Keep the sky dome and cloud decks centred on the roaming player.
    this.dome?.position.copy(focus);
    this.cloudMesh?.position.set(focus.x, 0, focus.z);
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 240);
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();
  }
}
