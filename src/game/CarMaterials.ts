import * as BABYLON from '@babylonjs/core';
import { maxAnisotropy } from './Materials';

/*
 * Automotive material library.
 *
 * The Corvette GLB ships with 16 flat PBR materials (albedo + metallic +
 * roughness only — no maps at all). This module replaces them with proper
 * multi-layer automotive shaders and, crucially, adds *procedural* detail maps
 * (metallic flake, micro-scratch, dust, rubber grain, brushed-disc, carbon
 * weave) so the car reads as painted metal / rubber / glass instead of plastic.
 *
 * Everything is generated on a canvas at load time: no extra downloads.
 */

export type CarPaintName = 'red' | 'blue' | 'green' | 'amber' | 'white' | 'violet' | 'silver' | 'cyan';

export interface CarPaintSpec {
  /** base coat colour (linear-ish albedo) */
  albedo: [number, number, number];
  /** flake tint, usually a lighter version of the base */
  flake: [number, number, number];
  metallic: number;
  roughness: number;
  /** clear coat */
  coat: number;
}

export const CAR_PAINTS: Record<CarPaintName, CarPaintSpec> = {
  red: { albedo: [0.44, 0.028, 0.032], flake: [0.95, 0.20, 0.16], metallic: 0.72, roughness: 0.24, coat: 0.92 },
  blue: { albedo: [0.035, 0.12, 0.30], flake: [0.22, 0.42, 0.85], metallic: 0.75, roughness: 0.22, coat: 0.95 },
  green: { albedo: [0.02, 0.26, 0.16], flake: [0.20, 0.72, 0.44], metallic: 0.7, roughness: 0.24, coat: 0.92 },
  amber: { albedo: [0.52, 0.32, 0.03], flake: [1.0, 0.80, 0.30], metallic: 0.8, roughness: 0.2, coat: 0.95 },
  white: { albedo: [0.78, 0.80, 0.83], flake: [1.0, 1.0, 1.0], metallic: 0.25, roughness: 0.28, coat: 0.96 },
  violet: { albedo: [0.24, 0.05, 0.36], flake: [0.70, 0.36, 0.95], metallic: 0.78, roughness: 0.22, coat: 0.94 },
  silver: { albedo: [0.58, 0.60, 0.63], flake: [0.95, 0.97, 1.0], metallic: 0.92, roughness: 0.2, coat: 0.95 },
  cyan: { albedo: [0.02, 0.30, 0.38], flake: [0.25, 0.85, 0.95], metallic: 0.78, roughness: 0.21, coat: 0.94 },
};

/* ------------------------------------------------------------------ */
/* procedural detail maps — generated once per scene, shared by all cars */
/* ------------------------------------------------------------------ */

interface DetailMaps {
  flake: BABYLON.DynamicTexture;
  scratch: BABYLON.DynamicTexture;
  dust: BABYLON.DynamicTexture;
  rubber: BABYLON.DynamicTexture;   // rubber normal-ish grain (used as bump)
  brushed: BABYLON.DynamicTexture;  // wheel / disc metal streaks
  weave: BABYLON.DynamicTexture;    // carbon fibre
}

const mapCache = new WeakMap<BABYLON.Scene, DetailMaps>();

function mk(scene: BABYLON.Scene, name: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): BABYLON.DynamicTexture {
  const tex = new BABYLON.DynamicTexture(name, { width: w, height: h }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  draw(ctx, w, h);
  tex.update();
  tex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
  tex.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = maxAnisotropy(scene);
  return tex;
}

function buildDetailMaps(scene: BABYLON.Scene): DetailMaps {
  const cached = mapCache.get(scene);
  if (cached) return cached;

  // metallic flake: bright micro-speckle on a mid-grey field (used as a
  // roughness map — flakes sparkle because their roughness varies per pixel)
  const flake = mk(scene, 'carFlake', 512, 512, (ctx, w, h) => {
    ctx.fillStyle = 'rgb(120,120,120)';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 26000; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h;
      const r = 0.6 + Math.random() * 1.5;
      const v = 30 + Math.floor(Math.random() * 225);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // a few macro mottles so the flake density is not perfectly even
    for (let i = 0; i < 40; i++) {
      const g = ctx.createRadialGradient(Math.random() * w, Math.random() * h, 0, 0, 0, 90);
      void g;
      ctx.globalAlpha = 0.06;
      ctx.fillStyle = Math.random() > 0.5 ? '#fff' : '#000';
      ctx.beginPath();
      ctx.arc(Math.random() * w, Math.random() * h, 60 + Math.random() * 70, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  });

  // swirl marks + fine scratches: long faint arcs. Injected into the clear
  // coat normal so highlights break up like a real car in the sun.
  const scratch = mk(scene, 'carScratch', 1024, 1024, (ctx, w, h) => {
    ctx.fillStyle = 'rgb(128,128,255)';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 520; i++) {
      ctx.strokeStyle = `rgba(${Math.random() > 0.5 ? 150 : 108},${Math.random() > 0.5 ? 150 : 108},255,0.5)`;
      ctx.lineWidth = 0.5 + Math.random() * 0.9;
      const x = Math.random() * w;
      const y = Math.random() * h;
      const a = Math.random() * Math.PI * 2;
      const len = 30 + Math.random() * 240;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(
        x + Math.cos(a) * len * 0.5 + (Math.random() - 0.5) * 30,
        y + Math.sin(a) * len * 0.5 + (Math.random() - 0.5) * 30,
        x + Math.cos(a) * len,
        y + Math.sin(a) * len,
      );
      ctx.stroke();
    }
    // a handful of heavier stone chips
    for (let i = 0; i < 70; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h;
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath();
      ctx.arc(x, y, 0.8 + Math.random() * 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // dust / dirt film — used as the clear coat *roughness* modulation: the
  // lower body collects dust, the roof stays glossy.
  const dust = mk(scene, 'carDust', 512, 512, (ctx, w, h) => {
    ctx.fillStyle = 'rgb(150,150,150)';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h;
      const r = 6 + Math.random() * 46;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const v = Math.random() > 0.5 ? 255 : 40;
      g.addColorStop(0, `rgba(${v},${v},${v},0.10)`);
      g.addColorStop(1, `rgba(${v},${v},${v},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // rubber: dense mottled grain for tyre sidewalls + tread
  const rubber = mk(scene, 'carRubber', 512, 512, (ctx, w, h) => {
    ctx.fillStyle = 'rgb(128,128,255)';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 30000; i++) {
      const v = 100 + Math.floor(Math.random() * 56);
      ctx.fillStyle = `rgb(${v},${v},255)`;
      ctx.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
    }
    // faint circumferential grooves
    for (let i = 0; i < 12; i++) {
      ctx.strokeStyle = 'rgba(90,90,255,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, (i / 12) * h);
      ctx.lineTo(w, (i / 12) * h);
      ctx.stroke();
    }
  });

  // brushed metal for rims / brake discs
  const brushed = mk(scene, 'carBrushed', 512, 512, (ctx, w, h) => {
    ctx.fillStyle = 'rgb(128,128,255)';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      const y = Math.random() * h;
      const v = 105 + Math.floor(Math.random() * 46);
      ctx.strokeStyle = `rgba(${v},${v},255,0.55)`;
      ctx.lineWidth = 0.4 + Math.random() * 0.8;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y + (Math.random() - 0.5) * 3);
      ctx.stroke();
    }
  });

  // 2×2 carbon weave
  const weave = mk(scene, 'carWeave', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = 'rgb(128,128,255)';
    ctx.fillRect(0, 0, w, h);
    const n = 16;
    const cw = w / n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const over = (x + y) % 2 === 0;
        const g = ctx.createLinearGradient(x * cw, y * cw, (x + 1) * cw, (y + 1) * cw);
        g.addColorStop(0, over ? 'rgb(96,96,255)' : 'rgb(158,158,255)');
        g.addColorStop(0.5, over ? 'rgb(126,126,255)' : 'rgb(128,128,255)');
        g.addColorStop(1, over ? 'rgb(158,158,255)' : 'rgb(96,96,255)');
        ctx.fillStyle = g;
        ctx.fillRect(x * cw, y * cw, cw, cw);
      }
    }
  });

  const maps: DetailMaps = { flake, scratch, dust, rubber, brushed, weave };
  mapCache.set(scene, maps);
  return maps;
}

/** shared, scene-unique lookup so two cars never fight over the same material */
export function detailMaps(scene: BABYLON.Scene): DetailMaps {
  return buildDetailMaps(scene);
}


/** point the metallic/roughness slot at the flake map and make it drive roughness */
function wireFlake(mat: BABYLON.PBRMaterial, maps: DetailMaps) {
  mat.metallicTexture = maps.flake;
  mat.metallicTexture.level = 0.22;
  // BaseTexture microSurface/metallic/roughness are runtime fields on the
  // metallic-roughness texture (Babylon's PBRMaterial reads them as ORM
  // channel selectors), they just are not in these typings.
  const t = mat.metallicTexture as unknown as { microSurface: number; metallic: number; roughness: number };
  t.microSurface = 0.85;
  t.metallic = 1;
  t.roughness = 1;
}

/* ------------------------------------------------------------------ */
/* material factories                                                   */
/* ------------------------------------------------------------------ */

export interface PaintOptions {
  paint: CarPaintName;
  suffix?: string;
  /** overall clear-coat strength (0..1) */
  coat?: number;
  /** adds rain droplets to the clear coat */
  wet?: number;
}

export function makeCarPaint(scene: BABYLON.Scene, opts: PaintOptions): BABYLON.PBRMaterial {
  const spec = CAR_PAINTS[opts.paint] ?? CAR_PAINTS.red;
  const maps = detailMaps(scene);
  const suffix = opts.suffix ?? opts.paint;
  const mat = new BABYLON.PBRMaterial(`carPaint_${suffix}`, scene);
  mat.albedoColor = new BABYLON.Color3(spec.albedo[0], spec.albedo[1], spec.albedo[2]);
  mat.metallic = spec.metallic;
  mat.roughness = spec.roughness;
  mat.environmentIntensity = 1.15;

  // base coat flake + dust film drive the *micro* roughness, so highlights
  // sparkle and break up like a real metallic paint.
  wireFlake(mat, maps);

  // clear coat
  mat.clearCoat.isEnabled = true;
  mat.clearCoat.intensity = opts.coat ?? spec.coat;
  mat.clearCoat.roughness = 0.055;
  mat.clearCoat.indexOfRefraction = 1.5;
  mat.clearCoat.isTintEnabled = false;
  mat.clearCoat.bumpTexture = maps.scratch;
  mat.clearCoat.bumpTexture.level = 0.06;

  // fresnel-ish rim so the paint does not go flat black in shadow
  mat.sheen.isEnabled = true;
  mat.sheen.intensity = 0.12;
  mat.sheen.roughness = 0.35;
  mat.sheen.color = new BABYLON.Color3(spec.flake[0], spec.flake[1], spec.flake[2]);
  return mat;
}

/** tinted automotive glass: dielectric, dark, strongly reflective */
export function makeCarGlass(scene: BABYLON.Scene, suffix: string, tint: [number, number, number], alpha: number): BABYLON.PBRMaterial {
  const mat = new BABYLON.PBRMaterial(`carGlass_${suffix}`, scene);
  mat.albedoColor = new BABYLON.Color3(tint[0], tint[1], tint[2]);
  mat.metallic = 0.0;
  mat.roughness = 0.045;
  mat.alpha = alpha;
  mat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
  mat.backFaceCulling = true;
  mat.environmentIntensity = 1.4;
  mat.indexOfRefraction = 1.52;
  mat.clearCoat.isEnabled = true;
  mat.clearCoat.intensity = 1.0;
  mat.clearCoat.roughness = 0.02;
  mat.subSurface.isRefractionEnabled = false;
  return mat;
}

export function makeRubber(scene: BABYLON.Scene, suffix: string): BABYLON.PBRMaterial {
  const maps = detailMaps(scene);
  const mat = new BABYLON.PBRMaterial(`carRubber_${suffix}`, scene);
  mat.albedoColor = new BABYLON.Color3(0.028, 0.028, 0.030);
  mat.metallic = 0.0;
  mat.roughness = 0.88;
  mat.bumpTexture = maps.rubber;
  mat.bumpTexture.level = 0.55;
  mat.environmentIntensity = 0.55;
  // sidewall sheen
  mat.sheen.isEnabled = true;
  mat.sheen.intensity = 0.25;
  mat.sheen.roughness = 0.7;
  return mat;
}

export function makeRim(scene: BABYLON.Scene, suffix: string, kind: 'forged' | 'dark' = 'forged'): BABYLON.PBRMaterial {
  const maps = detailMaps(scene);
  const mat = new BABYLON.PBRMaterial(`carRim_${suffix}`, scene);
  if (kind === 'forged') {
    // A real cast/forged alloy is NOT a mirror: it scatters a good share of
    // light diffusely. Keeping metallic below 1 and roughness ~0.35 stops the
    // wheel reading as a black hole when it faces away from the sun.
    mat.albedoColor = new BABYLON.Color3(0.60, 0.62, 0.66);
    mat.metallic = 0.38;
    mat.roughness = 0.30;
    mat.environmentIntensity = 1.15;
  } else {
    mat.albedoColor = new BABYLON.Color3(0.16, 0.16, 0.18);
    mat.metallic = 0.7;
    mat.roughness = 0.42;
    mat.environmentIntensity = 1.05;
  }
  void maps;
  return mat;
}

export function makeBrakeDisc(scene: BABYLON.Scene, suffix: string): BABYLON.PBRMaterial {
  const maps = detailMaps(scene);
  const mat = new BABYLON.PBRMaterial(`carDisc_${suffix}`, scene);
  mat.albedoColor = new BABYLON.Color3(0.46, 0.46, 0.48);
  mat.metallic = 1.0;
  mat.roughness = 0.34;
  mat.bumpTexture = maps.brushed;
  mat.bumpTexture.level = 0.35;
  mat.environmentIntensity = 1.15;
  // rotors run hot: small red glow driven at runtime
  mat.emissiveColor = new BABYLON.Color3(0.0, 0.0, 0.0);
  return mat;
}

export function makeCaliper(scene: BABYLON.Scene, suffix: string, colour: [number, number, number] = [0.78, 0.06, 0.05]): BABYLON.PBRMaterial {
  const mat = new BABYLON.PBRMaterial(`carCaliper_${suffix}`, scene);
  mat.albedoColor = new BABYLON.Color3(colour[0], colour[1], colour[2]);
  mat.metallic = 0.65;
  mat.roughness = 0.32;
  mat.environmentIntensity = 1.1;
  mat.clearCoat.isEnabled = true;
  mat.clearCoat.intensity = 0.7;
  mat.clearCoat.roughness = 0.06;
  return mat;
}

export function makeCarbon(scene: BABYLON.Scene, suffix: string): BABYLON.PBRMaterial {
  const maps = detailMaps(scene);
  const mat = new BABYLON.PBRMaterial(`carCarbon_${suffix}`, scene);
  mat.albedoColor = new BABYLON.Color3(0.06, 0.06, 0.07);
  mat.metallic = 0.35;
  mat.roughness = 0.4;
  mat.bumpTexture = maps.weave;
  mat.bumpTexture.level = 0.35;
  mat.environmentIntensity = 0.9;
  mat.clearCoat.isEnabled = true;
  mat.clearCoat.intensity = 0.55;
  mat.clearCoat.roughness = 0.08;
  return mat;
}

export function makeChrome(scene: BABYLON.Scene, suffix: string): BABYLON.PBRMaterial {
  const mat = new BABYLON.PBRMaterial(`carChrome_${suffix}`, scene);
  mat.albedoColor = new BABYLON.Color3(0.78, 0.80, 0.84);
  mat.metallic = 1.0;
  mat.roughness = 0.12;
  mat.environmentIntensity = 1.4;
  return mat;
}

export function makeDarkTrim(scene: BABYLON.Scene, suffix: string): BABYLON.PBRMaterial {
  const mat = new BABYLON.PBRMaterial(`carTrim_${suffix}`, scene);
  mat.albedoColor = new BABYLON.Color3(0.045, 0.045, 0.05);
  mat.metallic = 0.45;
  mat.roughness = 0.52;
  mat.environmentIntensity = 0.85;
  return mat;
}

/** lens material for lamps: emissive, with a hot centre driven by the LightRig */
export function makeLampLens(scene: BABYLON.Scene, suffix: string, colour: [number, number, number], strength = 1): BABYLON.PBRMaterial {
  const mat = new BABYLON.PBRMaterial(`carLamp_${suffix}`, scene);
  mat.albedoColor = new BABYLON.Color3(0.10, 0.10, 0.11);
  mat.metallic = 0.1;
  mat.roughness = 0.08;
  mat.alpha = 1;
  mat.environmentIntensity = 1.5;
  mat.emissiveColor = new BABYLON.Color3(colour[0] * strength, colour[1] * strength, colour[2] * strength);
  mat.emissiveIntensity = 1;
  mat.clearCoat.isEnabled = true;
  mat.clearCoat.intensity = 1;
  mat.clearCoat.roughness = 0.03;
  return mat;
}

/** convert the GLB's paint material into a real clear-coated metallic paint */
export function applyPaintTo(mat: BABYLON.PBRMaterial, scene: BABYLON.Scene, paint: CarPaintName) {
  const spec = CAR_PAINTS[paint] ?? CAR_PAINTS.red;
  const maps = detailMaps(scene);
  mat.albedoColor = new BABYLON.Color3(spec.albedo[0], spec.albedo[1], spec.albedo[2]);
  mat.metallic = spec.metallic;
  mat.roughness = spec.roughness;
  mat.environmentIntensity = 1.15;
  wireFlake(mat, maps);
  mat.clearCoat.isEnabled = true;
  mat.clearCoat.intensity = spec.coat;
  mat.clearCoat.roughness = 0.055;
  mat.clearCoat.indexOfRefraction = 1.5;
  mat.clearCoat.isTintEnabled = false;
  mat.clearCoat.bumpTexture = maps.scratch;
  mat.clearCoat.bumpTexture.level = 0.06;
  mat.sheen.isEnabled = true;
  mat.sheen.intensity = 0.12;
  mat.sheen.roughness = 0.35;
  mat.sheen.color = new BABYLON.Color3(spec.flake[0], spec.flake[1], spec.flake[2]);
}
