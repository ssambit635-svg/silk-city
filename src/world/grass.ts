import * as THREE from 'three';
import { CONFIG, clamp } from '../config';
import type { Heightfield } from './heightfield';
import { distToPath } from './path';
import { detailNoise, distToStream } from './heightfield';
import { mulberry32, type CircleObstacle } from './props';

/*
 * Real grass (replaces the old cone tufts):
 *   - each tuft is 7 curved blades (built geometry, segmented with a bend
 *     curve + per-blade random tilt), heights 0.3–0.9 units against the
 *     1.8-unit player
 *   - vertex colours run dark base → lighter tips (no dark tips); per-instance
 *     tint comes from ground moisture (straw on dry ground, green on wet)
 *   - wind sway in the vertex shader uses a layered sine "noise" phased per
 *     instance, plus blades bend aside as the player brushes through them
 *   - density: full inside CONFIG.grass.denseRadius (60), thinning to none
 *     at radius (80); the pool re-scatters around the player as they travel
 *   - bare patches: near the dirt path, inside hut/rocks footprints, on
 *     steep slopes, in water and on high scree
 * Plus a static scatter of small flower patches (one extra draw call).
 */

const BLADE_RINGS = 3; // height segments per blade

/** One curved blade: segmented strip from base to a bent tip. Appends into arrays. */
function pushBlade(
  positions: number[],
  colors: number[],
  normals: number[],
  yaw: number,
  tilt: number,
  height: number,
  width: number,
  baseCol: THREE.Color,
  tipCol: THREE.Color,
  rnd: () => number,
) {
  const dirX = Math.sin(yaw);
  const dirZ = Math.cos(yaw);
  const perpX = dirZ;
  const perpZ = -dirX;
  const lean = tilt + rnd() * 0.22; // per-blade random tilt
  const tmp = new THREE.Color();
  let cx = dirX * 0.02;
  let cz = dirZ * 0.02;
  let cy = 0;
  let ang = lean * 0.3; // bend angle starts near-vertical, accumulates to the tip
  const stepLen = height / BLADE_RINGS;
  const rings: [number, number, number, number][] = []; // x,y,z,t
  rings.push([cx, cy, cz, 0]);
  for (let r = 1; r <= BLADE_RINGS; r++) {
    ang += (lean / BLADE_RINGS) * 1.7; // total tip bend = lean * 1.7 rad
    cx += dirX * Math.sin(ang) * stepLen;
    cz += dirZ * Math.sin(ang) * stepLen;
    cy += Math.cos(ang) * stepLen;
    rings.push([cx, cy, cz, r / BLADE_RINGS]);
  }
  // Width tapers to a point at the tip.
  const halfW = (r: number) => width * 0.5 * (1 - Math.pow(r / BLADE_RINGS, 1.6)) + (r === BLADE_RINGS ? 0.001 : 0);
  const pt = (ring: [number, number, number, number], side: number): [number, number, number] => {
    const w = halfW(Math.round(ring[3] * BLADE_RINGS)) * side;
    return [ring[0] + perpX * w, ring[1], ring[2] + perpZ * w];
  };
  for (let r = 0; r < BLADE_RINGS; r++) {
    const a = pt(rings[r], -1);
    const b = pt(rings[r], 1);
    const c = pt(rings[r + 1], 1);
    const d = pt(rings[r + 1], -1);
    const quad = [a, b, c, a, c, d];
    const quadT = [rings[r][3], rings[r][3], rings[r + 1][3], rings[r][3], rings[r + 1][3], rings[r + 1][3]];
    for (let k = 0; k < 6; k++) {
      positions.push(quad[k][0], quad[k][1], quad[k][2]);
      tmp.copy(baseCol).lerp(tipCol, quadT[k]);
      colors.push(tmp.r, tmp.g, tmp.b);
      normals.push(0, 1, 0); // ground-style up normals: no black backfaces
    }
  }
}

/** Tuft geometry: 7 blades fanning from a centre point. */
function tuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  const rnd = mulberry32(4242);
  const bases = [new THREE.Color('#4f6633'), new THREE.Color('#5a7038'), new THREE.Color('#47602f')];
  const tips = [new THREE.Color('#a4bd72'), new THREE.Color('#b5cb85'), new THREE.Color('#97b162')];
  for (let i = 0; i < 9; i++) {
    const yaw = (i / 9) * Math.PI * 2 + rnd() * 0.7;
    const h = 0.34 + rnd() * 0.52; // 0.34..0.86 — inside the 0.3..0.9 rule
    const tilt = 0.1 + rnd() * 0.34;
    // Wide blades (0.16–0.2 m at the base) so tufts read as grass clumps,
    // not dark spikes, from walking distance.
    pushBlade(positions, colors, normals, yaw, tilt, h, 0.16 + rnd() * 0.04, bases[i % 3], tips[i % 3], rnd);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

/** Wind + player-brush bend + height fog, shared shape for grass and flowers. */
function patchGrassShader(mat: THREE.MeshStandardMaterial, bendScale: number) {
  // bendScale changes uniform values, so grass/flowers must not share a cached program.
  mat.customProgramCacheKey = () => 'windgrass' + bendScale;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = { value: 0 };
    shader.uniforms.uWindStrength = { value: CONFIG.grass.windStrength * bendScale };
    shader.uniforms.uPlayerXZ = { value: new THREE.Vector2(0, 9999) };
    shader.uniforms.uPlayerBendR = { value: CONFIG.grass.playerBendRadius };
    shader.uniforms.uPlayerBendS = { value: CONFIG.grass.playerBendStrength * bendScale };
    shader.uniforms.uFogDensityH = { value: CONFIG.atmosphere.fogDensity };
    shader.uniforms.uFogHeightFalloff = { value: CONFIG.atmosphere.fogHeightFalloff };
    mat.userData.shader = shader;

    shader.vertexShader = (
      'uniform float uWindTime;\nuniform float uWindStrength;\nuniform vec2 uPlayerXZ;\nuniform float uPlayerBendR;\nuniform float uPlayerBendS;\n' +
      'varying float vFogWorldY;\n' +
      shader.vertexShader
    )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec4 gInst = vec4( 0.0 );
          vec3 iRight = vec3( 1.0, 0.0, 0.0 );
          vec3 iFwd = vec3( 0.0, 0.0, 1.0 );
          #ifdef USE_INSTANCING
            gInst = instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
            iRight = normalize( vec3( instanceMatrix[ 0 ][ 0 ], instanceMatrix[ 0 ][ 1 ], instanceMatrix[ 0 ][ 2 ] ) );
            iFwd = normalize( vec3( instanceMatrix[ 2 ][ 0 ], instanceMatrix[ 2 ][ 1 ], instanceMatrix[ 2 ][ 2 ] ) );
          #endif
          float bendW = pow( clamp( position.y / 0.86, 0.0, 1.0 ), 2.0 );
          // Layered-sine noise, phased per instance in world XZ → organic gusts.
          float ph = uWindTime + gInst.x * 0.32 + gInst.z * 0.21;
          float gust = sin( ph ) * 0.55 + sin( ph * 1.7 + 1.3 ) * 0.3 + sin( ph * 3.1 + 4.0 ) * 0.18;
          transformed.x += gust * uWindStrength * bendW;
          transformed.z += cos( ph * 0.83 + sin( ph * 0.37 ) ) * uWindStrength * 0.6 * bendW;
          // Player brushing through: blades lean away from the actor.
          vec2 toBlade = gInst.xz - uPlayerXZ;
          float pd2 = length( toBlade );
          float pf = ( 1.0 - smoothstep( uPlayerBendR * 0.25, uPlayerBendR, pd2 ) ) * bendW * uPlayerBendS;
          if ( pf > 0.001 ) {
            vec2 dirW = toBlade / max( pd2, 0.001 );
            transformed.x += ( dirW.x * iRight.x + dirW.y * iRight.z ) * pf;
            transformed.z += ( dirW.x * iFwd.x + dirW.y * iFwd.z ) * pf;
          }
        }`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        {
          vec4 fw4 = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            fw4 = instanceMatrix * fw4;
          #endif
          vFogWorldY = ( modelMatrix * fw4 ).y;
        }`,
      );

    shader.fragmentShader = (
      'varying float vFogWorldY;\nuniform float uFogDensityH;\nuniform float uFogHeightFalloff;\n' +
      shader.fragmentShader
    ).replace(
      '#include <fog_fragment>',
      `#ifdef USE_FOG
        float fogHgtF = exp( - max( vFogWorldY, 0.0 ) * uFogHeightFalloff );
        float fogHF = 1.0 - exp( - uFogDensityH * uFogDensityH * vFogDepth * vFogDepth * fogHgtF );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, clamp( fogHF, 0.0, 1.0 ) );
      #endif`,
    );
  };
}

type GrassShader = { uniforms?: Record<string, { value: unknown }> };

export interface GrassField {
  update(dt: number, focus: THREE.Vector3): void;
}

export function buildGrass(
  heights: Heightfield,
  obstacles: CircleObstacle[],
  scene: THREE.Scene,
): GrassField {
  const cfg = CONFIG.grass;
  const rnd = mulberry32(CONFIG.world.seed * 97 + 13);

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 1,
    metalness: 0,
  });
  patchGrassShader(mat, 1);

  const mesh = new THREE.InstancedMesh(tuftGeometry(), mat, cfg.count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  scene.add(mesh);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const col = new THREE.Color();
  const dryTint = new THREE.Color('#e6d49c'); // light multipliers: tint, don't darken
  const lushTint = new THREE.Color('#b9d29a');
  const center: { x: number; z: number } = { x: CONFIG.spawn.x, z: CONFIG.spawn.z };
  let windTime = 0;

  const blocked = (x: number, z: number) => {
    for (const o of obstacles) {
      const dx = x - o.x;
      const dz = z - o.z;
      if (dx * dx + dz * dz < (o.r + 0.7) * (o.r + 0.7)) return true;
    }
    return false;
  };

  const scatter = () => {
    for (let i = 0; i < cfg.count; i++) {
      let placed = false;
      for (let tries = 0; tries < 10 && !placed; tries++) {
        // Dense near the player, thinning 60→80, none beyond 80.
        const r = cfg.radius * Math.pow(rnd(), 1.35);
        const acceptP = r <= cfg.denseRadius ? 1 : clamp(1 - (r - cfg.denseRadius) / Math.max(1, cfg.radius - cfg.denseRadius), 0, 1);
        if (rnd() > acceptP) continue;
        const a = rnd() * Math.PI * 2;
        const x = center.x + Math.cos(a) * r;
        const z = center.z + Math.sin(a) * r;
        if (Math.abs(x) > CONFIG.world.bound || Math.abs(z) > CONFIG.world.bound) continue;
        const h = heights.heightAt(x, z);
        if (h < 1.0 || h > 58) continue; // water / scree above the meadow slopes
        if (heights.slopeAt(x, z) > 0.32) continue; // steep = bare rock
        const moist = heights.moistureAt(x, z);
        if (moist < 0.18) continue; // arid ground stays sparse
        if (distToPath(x, z) < cfg.barePathDistance) continue; // worn path is bare
        if (blocked(x, z)) continue; // huts / boulders
        const s = 0.85 + rnd() * 0.35; // keep world height inside 0.3..0.9
        e.set(0, rnd() * Math.PI * 2, 0);
        q.setFromEuler(e);
        m.compose(new THREE.Vector3(x, h - 0.03, z), q, new THREE.Vector3(s, s * (0.9 + rnd() * 0.25), s));
        mesh.setMatrixAt(i, m);
        // Dry ground → straw tint; wet ground → lush green. Both multiply the
        // baked base→tip gradient (which stays readable in all tints).
        col.copy(dryTint).lerp(lushTint, clamp((moist - 0.25) * 1.8, 0, 1));
        col.offsetHSL((rnd() - 0.5) * 0.02, 0, (rnd() - 0.5) * 0.08);
        mesh.setColorAt(i, col);
        placed = true;
      }
      if (!placed) {
        m.makeScale(0, 0, 0);
        mesh.setMatrixAt(i, m);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };

  scatter();

  return {
    update(dt: number, focus: THREE.Vector3) {
      windTime += dt * cfg.windSpeed;
      const shader = mat.userData.shader as GrassShader | undefined;
      if (shader?.uniforms) {
        (shader.uniforms.uWindTime as { value: number }).value = windTime;
        (shader.uniforms.uPlayerXZ as { value: THREE.Vector2 }).value.set(focus.x, focus.z);
      }

      const dx = focus.x - center.x;
      const dz = focus.z - center.z;
      if (dx * dx + dz * dz > cfg.resscatterDistance * cfg.resscatterDistance) {
        center.x = Math.round(focus.x / 8) * 8;
        center.z = Math.round(focus.z / 8) * 8;
        scatter();
      }
    },
  };
}

/** Small flower: short stem blades + a 5-petal head (white; instance colour tints it). */
function flowerGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  const rnd = mulberry32(777);
  const base = new THREE.Color('#4a5f30');
  const mid = new THREE.Color('#6d8a44');
  const tmp = new THREE.Color();
  // Two short leaves.
  for (const yaw of [0.4, 2.6]) {
    pushBlade(positions, colors, normals, yaw, 0.55, 0.2, 0.05, base, mid, rnd);
  }
  // Stem.
  pushBlade(positions, colors, normals, 1.4, 0.05, 0.3, 0.035, base, mid, rnd);
  // Petals: 5 small triangles fanned flat at the stem top (~0.3 high).
  const petal = new THREE.Color('#ffffff');
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const tipX = Math.cos(a) * 0.11;
    const tipZ = Math.sin(a) * 0.11;
    const lx = Math.cos(a + Math.PI / 2) * 0.045;
    const lz = Math.sin(a + Math.PI / 2) * 0.045;
    const verts: [number, number, number][] = [
      [lx, 0.3, lz],
      [-lx, 0.3, -lz],
      [tipX, 0.34, tipZ],
    ];
    for (const v of verts) {
      positions.push(v[0], v[1], v[2]);
      tmp.copy(petal);
      colors.push(tmp.r, tmp.g, tmp.b);
      normals.push(0, 1, 0);
    }
  }
  // Centre dot.
  const centre = new THREE.IcosahedronGeometry(0.035, 0).translate(0, 0.325, 0);
  const cpos = centre.attributes.position;
  const ccol = new THREE.Color('#ffdf8a');
  for (let i = 0; i < cpos.count; i++) {
    positions.push(cpos.getX(i), cpos.getY(i), cpos.getZ(i));
    colors.push(ccol.r, ccol.g, ccol.b);
    normals.push(0, 1, 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

export interface FlowerField {
  update(dt: number, focus: THREE.Vector3): void;
}

/** Static flower patches on grassland (clumped, near-path biased). */
export function buildFlowers(heights: Heightfield, scene: THREE.Scene): FlowerField {
  const rnd = mulberry32(CONFIG.world.seed * 57 + 3);
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.9,
    metalness: 0,
  });
  patchGrassShader(mat, 0.55); // gentler sway

  interface Spot { x: number; z: number; h: number; yaw: number; s: number }
  const spots: Spot[] = [];
  const palette = ['#6b9aff', '#ff9a3d', '#ffffff', '#ff5a4a', '#ff9ecf', '#ffd75e'].map((c) => new THREE.Color(c));
  const half = CONFIG.world.size / 2 - 120;

  let clumps = 0;
  let guard = 0;
  while (clumps < CONFIG.flowers.clumps && guard++ < CONFIG.flowers.clumps * 200) {
    const x = (rnd() * 2 - 1) * half;
    const z = (rnd() * 2 - 1) * half;
    const h = heights.heightAt(x, z);
    if (h < 1.2 || h > 30) continue;
    if (heights.slopeAt(x, z) > 0.3) continue;
    if (heights.moistureAt(x, z) < 0.42) continue;
    if (distToPath(x, z) < 3) continue; // not on the path
    // Clustered by the detail-noise field (patchy meadow blooms, not even spread),
    // with a preference for the stream banks.
    if (detailNoise(x, z) < 0.52 && distToStream(x, z) > 26) continue;
    clumps++;
    const n = Math.round(CONFIG.flowers.perClump * (0.6 + rnd() * 0.8));
    for (let k = 0; k < n; k++) {
      const fx = x + (rnd() - 0.5) * 2.6;
      const fz = z + (rnd() - 0.5) * 2.6;
      spots.push({ x: fx, z: fz, h: heights.heightAt(fx, fz), yaw: rnd() * Math.PI * 2, s: 0.85 + rnd() * 0.5 });
    }
  }

  const mesh = new THREE.InstancedMesh(flowerGeometry(), mat, Math.max(1, spots.length));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  spots.forEach((sp, i) => {
    e.set(0, sp.yaw, 0);
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(sp.x, sp.h - 0.02, sp.z), q, new THREE.Vector3(sp.s, sp.s, sp.s));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, palette[Math.floor(rnd() * palette.length)]);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  scene.add(mesh);

  let windTime = 0;
  return {
    update(dt: number, focus: THREE.Vector3) {
      windTime += dt * CONFIG.grass.windSpeed;
      const shader = mat.userData.shader as GrassShader | undefined;
      if (shader?.uniforms) {
        (shader.uniforms.uWindTime as { value: number }).value = windTime;
        (shader.uniforms.uPlayerXZ as { value: THREE.Vector2 }).value.set(focus.x, focus.z);
      }
    },
  };
}
