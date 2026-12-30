import * as THREE from 'three';
import { CONFIG, clamp, lerp } from '../config';
import type { Heightfield } from './heightfield';

/*
 * Terrain mesh with per-vertex biome colours:
 *   seabed → sand beach → dry grass → lush grass / forest floor → rock (by slope & height)
 * plus a simple translucent water plane at the configured water level.
 * One draw call for land, one for water.
 */
const C = {
  seabed: new THREE.Color('#8d8262'),
  sand: new THREE.Color('#cbb98a'),
  grassDry: new THREE.Color('#93a357'),
  grassLush: new THREE.Color('#5f8340'),
  forestFloor: new THREE.Color('#4d6b38'),
  rock: new THREE.Color('#8b8478'),
  scree: new THREE.Color('#a79b85'),
};

export function buildTerrain(heights: Heightfield, scene: THREE.Scene): void {
  const size = CONFIG.world.size;
  const seg = CONFIG.world.segments;
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const col = new THREE.Color();
  const tmp = new THREE.Color();
  const n = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = heights.heightAt(x, z);
    pos.setY(i, h);
    heights.normalAt(x, z, n);
    const slope = clamp(1 - n.y, 0, 1); // 0 flat → 1 vertical
    const moist = heights.moistureAt(x, z);
    // Cheap per-vertex variation so flat areas don't band.
    const varied = 0.94 + 0.12 * moist;

    if (h < CONFIG.world.waterLevel - 0.4) {
      col.copy(C.seabed);
      const depth = clamp(-h / 8, 0, 1);
      col.lerp(tmp.set('#5f6b52'), depth * 0.6);
    } else if (h < 1.4) {
      col.copy(C.sand);
    } else {
      // Grass gradient by moisture, then forest floor in the wettest ground.
      col.copy(C.grassDry).lerp(C.grassLush, clamp(moist * 1.5 - 0.15, 0, 1));
      col.lerp(C.forestFloor, clamp((moist - 0.62) * 2.4, 0, 1) * 0.7);
      // Scree near the tops, rock wherever it's steep.
      col.lerp(C.scree, clamp((h - 30) / 18, 0, 1) * 0.55);
      col.lerp(C.rock, clamp((slope - 0.18) * 2.6, 0, 1));
    }
    col.multiplyScalar(varied);
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  scene.add(mesh);

  // Water: one big soft disc. (A real shoreline foam pass comes in a later phase.)
  const waterGeo = new THREE.CircleGeometry(size * 0.72, 48);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#2e6f8e'),
    transparent: true,
    opacity: 0.82,
    roughness: 0.28,
    metalness: 0.05,
  });
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.position.y = CONFIG.world.waterLevel;
  scene.add(water);
}

/** Village plateau centre height (spawn) — handy for games that need a flat reference. */
export const SPAWN_Y = (heights: Heightfield) => heights.heightAt(CONFIG.spawn.x, CONFIG.spawn.z);
export { lerp };
