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
