import * as THREE from 'three';
import { CONFIG, clamp, smoothstep } from '../config';
import type { Heightfield } from './heightfield';
import { injectHeightFog } from './heightfog';

/*
 * Terrain mesh with per-vertex biome colours blended by height + slope +
 * moisture (no hard-edged bands):
 *   seabed → sand (coast) → grass (dry→lush→forest floor) → earth → rock/scree
 * plus a translucent water plane. Land and water each use height-attenuated
 * fog (see heightfog.ts) so the coastline melts into haze instead of ending
 * at a hard horizon. Falloff is matched to the sky's horizon colour in sky.ts.
 */
const C = {
  seabed: new THREE.Color('#8d8262'),
  deepFloor: new THREE.Color('#5f6b52'),
  sand: new THREE.Color('#d3bf92'),
  grassDry: new THREE.Color('#9aa85c'),
  grassLush: new THREE.Color('#5f8340'),
  forestFloor: new THREE.Color('#4d6b38'),
  earth: new THREE.Color('#8a7355'),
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
  const water = CONFIG.world.waterLevel;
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

    if (h < water) {
      // Seabed: pale sand in the shallows, darkening with depth.
      col.copy(C.sand).lerp(C.seabed, smoothstep(-0.4, -3.5, h));
      col.lerp(C.deepFloor, smoothstep(-3, -9, h) * 0.7);
    } else {
      // Grass gradient by moisture, then darker forest floor in wet ground.
      col.copy(C.grassDry).lerp(C.grassLush, clamp(moist * 1.5 - 0.15, 0, 1));
      col.lerp(C.forestFloor, clamp((moist - 0.62) * 2.4, 0, 1) * 0.7);
      // Bare earth creeps in on gentle slopes before rock takes over.
      col.lerp(C.earth, smoothstep(0.08, 0.3, slope) * 0.65);
      col.lerp(C.rock, smoothstep(0.27, 0.5, slope));
      // Scree near the tops.
      col.lerp(C.scree, smoothstep(34, 58, h) * 0.45);
      // Sand band at the coast, only where the ground is still gentle.
      const sandF = smoothstep(water + 2.6, water + 0.5, h) * smoothstep(0.42, 0.14, slope);
      col.lerp(C.sand, sandF);
    }
    col.multiplyScalar(varied);
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  injectHeightFog(mat);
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
  injectHeightFog(waterMat);
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = water;
  scene.add(waterMesh);
}
