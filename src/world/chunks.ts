import * as THREE from 'three';
import { CONFIG, clamp, smoothstep } from '../config';
import { BIOME, DEM_ACTIVE, detailNoise, distToStream, type Heightfield } from './heightfield';
import { injectHeightFog } from './heightfog';
import { distToPath } from './path';
import { grassSurface, rockSurface, soilSurface } from '../render/groundMaterials';
import { mulberry32 } from './props';
import {
  buildBlossomTree,
  buildPineTree,
  treeDepthMaterial,
  type TreeBuild,
  type TreeLod,
} from './trees/index';
import {
  buildBoulder,
  buildFarRock,
  buildStone,
  rockMaterials,
  mossMaterial,
  type RockBuild,
} from './rocks/index';
import { presetOf, type QualityPreset } from '../core/quality';

/*
 * Chunked outer world — everything beyond the central 2048 m valley square.
 *
 * - 256 m terrain chunks on a grid aligned to the central square (the legacy
 *   valley mesh covers chunk columns/rows -4..3 on both axes, so outer chunks
 *   butt seamlessly against it).
 * - Chunks load when their rect comes within CONFIG.chunks.loadRadius of the
 *   player and unload beyond unloadRadius (hysteresis). At most
 *   buildPerFrame chunks generate per frame (background step); spot placement
 *   is seeded per chunk (chunkSeed) so a given spot always looks identical.
 * - Per chunk: terrain mesh, instanced realistic trees (blossom / weeping
 *   purple / pine from src/world/trees, 3 variants each; player-distance LOD
 *   bands: full <60 m, mid <150 m, billboards beyond — rebuilt when a chunk
 *   crosses a band), and mossy boulders + small stones (src/world/rocks).
 *   Grass + wildflowers remain the player-following instanced pool in
 *   world/grass.ts: a static per-chunk scatter cannot hold walking-distance
 *   density without hundreds of thousands of instances, and the pool
 *   guarantees the "dense near, thinning to zero at ~62 m" rule everywhere.
 * - Beyond the loaded ring: a far ocean disc and a jagged silhouette ridge
 *   ring that follows the player (snapped to the chunk grid), so the horizon
 *   never shows the world edge. Height/stream fog softens the seams.
 */

type Band = 0 | 1 | 2;

type TreeKind = 'pine' | 'blossom';
interface TreeSpot {
  x: number;
  z: number;
  y: number;
  yaw: number;
  s: number;
  kind: TreeKind;
  v: number; // variant 0..2
}
interface Spot {
  x: number;
  z: number;
  y: number;
  yaw: number;
  s: number;
  v?: number; // rock variant (3 = far chunk)
}
interface Chunk {
  cx: number;
  cz: number;
  group: THREE.Group;
  terrainGeo: THREE.BufferGeometry;
  treeMeshes: THREE.InstancedMesh[];
  rockMeshes: THREE.InstancedMesh[];
  trees: TreeSpot[];
  rocks: Spot[];
  stones: Spot[];
  band: Band;
  instances: number;
}

const PAL = {
  seabed: new THREE.Color('#8d8262'),
  sand: new THREE.Color('#d3bf92'),
  grassDry: new THREE.Color('#9aa85c'),
  grassLush: new THREE.Color('#5f8340'),
  forestFloor: new THREE.Color('#4d6b38'),
  earth: new THREE.Color('#8a7355'),
  rock: new THREE.Color('#8b8478'),
  scree: new THREE.Color('#a79b85'),
  dryEarth: new THREE.Color('#97835f'),
  moss: new THREE.Color('#43633a'),
  rockLight: new THREE.Color('#a39a8c'),
  wetRock: new THREE.Color('#55504a'),
  pathCentre: new THREE.Color('#6f5b40'),
};
const WHITE_TINT = new THREE.Color('#ffffff');

/** Deterministic per-chunk seed (same spot => same world, every session). */
function chunkSeed(cx: number, cz: number): number {
  let h = CONFIG.world.seed >>> 0;
  h ^= Math.imul(cx + 1000, 374761393);
  h ^= Math.imul(cz + 1000, 668265263);
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export class ChunkManager {
  readonly stats = { loaded: 0, instances: 0 };
  private root = new THREE.Group();
  private chunks = new Map<string, Chunk>();
  private treeSets: Record<TreeKind, Record<TreeLod, TreeBuild[]>>;
  private nearRocks: RockBuild[];
  private farRock: RockBuild;
  private stoneGeo: THREE.BufferGeometry;
  private rockMat: THREE.Material;
  private mossMat: THREE.Material;
  private chunkStride = 1; // density lever only (preset instance count)
  private lastFocus = new THREE.Vector3();
  private silhouette: THREE.Mesh;

  constructor(private heights: Heightfield, scene: THREE.Scene) {
    scene.add(this.root);

    // Terrain materials are the shared scanned set (grass/soil/rock from
    // groundMaterials); biome vertex colours tint them by <=15% (biomeColor).

    // Realistic trees (src/world/trees): 3 variants per kind per LOD, built
    // once and shared by every chunk's instanced meshes.
    const mkSet = (
      fn: (seed: number, lod: TreeLod) => TreeBuild,
      seeds: number[],
    ): Record<TreeLod, TreeBuild[]> => ({
      full: seeds.map((sd) => fn(sd, 'full')),
      mid: seeds.map((sd) => fn(sd, 'mid')),
      far: seeds.map((sd) => fn(sd, 'far')),
    });
    this.treeSets = {
      pine: mkSet(buildPineTree, [707, 808, 909]),
      blossom: mkSet(buildBlossomTree, [101, 202, 303]),
    };
    this.nearRocks = [buildBoulder(11), buildBoulder(23), buildBoulder(47)];
    this.farRock = buildFarRock(71);
    this.stoneGeo = buildStone(97);
    this.rockMat = rockMaterials();
    this.mossMat = mossMaterial();
    this.chunkStride = presetOf().chunkStride;

    // Far ocean disc under the central one: water continues to the horizon
    // everywhere the legacy disc (radius ~1.47 km around the origin) ends.
    const oceanMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#2a6078'),
      transparent: true,
      opacity: 0.82,
      roughness: 0.16,
      metalness: 0,
      clearcoat: 0.6,
      clearcoatRoughness: 0.3,
      envMapIntensity: CONFIG.materials.waterEnvIntensity,
    });
    injectHeightFog(oceanMat);
    const ocean = new THREE.Mesh(new THREE.CircleGeometry(4200, 48).rotateX(-Math.PI / 2), oceanMat);
    ocean.position.y = CONFIG.world.waterLevel - 0.06;
    // DEM mode: terrain.ts already lays a 9.5 km ocean disc; the far-ridge
    // silhouette is pointless against real 1600 m peaks. Hide both.
    ocean.visible = !DEM_ACTIVE;
    scene.add(ocean);

    this.silhouette = this.buildSilhouette();
    this.silhouette.visible = !DEM_ACTIVE;
    scene.add(this.silhouette);
  }

  /** Jagged far-ridge ring (one draw) that snaps along with the player. */
  private buildSilhouette(): THREE.Mesh {
    const SEG = 160;
    const R = 1750;
    const rnd = mulberry32(555);
    const peaks: number[] = [];
    for (let i = 0; i < SEG; i++) peaks.push(70 + rnd() * 240);
    // Smooth once so ridges read as ranges, not sawteeth.
    const smooth = peaks.map((p, i) => (peaks[(i - 1 + SEG) % SEG] + p * 2 + peaks[(i + 1) % SEG]) / 4);
    const positions: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      const x = Math.cos(a) * R;
      const z = Math.sin(a) * R;
      positions.push(x, -40, z, x, smooth[i % SEG], z);
      if (i < SEG) {
        const b = i * 2;
        indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#8fa8bc'),
      transparent: true,
      opacity: 0.42,
      fog: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    return mesh;
  }

  update(_dt: number, focus: THREE.Vector3) {
    this.lastFocus.copy(focus);
    const size = CONFIG.chunks.size;
    const loadR = CONFIG.chunks.loadRadius;
    const unloadR = CONFIG.chunks.unloadRadius;
    const halfChunks = CONFIG.world.size / 2 / size; // 4: central square = chunks -4..3

    // Desired outer chunks near the player (rect distance <= loadRadius).
    const desired = new Map<string, { cx: number; cz: number; dist: number }>();
    const cx0 = Math.floor((focus.x - loadR) / size) - 1;
    const cx1 = Math.floor((focus.x + loadR) / size) + 1;
    const cz0 = Math.floor((focus.z - loadR) / size) - 1;
    const cz1 = Math.floor((focus.z + loadR) / size) + 1;
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        // Procedural: the central valley mesh covers chunks -4..3. DEM mode:
        // chunks build the whole 10 km window, central square included.
        if (!DEM_ACTIVE && cx >= -halfChunks && cx < halfChunks && cz >= -halfChunks && cz < halfChunks) continue;
        const rd = this.rectDist(cx, cz, focus.x, focus.z);
        if (rd > loadR) continue;
        const centerDist = Math.hypot(cx * size + size / 2 - focus.x, cz * size + size / 2 - focus.z);
        desired.set(`${cx},${cz}`, { cx, cz, dist: centerDist });
      }
    }

    // Build at most buildPerFrame chunks, nearest first (background step).
    const queue = [...desired.values()]
      .filter((d) => !this.chunks.has(`${d.cx},${d.cz}`))
      .sort((a, b) => a.dist - b.dist);
    let budget = CONFIG.chunks.buildPerFrame;
    for (const q of queue) {
      if (budget <= 0) break;
      this.buildChunk(q.cx, q.cz, this.bandFor(q.dist));
      budget--;
    }

    // Unload the farthest stale chunks (bounded per frame to avoid hitches).
    let removed = 0;
    for (const [key, chunk] of [...this.chunks.entries()]) {
      if (removed >= 6) break;
      if (this.rectDist(chunk.cx, chunk.cz, focus.x, focus.z) > unloadR) {
        this.disposeChunk(key, chunk);
        removed++;
      }
    }

    // LOD band changes rebuild that chunk's tree meshes.
    for (const chunk of this.chunks.values()) {
      const centerDist = Math.hypot(
        chunk.cx * size + size / 2 - focus.x,
        chunk.cz * size + size / 2 - focus.z,
      );
      const band = this.bandFor(centerDist);
      if (band !== chunk.band) this.applyBand(chunk, band);
    }

    // Far ridge ring follows, snapped to the chunk grid so it never swims.
    this.silhouette.position.set(
      Math.round(focus.x / size) * size,
      0,
      Math.round(focus.z / size) * size,
    );

    let instances = 0;
    for (const c of this.chunks.values()) instances += c.instances;
    this.stats.loaded = this.chunks.size;
    this.stats.instances = instances;
  }

  private bandFor(centerDist: number): Band {
    if (centerDist < CONFIG.veg.treeFullM) return 0;
    if (centerDist < CONFIG.veg.treeMidM) return 1;
    return 2;
  }

  private rectDist(cx: number, cz: number, x: number, z: number): number {
    const size = CONFIG.chunks.size;
    const minX = cx * size;
    const minZ = cz * size;
    const dx = Math.max(minX - x, 0, x - (minX + size));
    const dz = Math.max(minZ - z, 0, z - (minZ + size));
    return Math.hypot(dx, dz);
  }

  /**
   * Quality preset switch (density only): stride-thins tree/rock/stone
   * instances in loaded chunks and rebuilds their meshes. Tree shapes and
   * LOD bands are preset-independent (approved look on every preset).
   */
  setQuality(p: QualityPreset) {
    this.chunkStride = p.chunkStride;
    const size = CONFIG.chunks.size;
    for (const chunk of this.chunks.values()) {
      for (const m of chunk.rockMeshes) {
        chunk.group.remove(m);
        m.dispose();
      }
      chunk.rockMeshes = [];
      this.createRocks(chunk);
      const centerDist = Math.hypot(
        chunk.cx * size + size / 2 - this.lastFocus.x,
        chunk.cz * size + size / 2 - this.lastFocus.z,
      );
      this.applyBand(chunk, this.bandFor(centerDist));
    }
  }

  private biomeColor(x: number, z: number, h: number, slope: number, moist: number, out: THREE.Color) {
    const water = CONFIG.world.waterLevel;
    if (h < water) {
      out.copy(PAL.sand).lerp(PAL.seabed, smoothstep(-0.4, -3.5, h));
      out.lerp(WHITE_TINT, CONFIG.ground.vertexTintMix);
      return;
    }
    out.copy(PAL.grassDry).lerp(PAL.grassLush, clamp(moist * 1.5 - 0.15, 0, 1));
    out.lerp(PAL.forestFloor, clamp((moist - 0.62) * 2.4, 0, 1) * 0.7);
    const det = detailNoise(x, z);
    out.lerp(PAL.dryEarth, smoothstep(0.6, 0.82, det) * smoothstep(0.58, 0.3, moist) * 0.55);
    out.lerp(PAL.moss, smoothstep(water + 3.4, water + 0.7, h) * smoothstep(0.42, 0.72, moist) * 0.5);
    out.multiplyScalar(0.9 + det * 0.18);
    out.lerp(PAL.earth, smoothstep(0.08, 0.3, slope) * 0.65);
    out.lerp(PAL.scree, smoothstep(0.16, 0.3, slope) * (1 - smoothstep(0.42, 0.58, slope)) * smoothstep(BIOME.screeH0, BIOME.screeH1, h) * 0.7);
    const rockF = Math.max(smoothstep(0.27, 0.5, slope), smoothstep(BIOME.rockH0, BIOME.rockH1, h) * 0.85);
    out.lerp(PAL.rock, rockF);
    out.lerp(PAL.rockLight, smoothstep(0.42, 0.14, slope) * smoothstep(BIOME.crestH0, BIOME.crestH1, h) * 0.65);
    const sd = distToStream(x, z);
    const wetBand = Math.exp(-(sd * sd) / 72);
    out.lerp(PAL.wetRock, wetBand * clamp(rockF * 0.9 + smoothstep(0.16, 0.3, slope) * 0.6, 0, 1) * 0.6);
    // Dirt path (DEM village connectors; inert in the procedural valley
    // where chunks never come near a route).
    const pd = distToPath(x, z);
    out.lerp(PAL.dryEarth, smoothstep(CONFIG.path.width * 1.5, CONFIG.path.width * 0.6, pd) * 0.75);
    out.lerp(PAL.pathCentre, smoothstep(CONFIG.path.width, CONFIG.path.width * 0.3, pd) * 0.85);
    out.lerp(WHITE_TINT, CONFIG.ground.vertexTintMix);
  }

  private buildChunk(cx: number, cz: number, band: Band) {
    const size = CONFIG.chunks.size;
    const seg = CONFIG.chunks.terrainSegments;
    const originX = cx * size;
    const originZ = cz * size;
    const centerX = originX + size / 2;
    const centerZ = originZ + size / 2;
    const group = new THREE.Group();

    // Terrain (world-space vertices so frustum culling stays correct).
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const wx = centerX + pos.getX(i);
      const wz = centerZ + pos.getZ(i);
      pos.setXYZ(i, wx, this.heights.heightAt(wx, wz), wz);
    }
    geo.computeVertexNormals();
    const nor = geo.attributes.normal;
    const colors = new Float32Array(pos.count * 3);
    const col = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i);
      const wz = pos.getZ(i);
      this.biomeColor(wx, wz, pos.getY(i), clamp(1 - nor.getY(i), 0, 1), this.heights.moistureAt(wx, wz), col);
      col.toArray(colors, i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    // Material groups like the central valley: grass / path soil / steep rock.
    const grassIdx: number[] = [];
    const soilIdx: number[] = [];
    const rockIdx: number[] = [];
    const srcIndex = geo.index!.array;
    for (let f = 0; f < srcIndex.length; f += 3) {
      const a = srcIndex[f];
      const b = srcIndex[f + 1];
      const c = srcIndex[f + 2];
      const cxw = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
      const czw = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
      const sAvg = 1 - (nor.getY(a) + nor.getY(b) + nor.getY(c)) / 3;
      if (sAvg > 0.24) rockIdx.push(a, b, c);
      else (distToPath(cxw, czw) < CONFIG.path.width * 1.35 ? soilIdx : grassIdx).push(a, b, c);
    }
    geo.setIndex([...grassIdx, ...soilIdx, ...rockIdx]);
    geo.clearGroups();
    geo.addGroup(0, grassIdx.length, 0);
    geo.addGroup(grassIdx.length, soilIdx.length, 1);
    geo.addGroup(grassIdx.length + soilIdx.length, rockIdx.length, 2);
    const terrain = new THREE.Mesh(geo, [grassSurface(), soilSurface(), rockSurface()]);
    terrain.receiveShadow = true;
    group.add(terrain);

    // Seeded scatter (same chunk => same spots, every visit).
    const rnd = mulberry32(chunkSeed(cx, cz));
    const trees: TreeSpot[] = [];
    let attempts = 0;
    while (trees.length < 175 && attempts++ < 700) {
      const x = originX + rnd() * size;
      const z = originZ + rnd() * size;
      const h = this.heights.heightAt(x, z);
      if (h < 1.1 || h >= BIOME.treeLine) continue; // nothing above the rock line
      if (this.heights.slopeAt(x, z) > 0.5) continue;
      const moist = this.heights.moistureAt(x, z);
      let accept = clamp((moist - 0.28) * 1.7, 0.03, 1);
      if (h > BIOME.forestBase) accept = Math.max(accept, 0.55); // slope forest is dense
      if (rnd() > accept) continue;
      const pine = h >= BIOME.coniferMin || (h > BIOME.forestBase && moist > 0.66);
      const kind: TreeKind = pine ? 'pine' : 'blossom';
      trees.push({
        x, z, y: h - 0.06, yaw: rnd() * Math.PI * 2,
        s: 0.95 + rnd() * 0.65, kind, v: Math.floor(rnd() * 3),
      });
    }

    const rocks: Spot[] = [];
    const stones: Spot[] = [];
    attempts = 0;
    while (rocks.length < 22 && attempts++ < 160) {
      const x = originX + rnd() * size;
      const z = originZ + rnd() * size;
      const h = this.heights.heightAt(x, z);
      if (h < 0.4) continue;
      if (distToStream(x, z) < 4) continue;
      const slope = this.heights.slopeAt(x, z);
      const s = Math.min(1.9, (0.5 + rnd() * 1.0) * (slope > 0.35 ? 1.5 : 1));
      const far = slope > 0.35 && rnd() < 0.5;
      rocks.push({
        x,
        z,
        y: h - s * 0.34,
        yaw: rnd() * Math.PI * 2,
        s,
        v: far ? 3 : Math.floor(rnd() * 3),
      });
      // Small stones scattered around the base.
      const ns = 1 + Math.floor(rnd() * 3);
      for (let j = 0; j < ns; j++) {
        const ang = rnd() * Math.PI * 2;
        const rr = s * (0.95 + rnd() * 1.1);
        const sx = x + Math.cos(ang) * rr;
        const sz = z + Math.sin(ang) * rr;
        const ss = 0.09 + rnd() * 0.3;
        stones.push({ x: sx, z: sz, y: this.heights.heightAt(sx, sz) - ss * 0.3, yaw: rnd() * Math.PI * 2, s: ss });
      }
    }

    const chunk: Chunk = {
      cx,
      cz,
      group,
      terrainGeo: geo,
      treeMeshes: [],
      rockMeshes: [],
      trees,
      rocks,
      stones,
      band,
      instances: 0,
    };
    this.applyBand(chunk, band);
    this.createRocks(chunk);
    this.chunks.set(`${cx},${cz}`, chunk);
    this.root.add(group);
  }

  private makeInstanced(
    geo: THREE.BufferGeometry,
    mat: THREE.Material | THREE.Material[],
    spots: { x: number; z: number; y: number; yaw: number; s: number }[],
    tintSeed: number,
    castShadow = true,
  ): THREE.InstancedMesh | null {
    if (!spots.length) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const col = new THREE.Color();
    spots.forEach((sp, i) => {
      e.set(0, sp.yaw, 0);
      q.setFromEuler(e);
      v.set(sp.x, sp.y, sp.z);
      sc.set(sp.s, sp.s, sp.s);
      m4.compose(v, q, sc);
      mesh.setMatrixAt(i, m4);
      const tv = 0.86 + (((i * 37 + tintSeed) % 10) / 10) * 0.28;
      col.setRGB(tv, tv * (0.96 + ((i * 13) % 7) * 0.012), tv * 0.97);
      mesh.setColorAt(i, col);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    return mesh;
  }

  private createRocks(chunk: Chunk) {
    chunk.rockMeshes = [];
    const addVariant = (rb: RockBuild, spotsIn: Spot[]) => {
      const spots = this.chunkStride > 1 ? spotsIn.filter((_, i) => i % this.chunkStride === 0) : spotsIn;
      if (!spots.length) return;
      const body = this.makeInstanced(rb.body, this.rockMat, spots, chunk.cx * 7 + chunk.cz);
      const moss = this.makeInstanced(rb.moss, this.mossMat, spots, chunk.cx * 7 + chunk.cz, false);
      if (body) {
        chunk.rockMeshes.push(body);
        chunk.group.add(body);
      }
      if (moss) {
        chunk.rockMeshes.push(moss);
        chunk.group.add(moss);
      }
    };
    this.nearRocks.forEach((rb, v) => addVariant(rb, chunk.rocks.filter((r) => r.v === v)));
    addVariant(this.farRock, chunk.rocks.filter((r) => r.v === 3));
    const stoneSpots = this.chunkStride > 1 ? chunk.stones.filter((_, i) => i % this.chunkStride === 0) : chunk.stones;
    const stones = this.makeInstanced(this.stoneGeo, this.rockMat, stoneSpots, chunk.cx * 11 + chunk.cz);
    if (stones) {
      chunk.rockMeshes.push(stones);
      chunk.group.add(stones);
    }
    chunk.instances =
      chunk.treeMeshes.reduce((a, m) => a + m.count, 0) +
      chunk.rockMeshes.reduce((a, m) => a + m.count, 0);
  }

  /** (Re)builds tree meshes for an LOD band (full <60 m, mid <150 m, far). */
  private applyBand(chunk: Chunk, band: Band) {
    for (const m of chunk.treeMeshes) {
      chunk.group.remove(m);
      m.dispose();
    }
    chunk.treeMeshes = [];
    chunk.band = band;
    const lod: TreeLod = band === 0 ? 'full' : band === 1 ? 'mid' : 'far';
    const kinds: TreeKind[] = ['pine', 'blossom'];
    for (const kind of kinds) {
      for (let v = 0; v < 3; v++) {
        const all = chunk.trees.filter((t) => t.kind === kind && t.v === v);
        const spots = this.chunkStride > 1 ? all.filter((_, i) => i % this.chunkStride === 0) : all;
        if (!spots.length) continue;
        const build = this.treeSets[kind][lod][v];
        const mesh = this.makeInstanced(
          build.geometry,
          build.materials,
          spots,
          chunk.cx * 3 + chunk.cz + v * 17,
        );
        if (mesh) {
          mesh.customDepthMaterial = treeDepthMaterial(build);
          chunk.treeMeshes.push(mesh);
          chunk.group.add(mesh);
        }
      }
    }
    chunk.instances =
      chunk.treeMeshes.reduce((a, m) => a + m.count, 0) +
      chunk.rockMeshes.reduce((a, m) => a + m.count, 0);
  }

  private disposeChunk(key: string, chunk: Chunk) {
    this.root.remove(chunk.group);
    chunk.terrainGeo.dispose();
    for (const m of chunk.treeMeshes) m.dispose();
    for (const m of chunk.rockMeshes) m.dispose();
    this.chunks.delete(key);
  }

  /** Loaded chunk meshes only (shared geometries/materials intentionally retained). */
  dispose() {
    for (const [key, chunk] of [...this.chunks.entries()]) this.disposeChunk(key, chunk);
  }
}
