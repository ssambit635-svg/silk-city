import * as THREE from 'three';
import { surface } from './kit/look.js';
import { CONFIG } from '../config';

/*
 * Shared scanned-ground materials (kit surface()): ONE material per surface
 * type for the whole world — the legacy valley terrain and every streamed
 * chunk use these same two instances. Live CC0 Poly Haven scans load during
 * development; the final publish build packs them via assets.js (<25 MB).
 *
 * Headless environments without DOM (node test harness) get a plain standard
 * material fallback so terrain/chunk building still works without a browser.
 */

let grassMat: THREE.Material | null = null;
let soilMat: THREE.Material | null = null;
let rockMat: THREE.Material | null = null;
let plankMat: THREE.Material | null = null;

export function grassSurface(): THREE.Material {
  if (!grassMat) {
    grassMat =
      typeof document === 'undefined'
        ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 })
        : surface(CONFIG.ground.grassSlug, {
            metres: CONFIG.ground.metres,
            top: true,
            wet: 0.22,
            tint: CONFIG.ground.tint,
            key: 'windisle-grass',
            vertexColors: true,
          });
  }
  return grassMat;
}

/** Steep-slope rock (Phase 1.20): Poly Haven rock_face_03 scan, world
 *  triplanar like the ground. Tint matches the vertex rock colour so the
 *  surface reads correctly even before/without the scan texture. */
export function rockSurface(): THREE.Material {
  if (!rockMat) {
    rockMat =
      typeof document === 'undefined'
        ? new THREE.MeshStandardMaterial({ vertexColors: true, color: '#8b8478', roughness: 0.95, metalness: 0 })
        : surface('rock_face_03', {
            metres: CONFIG.ground.metres,
            top: false,
            wet: 0.12,
            tint: '#b0a898',
            key: 'windisle-rock',
            vertexColors: true,
          });
  }
  return rockMat;
}

/** Weathered wall planks for the timber-frame houses (Phase 1.20):
 *  Poly Haven weathered_planks at 2 m tile, world triplanar (kit surface
 *  handles instancing). Vertex colours carry per-house weathering. */
export function plankSurface(): THREE.Material {
  if (!plankMat) {
    plankMat =
      typeof document === 'undefined'
        ? new THREE.MeshStandardMaterial({ vertexColors: true, color: '#7d6248', roughness: 0.92, metalness: 0 })
        : surface('weathered_planks', {
            metres: 2,
            top: false,
            wet: 0.08,
            tint: '#b49a7d',
            key: 'windisle-planks',
            vertexColors: true,
          });
  }
  return plankMat;
}

export function soilSurface(): THREE.Material {
  if (!soilMat) {
    soilMat =
      typeof document === 'undefined'
        ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 })
        : surface(CONFIG.ground.soilSlug, {
            metres: CONFIG.ground.metres,
            top: true,
            wet: 0.3,
            tint: CONFIG.ground.tint,
            key: 'windisle-soil',
            vertexColors: true,
          });
  }
  return soilMat;
}
