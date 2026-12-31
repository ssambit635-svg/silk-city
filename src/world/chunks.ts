import * as THREE from 'three';
import { CONFIG, clamp, smoothstep } from '../config';
import { BIOME, DEM_ACTIVE, STREAM_POINTS, detailNoise, distToStream, type Heightfield } from './heightfield';
import { injectHeightFog } from './heightfog';
import { distToPath, PATH_ROUTES } from './path';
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
import { addCircle, removeColliders } from './collision';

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
  // Phase 1.21 global instanced pools: ONE InstancedMesh per tree variant
  // (kind x band x seed) and per rock variant, scene-wide. Per-chunk
  // instancing cost 24 draw calls/chunk (~750 total); pools cost ~45 total
  // regardless of chunk count. Rebuilt on chunk load/unload, band change,
  // or preset switch (dirty flag flushed in update()).
  private treePools = new Map<string, THREE.InstancedMesh>();
  private rockPools = new Map<string, THREE.InstancedMesh>();
  private poolsDirty = true;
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
    // Phase 1.21: draw-distance is a preset lever (low 560 / med 700 /
    // high 800 m) — the draw-call budget lever; visuals of the near field
    // stay preset-independent.
    const loadR = presetOf().chunkLoadRadius ?? CONFIG.chunks.loadRadius;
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
        desired.set(`${cx},${cz}`, { cx, cz, dist: rd });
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

    // LOD band changes rebuild that chunk's tree meshes. Phase 1.21:
    // bands keyed by RECT distance to the chunk (not chunk centre) — a tree
    // at this chunk's near edge must show full LOD when the player stands
    // next to it; centre-distance banding turned near-edge trees into far
    // billboard "puffs on sticks" (user-reported: tall tan column).
    for (const chunk of this.chunks.values()) {
      const band = this.bandFor(this.rectDist(chunk.cx, chunk.cz, focus.x, focus.z));
      if (band !== chunk.band) this.applyBand(chunk, band);
    }

    // Far ridge ring follows, snapped to the chunk grid so it never swims.
    this.silhouette.position.set(
      Math.round(focus.x / size) * size,
      0,
      Math.round(focus.z / size) * size,
    );

    if (this.poolsDirty) this.rebuildPools();

    let instances = 0;
    for (const c of this.chunks.values()) instances += c.instances;
    this.stats.loaded = this.chunks.size;
    this.stats.instances = instances;
  }

  private bandFor(rectDist: number): Band {
    if (rectDist < CONFIG.veg.treeFullM) return 0;
    if (rectDist < CONFIG.veg.treeMidM) return 1;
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
      this.applyBand(chunk, this.bandFor(this.rectDist(chunk.cx, chunk.cz, this.lastFocus.x, this.lastFocus.z)));
      this.registerChunkColliders(chunk);
    }
  }

  /**
   * Exact min distance from an axis-aligned rect to a polyline (0 when a
   * segment crosses/touches the rect). Phase 1.21 perf: per-vertex
   * distToStream/distToPath cost ~40% of chunk build; when the whole chunk
   * rect is beyond the term's influence radius the per-vertex calls are
   * skipped with an identical result (the smoothstep/exp terms are zero).
   */
  private rectPolylineDist(
    minX: number, minZ: number, maxX: number, maxZ: number,
    pts: readonly (readonly [number, number])[] | readonly { x: number; z: number }[],
  ): number {
    let best = Infinity;
    const ptToRect = (px: number, pz: number) => {
      const dx = Math.max(minX - px, 0, px - maxX);
      const dz = Math.max(minZ - pz, 0, pz - maxZ);
      return Math.hypot(dx, dz);
    };
    const segRect = (ax: number, az: number, bx: number, bz: number): number => {
      // Exact segment-rect distance: Liang-Barsky clip => crossing = 0;
      // otherwise endpoints-to-rect and corners-to-segment cover the min.
      const dx = bx - ax;
      const dz = bz - az;
      let t0 = 0;
      let t1 = 1;
      let crosses = true;
      for (const [p, q] of [[-dx, ax - minX], [dx, maxX - ax], [-dz, az - minZ], [dz, maxZ - az]] as const) {
        if (p === 0) {
          if (q < 0) { crosses = false; break; }
        } else {
          const r = q / p;
          if (p < 0) { if (r > t1) { crosses = false; break; } if (r > t0) t0 = r; }
          else { if (r < t0) { crosses = false; break; } if (r < t1) t1 = r; }
        }
      }
      if (crosses && t0 <= t1) return 0;
      let m = Math.min(ptToRect(ax, az), ptToRect(bx, bz));
      const len2 = dx * dx + dz * dz || 1e-9;
      for (const [cx, cz] of [[minX, minZ], [maxX, minZ], [minX, maxZ], [maxX, maxZ]] as const) {
        let t = ((cx - ax) * dx + (cz - az) * dz) / len2;
        t = Math.max(0, Math.min(1, t));
        m = Math.min(m, Math.hypot(cx - (ax + dx * t), cz - (az + dz * t)));
      }
      return m;
    };
    const P: readonly (readonly [number, number])[] = pts.map((p) =>
      'x' in p ? (([p.x, p.z] as const)) : (p as readonly [number, number]),
    );
    for (let i = 0; i < P.length - 1; i++) {
      const d = segRect(P[i][0], P[i][1], P[i + 1][0], P[i + 1][1]);
      if (d < best) best = d;
      if (best === 0) break;
    }
    return best;
  }

  private biomeColor(x: number, z: number, h: number, slope: number, moist: number, out: THREE.Color, nearRiver = true, nearPath = true) {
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
    const sd = nearRiver ? distToStream(x, z) : 999;
    const wetBand = Math.exp(-(sd * sd) / 72);
    out.lerp(PAL.wetRock, wetBand * clamp(rockF * 0.9 + smoothstep(0.16, 0.3, slope) * 0.6, 0, 1) * 0.6);
    // Dirt path (DEM village connectors; inert in the procedural valley
    // where chunks never come near a route).
    const pd = nearPath ? distToPath(x, z) : 9999;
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
    // Phase 1.21 perf gate (identical colours): skip per-vertex river/path
    // distances when the chunk rect is beyond their influence radii.
    const nearRiver = this.rectPolylineDist(originX, originZ, originX + size, originZ + size, STREAM_POINTS) <= 30;
    let nearPath = false;
    if (PATH_ROUTES.length) {
      for (const route of PATH_ROUTES) {
        if (this.rectPolylineDist(originX, originZ, originX + size, originZ + size, route) <= CONFIG.path.width * 1.5 + 0.5) {
          nearPath = true;
          break;
        }
      }
    }
    const nor = geo.attributes.normal;
    const colors = new Float32Array(pos.count * 3);
    const col = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i);
      const wz = pos.getZ(i);
      this.biomeColor(wx, wz, pos.getY(i), clamp(1 - nor.getY(i), 0, 1), this.heights.moistureAt(wx, wz), col, nearRiver, nearPath);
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
      else (!nearPath || distToPath(cxw, czw) >= CONFIG.path.width * 1.35 ? grassIdx : soilIdx).push(a, b, c);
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
    this.registerChunkColliders(chunk);
    this.chunks.set(`${cx},${cz}`, chunk);
    this.root.add(group);
  }

  private createRocks(_chunk: Chunk) {
    // Phase 1.21: rocks now live in the global pools (rebuildPools).
    this.poolsDirty = true;
  }

  /** Band assignment only; meshes come from the global pools. */
  private applyBand(chunk: Chunk, band: Band) {
    chunk.band = band;
    this.poolsDirty = true;
  }

  private ensurePool(
    map: Map<string, THREE.InstancedMesh>,
    key: string,
    geo: THREE.BufferGeometry,
    mat: THREE.Material | THREE.Material[],
    need: number,
    castShadow: boolean,
    depthMat?: THREE.Material,
  ): THREE.InstancedMesh {
    let mesh = map.get(key);
    const cap = mesh ? mesh.instanceMatrix.count : 0;
    if (!mesh || cap < need) {
      if (mesh) {
        this.root.remove(mesh);
        mesh.dispose();
      }
      mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, Math.ceil(need * 1.3) + 16));
      mesh.frustumCulled = false;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      if (depthMat) mesh.customDepthMaterial = depthMat;
      this.root.add(mesh);
      map.set(key, mesh);
    }
    mesh.count = need;
    return mesh;
  }

  /** Rewrite all pool instance matrices from the loaded chunks. */
  private rebuildPools() {
    const stride = this.chunkStride;
    const bandName = ['full', 'mid', 'far'] as const;
    const kinds: TreeKind[] = ['pine', 'blossom'];
    // Pass 1: per-pool counts (+ per-chunk instance totals for stats).
    const treeNeed = new Map<string, number>();
    const rockNeed = new Map<string, number>();
    const bump = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
    for (const chunk of this.chunks.values()) {
      let inst = 0;
      for (const kind of kinds) {
        for (let v = 0; v < 3; v++) {
          const all = chunk.trees.filter((t) => t.kind === kind && t.v === v);
          const n = stride > 1 ? all.filter((_, i) => i % stride === 0).length : all.length;
          if (n) bump(treeNeed, `${kind}:${chunk.band}:${v}`, n);
          inst += n;
        }
      }
      for (let v = 0; v < 4; v++) {
        const all = chunk.rocks.filter((r) => r.v === v);
        const n = stride > 1 ? all.filter((_, i) => i % stride === 0).length : all.length;
        if (n) {
          bump(rockNeed, `b${v}`, n);
          bump(rockNeed, `m${v}`, n);
        }
        inst += n * 2;
      }
      const ns = stride > 1 ? chunk.stones.filter((_, i) => i % stride === 0).length : chunk.stones.length;
      if (ns) bump(rockNeed, 'stones', ns);
      inst += ns;
      chunk.instances = inst;
    }
    // Ensure pool meshes exist with enough capacity.
    const treeMesh = new Map<string, THREE.InstancedMesh>();
    for (const kind of kinds) {
      for (let band = 0; band < 3; band++) {
        for (let v = 0; v < 3; v++) {
          const key = `${kind}:${band}:${v}`;
          const build = this.treeSets[kind][bandName[band]][v];
          treeMesh.set(key, this.ensurePool(this.treePools, key, build.geometry, build.materials, treeNeed.get(key) ?? 0, true, treeDepthMaterial(build)));
        }
      }
    }
    const rockMesh = new Map<string, THREE.InstancedMesh>();
    for (let v = 0; v < 4; v++) {
      const rb = v < 3 ? this.nearRocks[v] : this.farRock;
      rockMesh.set(`b${v}`, this.ensurePool(this.rockPools, `b${v}`, rb.body, this.rockMat, rockNeed.get(`b${v}`) ?? 0, true));
      rockMesh.set(`m${v}`, this.ensurePool(this.rockPools, `m${v}`, rb.moss, this.mossMat, rockNeed.get(`m${v}`) ?? 0, false));
    }
    rockMesh.set('stones', this.ensurePool(this.rockPools, 'stones', this.stoneGeo, this.rockMat, rockNeed.get('stones') ?? 0, true));
    // Pass 2: write matrices + per-instance tint (same formula as before).
    const cursors = new Map<string, number>();
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const v3 = new THREE.Vector3();
    const sc = new THREE.Vector3(1, 1, 1);
    const col = new THREE.Color();
    const write = (
      mesh: THREE.InstancedMesh, key: string,
      x: number, y: number, z: number, yaw: number, s: number, seed: number,
    ) => {
      const i = cursors.get(key) ?? 0;
      cursors.set(key, i + 1);
      e.set(0, yaw, 0);
      q.setFromEuler(e);
      v3.set(x, y, z);
      sc.set(s, s, s);
      m4.compose(v3, q, sc);
      mesh.setMatrixAt(i, m4);
      const tv = 0.86 + (((i * 37 + seed) % 10) / 10) * 0.28;
      col.setRGB(tv, tv * (0.96 + ((i * 13) % 7) * 0.012), tv * 0.97);
      mesh.setColorAt(i, col);
    };
    for (const chunk of this.chunks.values()) {
      for (const kind of kinds) {
        for (let v = 0; v < 3; v++) {
          const key = `${kind}:${chunk.band}:${v}`;
          const mesh = treeMesh.get(key)!;
          const all = chunk.trees.filter((t) => t.kind === kind && t.v === v);
          const spots = stride > 1 ? all.filter((_, i) => i % stride === 0) : all;
          const seed = chunk.cx * 3 + chunk.cz + v * 17;
          for (const t of spots) write(mesh, key, t.x, t.y, t.z, t.yaw, t.s, seed);
        }
      }
      for (let v = 0; v < 4; v++) {
        const all = chunk.rocks.filter((r) => r.v === v);
        const spots = stride > 1 ? all.filter((_, i) => i % stride === 0) : all;
        const seed = chunk.cx * 7 + chunk.cz;
        for (const r of spots) {
          write(rockMesh.get(`b${v}`)!, `b${v}`, r.x, r.y, r.z, r.yaw, r.s, seed);
          write(rockMesh.get(`m${v}`)!, `m${v}`, r.x, r.y, r.z, r.yaw, r.s, seed);
        }
      }
      const stoneSpots = stride > 1 ? chunk.stones.filter((_, i) => i % stride === 0) : chunk.stones;
      for (const st of stoneSpots) write(rockMesh.get('stones')!, 'stones', st.x, st.y, st.z, st.yaw, st.s, chunk.cx * 11 + chunk.cz);
    }
    for (const mesh of [...treeMesh.values(), ...rockMesh.values()]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.poolsDirty = false;
  }

  /**
   * Phase 1.21 colliders for this chunk's visible instances only (same
   * stride filter as the meshes, so low preset never has invisible walls):
   * trunk cylinders for trees, footprint circles for boulders.
   */
  private registerChunkColliders(chunk: Chunk) {
    const key = `${chunk.cx},${chunk.cz}`;
    removeColliders(key);
    const stride = this.chunkStride;
    // Mirror the mesh subgroup filters exactly (applyBand groups by
    // kind+variant, createRocks by rock variant).
    const kinds: TreeKind[] = ['pine', 'blossom'];
    for (const kind of kinds) {
      for (let v = 0; v < 3; v++) {
        const all = chunk.trees.filter((t) => t.kind === kind && t.v === v);
        const spots = stride > 1 ? all.filter((_, i) => i % stride === 0) : all;
        for (const t of spots) addCircle(t.x, t.z, 0.32 * t.s, t.y + 15, key);
      }
    }
    for (let v = 0; v < 4; v++) {
      const all = chunk.rocks.filter((r) => r.v === v);
      const spots = stride > 1 ? all.filter((_, i) => i % stride === 0) : all;
      for (const r of spots) addCircle(r.x, r.z, 0.78 * r.s, r.y + 1.05 * r.s, key);
    }
  }

  private disposeChunk(key: string, chunk: Chunk) {
    this.poolsDirty = true;
    removeColliders(`${chunk.cx},${chunk.cz}`);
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
