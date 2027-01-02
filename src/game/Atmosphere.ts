import * as BABYLON from '@babylonjs/core';
import { paintSunsetPanorama } from './Sky';

/*
 * Atmosphere: sky, sun, fog, image-based lighting and colour grading, all
 * driven by one weather preset. Changing preset rebuilds the sky panorama, the
 * environment cubemap (which is what PBR materials reflect), the sun/sky
 * lights, the fog and the grading curve — so "golden hour" really is a
 * different lighting setup, not an orange tint.
 */

export type WeatherKey = 'golden' | 'day' | 'overcast' | 'rain' | 'night' | 'winter';

export interface WeatherPreset {
  key: WeatherKey;
  label: string;
  /** sun direction in world space (unit) */
  sunDir: [number, number, number];
  sunColor: [number, number, number];
  sunIntensity: number;
  /** ambient/sky fill */
  skyColor: [number, number, number];
  groundColor: [number, number, number];
  skyIntensity: number;
  /** horizon haze + fog */
  fogColor: [number, number, number];
  fogDensity: number;
  fogMode: BABYLON.Scene['fogMode'];
  // sky panorama palette
  cloudAmount: number;
  cloudColor: [number, number, number];
  /** colour grading */
  exposure: number;
  contrast: number;
  saturation: number;
  vignette: number;
  bloomWeight: number;
  bloomThreshold: number;
  /** environment (IBL) strength */
  envIntensity: number;
  /** air temperature in °C (drives winter snow) */
  temp: number;
  // precipitation
  precipitation: 'none' | 'rain' | 'snow';
  precipRate: number;
}

export const WEATHER: Record<WeatherKey, WeatherPreset> = {
  golden: {
    key: 'golden',
    label: 'GOLDEN HOUR',
    sunDir: [-0.62, 0.29, -0.55],
    sunColor: [1.0, 0.74, 0.46],
    sunIntensity: 2.5,
    skyColor: [1.0, 0.86, 0.72],
    groundColor: [0.30, 0.26, 0.20],
    skyIntensity: 0.62,
    fogColor: [0.93, 0.66, 0.45],
    fogDensity: 0.0013,
    fogMode: BABYLON.Scene.FOGMODE_EXP2,
    cloudAmount: 0.55,
    cloudColor: [1.0, 0.72, 0.52],
    exposure: 1.04,
    contrast: 1.1,
    saturation: 1.02,
    vignette: 1.1,
    bloomWeight: 0.18,
    bloomThreshold: 0.85,
    envIntensity: 0.95,
    temp: 22,
    precipitation: 'none',
    precipRate: 0,
  },
  day: {
    key: 'day',
    label: 'CLEAR SUNNY',
    sunDir: [-0.30, 0.82, -0.40],
    sunColor: [1.0, 0.93, 0.84],
    sunIntensity: 3.4,
    skyColor: [0.86, 0.92, 1.0],
    groundColor: [0.34, 0.32, 0.28],
    skyIntensity: 0.78,
    fogColor: [0.72, 0.83, 0.95],
    fogDensity: 0.0007,
    fogMode: BABYLON.Scene.FOGMODE_EXP2,
    cloudAmount: 0.26,
    cloudColor: [1.0, 0.98, 0.94],
    exposure: 1.0,
    contrast: 1.05,
    saturation: 1.0,
    vignette: 0.8,
    bloomWeight: 0.1,
    bloomThreshold: 0.93,
    envIntensity: 1.0,
    temp: 31,
    precipitation: 'none',
    precipRate: 0,
  },
  overcast: {
    key: 'overcast',
    label: 'OVERCAST',
    sunDir: [-0.45, 0.52, -0.40],
    sunColor: [0.78, 0.82, 0.88],
    sunIntensity: 1.15,
    skyColor: [0.78, 0.82, 0.88],
    groundColor: [0.28, 0.28, 0.29],
    skyIntensity: 1.25,
    fogColor: [0.62, 0.65, 0.69],
    fogDensity: 0.0024,
    fogMode: BABYLON.Scene.FOGMODE_EXP2,
    cloudAmount: 1.0,
    cloudColor: [0.74, 0.76, 0.8],
    exposure: 1.14,
    contrast: 0.92,
    saturation: 0.86,
    vignette: 0.7,
    bloomWeight: 0.06,
    bloomThreshold: 0.95,
    envIntensity: 0.85,
    temp: 14,
    precipitation: 'none',
    precipRate: 0,
  },
  rain: {
    key: 'rain',
    label: 'HEAVY RAIN',
    sunDir: [-0.35, 0.34, -0.30],
    sunColor: [0.6, 0.66, 0.72],
    sunIntensity: 0.55,
    skyColor: [0.30, 0.35, 0.42],
    groundColor: [0.09, 0.10, 0.12],
    skyIntensity: 0.62,
    fogColor: [0.19, 0.22, 0.27],
    fogDensity: 0.0038,
    fogMode: BABYLON.Scene.FOGMODE_EXP2,
    cloudAmount: 1.0,
    cloudColor: [0.26, 0.29, 0.33],
    exposure: 1.02,
    contrast: 1.06,
    saturation: 0.88,
    vignette: 0.95,
    bloomWeight: 0.07,
    bloomThreshold: 0.86,
    envIntensity: 0.5,
    temp: 9,
    precipitation: 'rain',
    precipRate: 1,
  },
  night: {
    key: 'night',
    label: 'MIDNIGHT',
    sunDir: [-0.30, 0.55, -0.42],
    sunColor: [0.42, 0.52, 0.78],
    sunIntensity: 0.34,
    skyColor: [0.10, 0.13, 0.22],
    groundColor: [0.025, 0.028, 0.04],
    skyIntensity: 0.5,
    fogColor: [0.045, 0.055, 0.09],
    fogDensity: 0.0044,
    fogMode: BABYLON.Scene.FOGMODE_EXP2,
    cloudAmount: 0.5,
    cloudColor: [0.16, 0.19, 0.27],
    exposure: 1.12,
    contrast: 1.12,
    saturation: 0.92,
    vignette: 1.3,
    bloomWeight: 0.14,
    bloomThreshold: 0.72,
    envIntensity: 0.22,
    temp: 12,
    precipitation: 'none',
    precipRate: 0,
  },
  winter: {
    key: 'winter',
    label: 'WINTER FOG',
    sunDir: [-0.5, 0.2, -0.45],
    sunColor: [0.9, 0.92, 1.0],
    sunIntensity: 1.2,
    skyColor: [0.82, 0.88, 0.98],
    groundColor: [0.62, 0.66, 0.72],
    skyIntensity: 1.1,
    fogColor: [0.78, 0.84, 0.9],
    fogDensity: 0.011,
    fogMode: BABYLON.Scene.FOGMODE_EXP2,
    cloudAmount: 0.85,
    cloudColor: [0.86, 0.9, 0.96],
    exposure: 1.12,
    contrast: 0.94,
    saturation: 0.78,
    vignette: 0.6,
    bloomWeight: 0.07,
    bloomThreshold: 0.95,
    envIntensity: 0.8,
    temp: -6,
    precipitation: 'snow',
    precipRate: 1,
  },
};

/** painted equirect sky for each preset (reuses the sunset painter for golden) */
function paintSky(p: WeatherPreset, w = 2048, h = 1024): HTMLCanvasElement {
  const dir = new BABYLON.Vector3(p.sunDir[0], p.sunDir[1], p.sunDir[2]).normalize();
  if (p.key === 'golden') {
    const c = paintSunsetPanorama(dir, w, h);
    return c;
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  const [sr, sg, sb] = p.skyColor;
  const [fr, fg, fb] = p.fogColor;
  const rgb = (r: number, g: number, b: number, a = 1) => `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`;

  const g = ctx.createLinearGradient(0, 0, 0, h);
  if (p.key === 'day') {
    g.addColorStop(0.00, rgb(0.10, 0.32, 0.68));
    g.addColorStop(0.30, rgb(0.32, 0.57, 0.88));
    g.addColorStop(0.47, rgb(0.68, 0.82, 0.95));
    g.addColorStop(0.51, rgb(0.80, 0.88, 0.96));
    g.addColorStop(0.60, rgb(0.50, 0.54, 0.50));
    g.addColorStop(1.00, rgb(0.20, 0.23, 0.20));
  } else if (p.key === 'overcast') {
    g.addColorStop(0.00, rgb(0.42, 0.45, 0.50));
    g.addColorStop(0.34, rgb(0.66, 0.69, 0.73));
    g.addColorStop(0.50, rgb(0.74, 0.77, 0.80));
    g.addColorStop(0.62, rgb(0.44, 0.46, 0.48));
    g.addColorStop(1.00, rgb(0.18, 0.19, 0.20));
  } else if (p.key === 'night') {
    g.addColorStop(0.00, rgb(0.015, 0.02, 0.05));
    g.addColorStop(0.28, rgb(0.03, 0.04, 0.09));
    g.addColorStop(0.47, rgb(0.07, 0.09, 0.16));
    g.addColorStop(0.51, rgb(0.09, 0.11, 0.18));
    g.addColorStop(0.60, rgb(0.03, 0.035, 0.05));
    g.addColorStop(1.00, rgb(0.012, 0.014, 0.02));
  } else if (p.key === 'rain') {
    g.addColorStop(0.00, rgb(0.16, 0.18, 0.21));
    g.addColorStop(0.36, rgb(0.30, 0.33, 0.37));
    g.addColorStop(0.50, rgb(0.40, 0.43, 0.47));
    g.addColorStop(0.60, rgb(0.20, 0.22, 0.24));
    g.addColorStop(1.00, rgb(0.08, 0.09, 0.10));
  } else {
    g.addColorStop(0.00, rgb(0.62, 0.68, 0.78));
    g.addColorStop(0.30, rgb(0.76, 0.82, 0.90));
    g.addColorStop(0.50, rgb(0.86, 0.90, 0.95));
    g.addColorStop(0.60, rgb(0.70, 0.75, 0.80));
    g.addColorStop(1.00, rgb(0.52, 0.56, 0.60));
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // sun glow (soft, wide for hazy presets)
  const u = (Math.atan2(dir.x, dir.z) / (Math.PI * 2) + 0.5) * w;
  const v = (0.5 - Math.asin(Math.max(-1, Math.min(1, dir.y))) / Math.PI) * h;
  const glowR = p.key === 'day' ? 240 : p.key === 'night' ? 300 : 520;
  for (const wrap of [0, -w, w]) {
    const halo = ctx.createRadialGradient(u + wrap, v, 0, u + wrap, v, glowR);
    const core = p.key === 'day' ? 'rgba(255,252,238,1)' : p.key === 'night' ? 'rgba(150,175,225,0.55)' : 'rgba(255,250,235,0.85)';
    if (p.key === 'night') halo.addColorStop(0, core);
    halo.addColorStop(0, core);
    halo.addColorStop(0.08, rgb(p.sunColor[0], p.sunColor[1], p.sunColor[2], 0.75));
    halo.addColorStop(0.32, rgb(p.sunColor[0], p.sunColor[1], p.sunColor[2], 0.16));
    halo.addColorStop(1, rgb(p.sunColor[0], p.sunColor[1], p.sunColor[2], 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);
  }

  // clouds — thicker and darker with cloudAmount
  let seed = 7711 + p.key.length * 97;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const layers = 3;
  for (let layer = 0; layer < layers; layer++) {
    const count = Math.round((40 + layer * 40) * p.cloudAmount + 8);
    const bandV = h * (0.20 + layer * 0.07);
    for (let i = 0; i < count; i++) {
      const cx = rnd() * w;
      const cy = bandV + (rnd() - 0.5) * h * 0.16;
      const cw = 100 + rnd() * 460;
      const ch = 10 + rnd() * 34;
      const cc = p.cloudColor;
      const shade = 0.72 + rnd() * 0.4;
      ctx.fillStyle = rgb(cc[0] * shade, cc[1] * shade, cc[2] * shade, (0.10 + rnd() * 0.28) * (0.55 + p.cloudAmount * 0.65));
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw, ch, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // stars — only the night preset gets them
  if (p.key === 'night') {
    for (let i = 0; i < 1400; i++) {
      const sx = rnd() * w;
      const sy = rnd() * h * 0.48;
      const bright = 0.25 + rnd() * 0.75;
      const size = rnd() < 0.08 ? 1.8 : 0.9 + rnd() * 0.7;
      ctx.fillStyle = `rgba(${Math.round(200 + rnd() * 55)},${Math.round(210 + rnd() * 45)},${Math.round(225 + rnd() * 30)},${bright})`;
      ctx.beginPath();
      ctx.arc(sx, sy, size, 0, Math.PI * 2);
      ctx.fill();
    }
    // moon
    const mx = w * 0.34, my = h * 0.2, mr = w * 0.012;
    for (let i = 4; i >= 1; i--) {
      const halo = ctx.createRadialGradient(mx, my, 0, mx, my, mr * i * 5);
      halo.addColorStop(0, 'rgba(226,236,255,0.30)');
      halo.addColorStop(1, 'rgba(226,236,255,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.fillStyle = 'rgba(235,242,255,0.95)';
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.fill();
  }

  // haze band at horizon
  const haze = ctx.createLinearGradient(0, h * 0.42, 0, h * 0.58);
  haze.addColorStop(0, rgb(fr, fg, fb, 0));
  haze.addColorStop(0.5, rgb(fr, fg, fb, p.key === 'day' ? 0.25 : 0.55));
  haze.addColorStop(1, rgb(fr, fg, fb, 0));
  ctx.fillStyle = haze;
  ctx.fillRect(0, h * 0.42, w, h * 0.16);
  return c;
}

export interface AtmosphereRefs {
  scene: BABYLON.Scene;
  pipeline: BABYLON.DefaultRenderingPipeline;
  sunLight: BABYLON.DirectionalLight;
  hemiLight: BABYLON.HemisphericLight;
  shadowGen: BABYLON.ShadowGenerator;
  camera?: BABYLON.Camera;
  /**
   * ambient-occlusion pipeline names that must be muted for a moment while the
   * environment cubemap is swapped (see apply())
   */
  ssaoNames?: string[];
}

/** builds the sky dome, sun disc and cloud planes for the active preset */
export class Atmosphere {
  scene: BABYLON.Scene;
  refs: AtmosphereRefs;
  preset: WeatherPreset;
  /** key of the preset that is currently applied */
  activeKey: WeatherKey = 'golden';
  sunDir = new BABYLON.Vector3(-0.62, 0.29, -0.55).normalize();
  private dome: BABYLON.Mesh | null = null;
  private sunDisc: BABYLON.Mesh | null = null;
  private cloudPlanes: BABYLON.Mesh[] = [];
  private envTex: BABYLON.RawCubeTexture | null = null;
  private rain: BABYLON.ParticleSystem | null = null;
  private snow: BABYLON.ParticleSystem | null = null;
  private precipAnchor: BABYLON.Vector3 = new BABYLON.Vector3();
  /** IBL cubemap face size in px (128 = the old hard-coded value) */
  envSize = 128;
  private ssaoMuted = false;
  private ssaoMuteTimer: number | null = null;

  constructor(scene: BABYLON.Scene, refs: AtmosphereRefs, start: WeatherKey = 'golden') {
    this.scene = scene;
    this.refs = refs;
    this.preset = WEATHER[start];
    this.buildGeometry();
    this.apply(start);
  }

  private buildGeometry() {
    const scene = this.scene;
    // sky dome (inside-out sphere)
    this.dome = BABYLON.MeshBuilder.CreateSphere('skyDome', { diameter: 8000, segments: 32, sideOrientation: BABYLON.Mesh.BACKSIDE }, scene);
    const mat = new BABYLON.StandardMaterial('skyMat', scene);
    mat.disableLighting = true;
    mat.backFaceCulling = false;
    mat.fogEnabled = false;
    mat.diffuseColor = new BABYLON.Color3(0, 0, 0);
    mat.specularColor = new BABYLON.Color3(0, 0, 0);
    // IMPORTANT: emissiveColor is *added* to the emissive texture and clamped,
    // so it must stay black — the panorama supplies all of the colour.
    mat.emissiveColor = new BABYLON.Color3(0, 0, 0);
    this.dome.material = mat;
    this.dome.isPickable = false;
    // NOTE: do NOT use infiniteDistance here — it offsets the mesh by the full
    // camera position at world scale, which pushes an 8 km dome outside the
    // camera far plane and clips the whole sky. Instead we simply attach the
    // dome to the camera so it is always centred on the viewer.
    this.dome.infiniteDistance = false;
    this.dome.parent = null;

    // sun disc
    this.sunDisc = BABYLON.MeshBuilder.CreateSphere('sunDisc', { diameter: 230, segments: 16 }, scene);
    const sm = new BABYLON.StandardMaterial('sunDiscMat', scene);
    sm.disableLighting = true;
    sm.fogEnabled = false;
    sm.emissiveColor = new BABYLON.Color3(1, 0.92, 0.72);
    this.sunDisc.material = sm;
    this.sunDisc.isPickable = false;
    this.sunDisc.infiniteDistance = false;

    // ---- precipitation: streaks for rain, drifting flakes for snow ---------
    const dropTex = new BABYLON.DynamicTexture('dropTex', { width: 8, height: 64 }, scene, false);
    const dctx = dropTex.getContext() as unknown as CanvasRenderingContext2D;
    const dg = dctx.createLinearGradient(0, 0, 0, 64);
    dg.addColorStop(0, 'rgba(190,215,240,0)');
    dg.addColorStop(0.45, 'rgba(210,230,250,0.85)');
    dg.addColorStop(1, 'rgba(190,215,240,0)');
    dctx.fillStyle = dg;
    dctx.fillRect(2, 0, 4, 64);
    dropTex.update();
    dropTex.hasAlpha = true;

    const flakeTex = new BABYLON.DynamicTexture('flakeTex', { width: 32, height: 32 }, scene, false);
    const fctx = flakeTex.getContext() as unknown as CanvasRenderingContext2D;
    const fg = fctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    fg.addColorStop(0, 'rgba(255,255,255,1)');
    fg.addColorStop(0.5, 'rgba(255,255,255,0.55)');
    fg.addColorStop(1, 'rgba(255,255,255,0)');
    fctx.fillStyle = fg;
    fctx.fillRect(0, 0, 32, 32);
    flakeTex.update();
    flakeTex.hasAlpha = true;

    this.rain = new BABYLON.ParticleSystem('rain', 2400, scene);
    this.rain.particleTexture = dropTex;
    this.rain.emitter = this.precipAnchor;
    this.rain.minEmitBox = new BABYLON.Vector3(-38, 2, -38);
    this.rain.maxEmitBox = new BABYLON.Vector3(38, 26, 38);
    this.rain.color1 = new BABYLON.Color4(0.72, 0.80, 0.92, 0.42);
    this.rain.color2 = new BABYLON.Color4(0.62, 0.70, 0.84, 0.32);
    this.rain.colorDead = new BABYLON.Color4(0.6, 0.68, 0.8, 0);
    this.rain.minSize = 0.05;
    this.rain.maxSize = 0.12;
    this.rain.minScaleX = 0.6;
    this.rain.maxScaleX = 1.2;
    this.rain.minScaleY = 9;
    this.rain.maxScaleY = 22;
    this.rain.minLifeTime = 0.5;
    this.rain.maxLifeTime = 1.0;
    this.rain.emitRate = 0;
    this.rain.blendMode = BABYLON.ParticleSystem.BLENDMODE_STANDARD;
    this.rain.gravity = new BABYLON.Vector3(0, -42, 0);
    this.rain.direction1 = new BABYLON.Vector3(-1.5, -14, -1.5);
    this.rain.direction2 = new BABYLON.Vector3(1.5, -8, 1.5);
    this.rain.minEmitPower = 1;
    this.rain.maxEmitPower = 1.3;
    this.rain.updateSpeed = 0.016;
    this.rain.start();

    this.snow = new BABYLON.ParticleSystem('snow', 1800, scene);
    this.snow.particleTexture = flakeTex;
    this.snow.emitter = this.precipAnchor;
    this.snow.minEmitBox = new BABYLON.Vector3(-34, 1, -34);
    this.snow.maxEmitBox = new BABYLON.Vector3(34, 22, 34);
    this.snow.color1 = new BABYLON.Color4(1, 1, 1, 0.9);
    this.snow.color2 = new BABYLON.Color4(0.92, 0.95, 1, 0.8);
    this.snow.colorDead = new BABYLON.Color4(1, 1, 1, 0);
    this.snow.minSize = 0.14;
    this.snow.maxSize = 0.42;
    this.snow.minLifeTime = 3.0;
    this.snow.maxLifeTime = 6.0;
    this.snow.emitRate = 0;
    this.snow.blendMode = BABYLON.ParticleSystem.BLENDMODE_STANDARD;
    this.snow.gravity = new BABYLON.Vector3(1.4, -1.7, 0.6);
    this.snow.direction1 = new BABYLON.Vector3(-0.6, -1.2, -0.6);
    this.snow.direction2 = new BABYLON.Vector3(0.6, -0.5, 0.6);
    this.snow.minEmitPower = 1;
    this.snow.maxEmitPower = 1.6;
    this.snow.minAngularSpeed = -1.2;
    this.snow.maxAngularSpeed = 1.2;
    this.snow.updateSpeed = 0.014;
    this.snow.start();
  }

  /** generate the cubemap used for PBR reflections from the equirect canvas */
  private buildEnvFromCanvas(canvas: HTMLCanvasElement, size = 128): BABYLON.RawCubeTexture | null {
    try {
      const ctx = canvas.getContext('2d')!;
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const px = canvas.width * canvas.height;
      const data = new Float32Array(px * 3);
      for (let i = 0; i < px; i++) {
        data[i * 3] = img.data[i * 4] / 255;
        data[i * 3 + 1] = img.data[i * 4 + 1] / 255;
        data[i * 3 + 2] = img.data[i * 4 + 2] / 255;
      }
      const cube = BABYLON.PanoramaToCubeMapTools.ConvertPanoramaToCubemap(data, canvas.width, canvas.height, size, false);
      const faces = ['right', 'left', 'up', 'down', 'front', 'back'].map(k => (cube as unknown as Record<string, Float32Array>)[k]).filter(Boolean);
      if (faces.length !== 6) return null;
      const n = size * size;
      const bytes: Uint8Array[] = faces.map((src) => {
        const out = new Uint8Array(n * 4);
        for (let i = 0; i < n; i++) {
          out[i * 4] = Math.max(0, Math.min(255, Math.round((src[i * 3] ?? 0) * 255)));
          out[i * 4 + 1] = Math.max(0, Math.min(255, Math.round((src[i * 3 + 1] ?? 0) * 255)));
          out[i * 4 + 2] = Math.max(0, Math.min(255, Math.round((src[i * 3 + 2] ?? 0) * 255)));
          out[i * 4 + 3] = 255;
        }
        return out;
      });
      const tex = new BABYLON.RawCubeTexture(
        this.scene, bytes as unknown as ArrayBufferView[], size,
        BABYLON.Engine.TEXTUREFORMAT_RGBA, BABYLON.Engine.TEXTURETYPE_UNSIGNED_BYTE,
        true, false, BABYLON.Texture.TRILINEAR_SAMPLINGMODE,
      );
      tex.name = `env_${this.preset.key}`;
      tex.gammaSpace = true;
      return tex;
    } catch (err) {
      console.warn('[horizon-x] environment map failed:', err);
      return null;
    }
  }

  /** switch to a weather preset: rebuild sky + env + lights + fog + grade */
  apply(key: WeatherKey) {
    this.activeKey = key;
    const p = WEATHER[key];
    this.preset = p;
    const scene = this.scene;
    const { pipeline, sunLight, hemiLight, shadowGen } = this.refs;

    // NOTE: never dispose/rebuild SSAO here. The pipeline's post processes are
    // nulled by dispose(), and PostProcessRenderEffect.isSupported then walks
    // them and throws inside scene.render() *after* the frame has been cleared
    // -> a frozen, single-colour canvas. Instead we simply mute SSAO for a few
    // frames while the environment cubemap is swapped.
    const ssaoNames = this.refs.ssaoNames ?? [];
    if (!this.ssaoMuted && ssaoNames.length) this.ssaoMuted = true;
    if (this.ssaoMuteTimer !== null) clearTimeout(this.ssaoMuteTimer);
    this.ssaoMuteTimer = setTimeout(() => {
      this.ssaoMuted = false;
      this.ssaoMuteTimer = null;
    }, 300) as unknown as number;

    this.sunDir.set(p.sunDir[0], p.sunDir[1], p.sunDir[2]).normalize();

    // ---- sky panorama + dome material ----
    // The sky is an equirect canvas: its width is stretched across a full 360°
    // so a 2048-wide panorama only gives ~5.7 px per degree — a visibly soft
    // horizon on a 1440p display. Scale it with the preset instead of using one
    // hard-coded size: CINEMATIC gets a 4096x2048 panorama and the IBL cubemap
    // gets 256 px faces (sharper reflections on the paint), BALANCED stays light.
    const skyW = this.envSize >= 256 ? 4096 : this.envSize >= 128 ? 2048 : 1024;
    const canvas = paintSky(p, skyW, skyW / 2);
    const skyTex = (this.dome!.material as BABYLON.StandardMaterial);
    const old = skyTex.emissiveTexture as BABYLON.DynamicTexture | null;
    old?.dispose();
    const dt = new BABYLON.DynamicTexture(`skyTex_${key}`, canvas as unknown as HTMLCanvasElement, scene, true);
    dt.update();
    dt.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    dt.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
    // the dome's UV origin is at the bottom of the sphere, so the equirect
    // panorama has to be flipped or the sky shows the ground half
    dt.vScale = -1;
    dt.vOffset = 1;
    skyTex.emissiveTexture = dt;
    skyTex.diffuseTexture = null as unknown as BABYLON.BaseTexture;

    // ---- sun disc + sun light ----
    if (this.sunDisc) {
      const sm = this.sunDisc.material as BABYLON.StandardMaterial;
      sm.emissiveColor = new BABYLON.Color3(p.sunColor[0], p.sunColor[1], p.sunColor[2]).scale(p.key === 'day' ? 1.15 : 0.95);
      sm.alpha = p.key === 'rain' ? 0.22 : p.key === 'overcast' ? 0.35 : 1;
    }
    sunLight.direction.set(-this.sunDir.x, -this.sunDir.y, -this.sunDir.z);
    sunLight.intensity = p.sunIntensity;
    sunLight.diffuse = new BABYLON.Color3(p.sunColor[0], p.sunColor[1], p.sunColor[2]);
    sunLight.specular = new BABYLON.Color3(p.sunColor[0], p.sunColor[1], p.sunColor[2]);
    hemiLight.intensity = p.skyIntensity;
    hemiLight.diffuse = new BABYLON.Color3(p.skyColor[0], p.skyColor[1], p.skyColor[2]);
    hemiLight.groundColor = new BABYLON.Color3(p.groundColor[0], p.groundColor[1], p.groundColor[2]);

    // ---- precipitation ----
    if (this.rain) this.rain.emitRate = p.precipitation === 'rain' ? 1700 * p.precipRate : 0;
    if (this.snow) this.snow.emitRate = p.precipitation === 'snow' ? 620 * p.precipRate : 0;

    // ---- fog ----
    scene.fogMode = p.fogMode;
    scene.fogDensity = p.fogDensity;
    scene.fogColor = new BABYLON.Color3(p.fogColor[0], p.fogColor[1], p.fogColor[2]);
    scene.fogStart = 60;
    scene.fogEnd = 1500;
    scene.clearColor = new BABYLON.Color4(p.fogColor[0], p.fogColor[1], p.fogColor[2], 1);

    // ---- image-based lighting: regenerate the reflection cubemap ----
    this.envTex?.dispose();
    this.envTex = this.buildEnvFromCanvas(canvas, this.envSize);
    if (this.envTex) {
      scene.environmentTexture = this.envTex;
      scene.environmentIntensity = p.envIntensity;
    }

    // ---- shadows: soft/penumbra tuned per light size ----
    shadowGen.darkness = p.key === 'rain' ? 0.42 : p.key === 'overcast' ? 0.4 : p.key === 'winter' ? 0.34 : 0.24;
    shadowGen.useBlurExponentialShadowMap = true;
    shadowGen.useKernelBlur = true;
    shadowGen.blurKernel = p.key === 'day' ? 10 : 24;
    shadowGen.blurScale = p.key === 'day' ? 1.5 : 2;

    // ---- cinematic grade ----
    const ip = pipeline.imageProcessing;
    ip.exposure = p.exposure;
    ip.contrast = p.contrast;
    ip.vignetteEnabled = true;
    ip.vignetteWeight = p.vignette;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
    pipeline.bloomWeight = p.bloomWeight;
    pipeline.bloomThreshold = p.bloomThreshold;
    pipeline.sharpenEnabled = true;
    pipeline.sharpen.edgeAmount = 0.28;
    pipeline.sharpen.colorAmount = 1.0;
  }

  /** true while ambient occlusion should be skipped (env-map swap in flight) */
  get ssaoPaused(): boolean {
    return this.ssaoMuted;
  }

  /** change the IBL cubemap resolution (takes effect on the next refresh) */
  setEnvSize(size: number) {
    const next = Math.max(64, Math.min(256, size));
    if (next === this.envSize) return;
    this.envSize = next;
    this.refresh();
  }

  /** re-apply the current preset (used when coming back from the showroom) */
  refresh() {
    this.apply(this.activeKey);
  }

  /** keep sky, sun and precipitation centred on the camera */
  update(dt: number, cameraPos?: BABYLON.Vector3) {
    if (cameraPos) {
      this.precipAnchor.set(cameraPos.x, 0.5, cameraPos.z);
      this.dome?.position.set(cameraPos.x, cameraPos.y - 220, cameraPos.z);
      this.sunDisc?.position.set(
        cameraPos.x + this.sunDir.x * 5000,
        cameraPos.y + this.sunDir.y * 5000 + 220,
        cameraPos.z + this.sunDir.z * 5000,
      );
    }
    if (this.dome) this.dome.rotation.y += dt * 0.004;
  }

  dispose() {
    this.envTex?.dispose();
  }
}
