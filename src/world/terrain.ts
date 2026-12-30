import * as THREE from 'three';
import { CONFIG, clamp, smoothstep } from '../config';
import { detailNoise, distToStream, LAKE, STREAM_POINTS, type Heightfield } from './heightfield';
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
  wetRock: new THREE.Color('#55504a'), // stream banks: darker when wet
  wetEarth: new THREE.Color('#685741'),
};

/** Tileable value-noise normal map (DataTexture) for repeating ground/water detail. */
export function makeNoiseNormalTexture(size: number, strength: number, seed: number, repeat: number): THREE.DataTexture {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  let h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) h[i] = rnd();
  for (let pass = 0; pass < 3; pass++) {
    const nh = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const xm = ((x - 1 + size) % size) * 1;
        const xp = (x + 1) % size;
        const ym = ((y - 1 + size) % size) * size;
        const yp = ((y + 1) % size) * size;
        nh[y * size + x] =
          (h[y * size + x] * 2 + h[ym + x] + h[yp + x] + h[y * size + xm] + h[y * size + xp]) / 6;
      }
    }
    h = nh;
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = ((y - 1 + size) % size) * size;
      const yp = (((y + 1) % size) * size);
      const dx = (h[y * size + xp] - h[y * size + xm]) * strength;
      const dy = (h[yp + x] - h[ym + x]) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      data[i] = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function buildTerrain(
  heights: Heightfield,
  scene: THREE.Scene,
): { update: (dt: number) => void } {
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
      // Wet banks: rock/soil darkens near the stream (matches the low roughness there).
      const sdStream = distToStream(x, z);
      const wetBand = Math.exp(-(sdStream * sdStream) / 72);
      col.lerp(C.wetRock, wetBand * clamp(rockF * 0.9 + smoothstep(0.16, 0.3, slope) * 0.6, 0, 1) * 0.6);
      col.lerp(C.wetEarth, wetBand * (1 - rockF) * smoothstep(0.5, 0.18, slope) * 0.45);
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

  const groundNormal = makeNoiseNormalTexture(128, 2.2, 424243, 420);
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: grainTex,
    normalMap: groundNormal,
    normalScale: new THREE.Vector2(CONFIG.materials.terrainNormalScale, CONFIG.materials.terrainNormalScale),
    roughness: 0.93,
    metalness: 0,
    envMapIntensity: CONFIG.materials.terrainEnvIntensity,
  });
  injectHeightFog(mat);
  // Wet rock near the stream: darker (vertex colour above) AND shinier (roughness drops there).
  const fogCompile = mat.onBeforeCompile;
  mat.customProgramCacheKey = () => 'terrainWetV1';
  mat.onBeforeCompile = (shader, renderer) => {
    fogCompile(shader, renderer);
    shader.uniforms.uWetStreamWidth = { value: CONFIG.materials.wetStreamWidth };
    shader.uniforms.uWetStrength = { value: CONFIG.materials.wetStrength };
    shader.fragmentShader = (
      'uniform float uWetStreamWidth;\nuniform float uWetStrength;\n' + shader.fragmentShader
    ).replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      {
        float wetSd = streamDistance( vFogWorldPos.xz );
        float wetF = uWetStrength * exp( -( wetSd * wetSd ) / max( 1.0, 2.0 * uWetStreamWidth * uWetStreamWidth ) );
        wetF *= 1.0 - smoothstep( 4.0, 28.0, vFogWorldPos.y );
        roughnessFactor = mix( roughnessFactor, 0.3, clamp( wetF, 0.0, 1.0 ) );
      }`,
    );
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  scene.add(mesh);

  // Water: one big soft disc. (A real shoreline foam pass comes in a later phase.)
  const waterGeo = new THREE.CircleGeometry(size * 0.72, 48);
  waterGeo.rotateX(-Math.PI / 2);
  const oceanNormal = makeNoiseNormalTexture(128, 1.4, 987654, 160);
  const waterMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#2a6078'),
    transparent: true,
    opacity: 0.84,
    roughness: 0.14,
    metalness: 0,
    clearcoat: 0.7,
    clearcoatRoughness: 0.25,
    normalMap: oceanNormal,
    normalScale: new THREE.Vector2(0.3, 0.3),
    envMapIntensity: CONFIG.materials.waterEnvIntensity,
  });
  injectHeightFog(waterMat);
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = water;
  scene.add(waterMesh);

  // Stream + lake: reflective water following the carved channel.
  const streamNormal = makeNoiseNormalTexture(128, 1.8, 13579, 1);
  const streamMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#2e6d8c'),
    transparent: true,
    opacity: 0.92,
    roughness: 0.08,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    normalMap: streamNormal,
    normalScale: new THREE.Vector2(0.5, 0.5),
    envMapIntensity: CONFIG.materials.waterEnvIntensity * 1.1,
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
    const uvArr: number[] = [];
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
      uvArr.push(i * 0.55, 0, i * 0.55, 0.28); // ~12 m tiles: matches the lake disc scale
      if (i > 0) {
        const a = (i - 1) * 2;
        idxArr.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    });
    const ribbon = new THREE.BufferGeometry();
    ribbon.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
    ribbon.setAttribute('normal', new THREE.Float32BufferAttribute(normArr, 3));
    ribbon.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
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

  let waterTime = 0;
  return {
    update(dt: number) {
      waterTime += dt;
      oceanNormal.offset.set(waterTime * 0.004, waterTime * 0.0026);
      streamNormal.offset.set(waterTime * 0.012, waterTime * 0.007);
    },
  };
}
