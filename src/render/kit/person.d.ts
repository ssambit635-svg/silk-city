import * as THREE from 'three';

/*
 * Type declarations for the vendored kit person.js (used as-is, unmodified).
 * Only the surface the samurai player builder calls is declared.
 */

export interface KitPersonMats {
  skin: THREE.Material;
  coat: THREE.Material;
  trousers: THREE.Material;
  hair: THREE.Material;
  boots?: THREE.Material;
  soles?: THREE.Material;
}

export interface KitPersonOpts {
  hood?: boolean;
  thin?: boolean;
  seed?: number;
  detail?: number; // 1 = close-up quality, ~2.2 = game distance budget
}

export interface KitPersonBones {
  hips: THREE.Bone;
  spine: THREE.Bone;
  chest: THREE.Bone;
  neck: THREE.Bone;
  head: THREE.Bone;
  armL: THREE.Bone;
  foreL: THREE.Bone;
  handL: THREE.Bone;
  legL: THREE.Bone;
  shinL: THREE.Bone;
  footL: THREE.Bone;
  armR: THREE.Bone;
  foreR: THREE.Bone;
  handR: THREE.Bone;
  legR: THREE.Bone;
  shinR: THREE.Bone;
  footR: THREE.Bone;
  [name: string]: THREE.Bone;
}

export interface KitPersonResult {
  root: THREE.Group;
  bones: KitPersonBones;
}

/** Sculpted clothed human, 1.8 m, facing +z, skinned to named bones. */
export function person(mats: KitPersonMats, o?: KitPersonOpts): KitPersonResult;

/** Kit idle pose helper (the game player uses its own locomotion instead). */
export function stand(
  p: KitPersonResult,
  o?: { side?: number; time?: number; wind?: number; hands?: string; look?: [number, number] },
): void;
