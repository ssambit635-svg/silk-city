import { CONFIG, clamp } from '../config';

/*
 * Real-elevation DEM data (Phase 1.20) — raw load + sampling only.
 *
 * Data: assets/terrain/dem.bin (int16 LE, elevation metres x10, row-major,
 * north→south rows, west→east columns) + assets/terrain/dem.json (meta:
 * river polyline = lowest D8 path through the valley, village spots, path
 * routes, peak). Region: Camiguin, Philippines — ASTER GDEM 30 m via the
 * terrain.party/Kamigen export. Full attribution in README.md.
 *
 * World mapping: 1 DEM pixel = CONFIG.terrain.dem.pxScale world units
 * (30 m), window centred on the origin, +x east, +z south.
 *
 * This module never throws: any failure returns false and the heightfield
 * keeps the procedural valley (spec: missing file → fallback, no crash).
 */

export interface DemMeta {
  format: string;
  w: number;
  h: number;
  pxScale: number;
  elevScale: number; // int16 stored value × elevScale = metres
  source: { name: string; credit: string; region: string; bboxLonLat: number[]; windowPx: number[] };
  peak: { x: number; z: number; h: number };
  relief: number;
  landFrac: number;
  river: [number, number][];
  villages: { x: number; z: number; elev: number }[];
  pathRoutes: [number, number][][];
  spawn: { x: number; z: number };
}

export interface DemRaw {
  meta: DemMeta;
  grid: Int16Array;
}

export let DEM_RAW: DemRaw | null = null;

/** Test harness injection (headless bake checks). */
export function setDemRaw(raw: DemRaw | null) {
  DEM_RAW = raw;
}

/** Camera far plane (mutated by heightfield when DEM mode activates). */
export let CAMERA_FAR = 4500;
export function setCameraFar(v: number) {
  CAMERA_FAR = v;
}

/** Pure parser (also used by the headless test harness). */
export function parseDemData(bin: ArrayBuffer, jsonText: string): DemRaw | null {
  try {
    const meta = JSON.parse(jsonText) as DemMeta;
    const grid = new Int16Array(bin);
    if (!meta || !meta.w || !meta.h || grid.length !== meta.w * meta.h) return null;
    if (!Array.isArray(meta.river) || !meta.river.length) return null;
    if (!Array.isArray(meta.villages) || !meta.villages.length) return null;
    return { meta, grid };
  } catch {
    return null;
  }
}

/** Load + parse the DEM assets via Vite glob (?url). Never throws. */
export async function loadDemData(): Promise<boolean> {
  if (!CONFIG.terrain.dem.enabled) return false;
  try {
    // NOTE: direct import.meta.glob calls — Vite rewrites these statically
    // at build time (an indirect reference would silently never load).
    const bins = import.meta.glob<string>('/assets/terrain/dem.bin', {
      query: '?url', import: 'default', eager: true,
    });
    const jsons = import.meta.glob<string>('/assets/terrain/dem.json', {
      query: '?raw', import: 'default', eager: true,
    });
    const binUrl = Object.values(bins)[0];
    const jsonText = Object.values(jsons)[0];
    if (!binUrl || typeof jsonText !== 'string') return false;
    const res = await fetch(binUrl);
    if (!res.ok) return false;
    const parsed = parseDemData(await res.arrayBuffer(), jsonText);
    if (!parsed) return false;
    DEM_RAW = parsed;
    return true;
  } catch {
    return false;
  }
}

/** Bilinear DEM elevation (metres, before exaggeration/noise/carve). Edge-clamped. */
export function sampleDem(x: number, z: number): number {
  const d = DEM_RAW;
  if (!d) return 0;
  const { meta, grid } = d;
  const px = meta.pxScale;
  const gx = clamp(x / px + (meta.w - 1) / 2, 0, meta.w - 1.001);
  const gz = clamp(z / px + (meta.h - 1) / 2, 0, meta.h - 1.001);
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const i00 = iz * meta.w + ix;
  const a = grid[i00];
  const b = grid[i00 + 1];
  const c = grid[i00 + meta.w];
  const dd = grid[i00 + meta.w + 1];
  return (a + (b - a) * fx + (c - a) * fz + (a - b - c + dd) * fx * fz) * meta.elevScale;
}
