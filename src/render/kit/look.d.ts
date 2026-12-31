import * as THREE from 'three';

/*
 * Type declarations for the vendored realism kit (look.js is used as-is,
 * unmodified, from junaedkhandakar/game-dev-skill — kit code is free to use
 * and modify commercially; Poly Haven scans are CC0). Only the surface the
 * game actually calls is declared here.
 */

export interface KitSun extends THREE.DirectionalLight {
  /** Unit vector from the scene toward the sun (measured from the sky photo). */
  dir: THREE.Vector3;
  /** 128x1 horizon-colour strip used by Look for fog colour. */
  ring: THREE.DataTexture;
  k: number;
  turn: number;
  /** Snap-follow a focus point (call every frame with the player position). */
  follow: (p: THREE.Vector3) => void;
}

export interface KitSkyOptions {
  turn?: number;
  to?: number | null;
  light?: number;
  back?: number;
  blur?: number;
  sunPower?: number;
  shadow?: number;
  map?: number;
}

/** Loads an HDR sky (live Poly Haven scan or packed ASSETS), sets background/environment, returns the measured sun. */
export function sky(scene: THREE.Scene, slug: string, opts?: KitSkyOptions): Promise<KitSun>;

export interface KitSurfaceOptions {
  metres?: number;
  wet?: number;
  gloss?: number;
  tint?: string;
  rough?: number;
  bump?: number;
  vary?: number;
  local?: boolean;
  metal?: number;
  top?: boolean;
  key?: string;
  vertexColors?: boolean;
  [extra: string]: unknown;
}

/** World-scale scanned surface material (triplanar by world position, no stretching). */
export function surface(slug: string, opts?: KitSurfaceOptions): THREE.MeshStandardMaterial;

/** Resolves when all live scan textures requested so far have loaded. */
export function ready(): Promise<unknown[]>;

export interface KitLookOptions {
  lamp?: KitSun | THREE.DirectionalLight | THREE.SpotLight | null;
  ao?: number;
  aoSize?: number;
  fog?: number;
  fogColor?: string;
  fogTop?: number;
  floor?: number;
  shaft?: number;
  bloom?: number;
  exposure?: number;
  contrast?: number;
  saturation?: number;
  warm?: number;
  vignette?: number;
  grain?: number;
  steps?: number;
  ring?: THREE.Texture | null;
  blur?: number;
  flare?: number;
  eye?: number;
  fill?: number | null;
  [extra: string]: unknown;
}

export interface KitCheckResult {
  whole: number;
  hero: number;
  heroDark: number;
  heroBright: number;
  ground: number;
  behind: number;
  heroSize: number;
  say: string[];
}

/** Kit camera pass: contact AO + volumetric fog/shafts + bloom + flare + AgX film out. */
export class Look {
  o: KitLookOptions & Record<string, unknown>;
  bloom: { strength: number };
  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, opts?: KitLookOptions);
  render(): void;
  check(hero: THREE.Object3D, opts?: { night?: boolean; person?: boolean }): KitCheckResult;
  sharp(...things: THREE.Object3D[]): void;
}
