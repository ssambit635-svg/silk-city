import * as THREE from 'three';
import { CONFIG, clamp, smoothstep } from '../config';
import { detailNoise, LAKE, STREAM_POINTS, type Heightfield } from './heightfield';
import { distToPath } from './path';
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
  dryEarth: new THREE.Color('#97835f'),
  moss: new THREE.Color('#43633a'),
  pathEdge: new THREE.Color('#97835f'),
  pathCentre: new THREE.Color('#6f5b40'),
  rockLight: new THREE.Color('#a39a8c'),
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
    // Worn dirt path: sits slightly below the grass and recolours the ground.
    const pd = distToPath(x, z);
    const pathCentreF = smoothstep(CONFIG.path.width, CONFIG.path.width * 0.3, pd);
    pos.setY(i, h - CONFIG.path.depress * pathCentreF * (h > water ? 1 : 0));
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
      // Second noise layer: dry-earth patches on arid ground, moss near water.
      const det = detailNoise(x, z);
      col.lerp(C.dryEarth, smoothstep(0.6, 0.82, det) * smoothstep(0.58, 0.3, moist) * 0.55);
      col.lerp(C.moss, smoothstep(water + 3.4, water + 0.7, h) * smoothstep(0.42, 0.72, moist) * 0.5);
      col.multiplyScalar(0.9 + det * 0.18);
      // Bare earth creeps in on gentle slopes before rock takes over.
      col.lerp(C.earth, smoothstep(0.08, 0.3, slope) * 0.65);
      // Scree fans at slope bottoms, then rock — by steepness AND by height
      // (above ~55 m the peaks go bare rock even where the face is gentler).
      col.lerp(C.scree, smoothstep(0.16, 0.3, slope) * (1 - smoothstep(0.42, 0.58, slope)) * smoothstep(35, 70, h) * 0.7);
      const rockF = Math.max(smoothstep(0.27, 0.5, slope), smoothstep(50, 92, h) * 0.85);
      col.lerp(C.rock, rockF);
      // Pale exposed crestrock on gentle high faces (ridge edges catch light).
      col.lerp(C.rockLight, smoothstep(0.42, 0.14, slope) * smoothstep(85, 160, h) * 0.65);
      // Sand band at the coast, only where the ground is still gentle.
      const sandF = smoothstep(water + 2.6, water + 0.5, h) * smoothstep(0.42, 0.14, slope);
      col.lerp(C.sand, sandF);
      // Dirt path over everything: soft edge, worn dark centre.
      const pathEdgeF = smoothstep(CONFIG.path.width * 1.5, CONFIG.path.width * 0.6, pd);
      col.lerp(C.pathEdge, pathEdgeF * 0.75);
      col.lerp(C.pathCentre, pathCentreF * 0.85);
    }
    col.multiplyScalar(varied);
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  // Fine ground grain (repeating noise DataTexture, multiplies vertex colour)
    // so the surface holds detail at walking distance, not just at 8 m vertices.
  const grain = new Uint8Array(128 * 128 * 4);
  {
    let gs = 1234567;
    const grnd = () => {
      gs = (gs * 16807) % 2147483647;
      return gs / 2147483647;
    };
    for (let i = 0; i < 128 * 128; i++) {
      const v = 205 + Math.floor(grnd() * 50);
      grain[i * 4] = v;
      grain[i * 4 + 1] = v;
      grain[i * 4 + 2] = v;
      grain[i * 4 + 3] = 255;
    }
  }
  const grainTex = new THREE.DataTexture(grain, 128, 128);
  grainTex.wrapS = grainTex.wrapT = THREE.RepeatWrapping;
  grainTex.repeat.set(420, 420);
  grainTex.colorSpace = THREE.SRGBColorSpace;
  grainTex.magFilter = THREE.LinearFilter;
  grainTex.minFilter = THREE.LinearMipmapLinearFilter;
  grainTex.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: grainTex, roughness: 1, metalness: 0 });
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

  // Stream + lake: reflective water following the carved channel.
  const streamMat = new THREE.MeshPhongMaterial({
    color: new THREE.Color('#2f6d94'),
    specular: new THREE.Color('#cfe8ff'),
    shininess: 110,
    transparent: true,
    opacity: 0.9,
  });
  injectHeightFog(streamMat);
  {
    // Ribbon: stations every ~7 m along the stream polyline.
    const stations: [number, number][] = [];
    for (let i = 0; i < STREAM_POINTS.length - 1; i++) {
      const [ax, az] = STREAM_POINTS[i];
      const [bx, bz] = STREAM_POINTS[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, Math.round(len / 7));
      for (let k = 0; k < steps; k++) {
        stations.push([ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps]);
      }
    }
    stations.push(STREAM_POINTS[STREAM_POINTS.length - 1]);
    const posArr: number[] = [];
    const normArr: number[] = [];
    const idxArr: number[] = [];
    stations.forEach(([sx, sz], i) => {
      const next = stations[Math.min(i + 1, stations.length - 1)];
      const prev = stations[Math.max(i - 1, 0)];
      let dx = next[0] - prev[0];
      let dz = next[1] - prev[1];
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl;
      dz /= dl;
      const px = -dz;
      const pz = dx;
      const hw = 1.8;
      const y = heights.heightAt(sx, sz) + 0.55;
      posArr.push(sx + px * hw, y, sz + pz * hw, sx - px * hw, y, sz - pz * hw);
      normArr.push(0, 1, 0, 0, 1, 0);
      if (i > 0) {
        const a = (i - 1) * 2;
        idxArr.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    });
    const ribbon = new THREE.BufferGeometry();
    ribbon.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
    ribbon.setAttribute('normal', new THREE.Float32BufferAttribute(normArr, 3));
    ribbon.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((posArr.length / 3) * 2), 2));
    ribbon.setIndex(idxArr);
    const streamMesh = new THREE.Mesh(ribbon, streamMat);
    scene.add(streamMesh);

    // Lake disc in the south-meadow basin.
    const lakeY = heights.heightAt(LAKE.x, LAKE.z) + 1.05;
    const lakeGeo = new THREE.CircleGeometry(LAKE.r, 36);
    lakeGeo.rotateX(-Math.PI / 2);
    const lake = new THREE.Mesh(lakeGeo, streamMat);
    lake.position.set(LAKE.x, lakeY, LAKE.z);
    scene.add(lake);
  }
}
