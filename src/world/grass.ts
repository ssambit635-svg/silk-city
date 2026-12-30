import * as THREE from 'three';
import { CONFIG, clamp } from '../config';
import type { Heightfield } from './heightfield';
import { mulberry32, type CircleObstacle } from './props';

/*
 * Instanced grass tufts (ONE draw call for ~9k tufts).
 *
 * A fixed pool of instances is scattered in a disc around the player with
 * density thinning toward the rim (sample radius biased to the centre +
 * acceptance probability falling with distance). When the player walks
 * beyond CONFIG.grass.resscatterDistance the pool re-scatters around them —
 * the horizon never runs out of grass and the far field stays cheap.
 *
 * Sway: wind is injected into the vertex shader (onBeforeCompile). Each
 * blade bends by sin(time + instanceWorldXZ phase) weighted by height, so
 * gusts ripple across the field rather than moving in lockstep.
 * Wind strength/speed are CONFIG.grass values (uniforms below).
 */

const BLADE_H = 0.58;

function tuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  const base = new THREE.Color('#42562c');
  const tip = new THREE.Color('#93a856');
  const c = new THREE.Color();

  // Three crossed blades per tuft, each a single tapered triangle with
  // ground-like up normals (blades lit as if they were the ground — no
  // black backfaces when the sun is behind them).
  for (const rot of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);
    const v = (x: number, y: number, z: number) => [x * cs - z * sn, y, x * sn + z * cs];
    const bl = v(-0.11, 0, 0);
    const br = v(0.11, 0, 0);
    const tp = v(0.03, BLADE_H, 0.05);
    positions.push(...bl, ...br, ...tp);
    c.copy(base);
    colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
    c.copy(tip);
    colors.push(c.r, c.g, c.b);
    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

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

  // Wind sway + height fog in one shader patch.
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = { value: 0 };
    shader.uniforms.uWindStrength = { value: cfg.windStrength };
    shader.uniforms.uFogDensityH = { value: CONFIG.atmosphere.fogDensity };
    shader.uniforms.uFogHeightFalloff = { value: CONFIG.atmosphere.fogHeightFalloff };
    mat.userData.shader = shader;

    shader.vertexShader = (
      'uniform float uWindTime;\nuniform float uWindStrength;\nvarying float vFogWorldY;\n' +
      shader.vertexShader
    )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec4 gInst = vec4( 0.0 );
          #ifdef USE_INSTANCING
            gInst = instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
          #endif
          float bendW = pow( clamp( position.y / ${BLADE_H.toFixed(2)}, 0.0, 1.0 ), 2.0 );
          float ph = uWindTime + gInst.x * 0.32 + gInst.z * 0.21;
          float gust = sin( ph ) * 0.65 + sin( ph * 2.3 + 1.7 ) * 0.35;
          transformed.x += gust * uWindStrength * bendW;
          transformed.z += cos( ph * 0.83 ) * uWindStrength * 0.55 * bendW;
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

  const mesh = new THREE.InstancedMesh(tuftGeometry(), mat, cfg.count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.frustumCulled = false; // instances move; the whole pool is effectively near the player
  scene.add(mesh);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const col = new THREE.Color();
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
    const R = cfg.radius;
    for (let i = 0; i < cfg.count; i++) {
      let placed = false;
      for (let tries = 0; tries < 8 && !placed; tries++) {
        // Radius biased to the centre → dense near the player, thin at the rim.
        const r = R * Math.pow(rnd(), 1.5);
        const a = rnd() * Math.PI * 2;
        const x = center.x + Math.cos(a) * r;
        const z = center.z + Math.sin(a) * r;
        if (Math.abs(x) > CONFIG.world.bound || Math.abs(z) > CONFIG.world.bound) continue;
        const h = heights.heightAt(x, z);
        if (h < 1.0 || h > 34) continue; // not in water, not on the high scree
        if (heights.slopeAt(x, z) > 0.32) continue; // grassland only
        if (heights.moistureAt(x, z) < 0.2) continue; // sparse on arid ground
        if (blocked(x, z)) continue;
        const s = 0.75 + rnd() * 0.75;
        e.set(0, rnd() * Math.PI * 2, 0);
        q.setFromEuler(e);
        m.compose(new THREE.Vector3(x, h - 0.03, z), q, new THREE.Vector3(s, s * (0.85 + rnd() * 0.4), s));
        mesh.setMatrixAt(i, m);
        col.setHSL(0.22 + (rnd() - 0.5) * 0.06, 0.25 + rnd() * 0.2, 0.5 + (rnd() - 0.5) * 0.16);
        col.lerp(new THREE.Color('#ffffff'), 0.5);
        mesh.setColorAt(i, col);
        placed = true;
      }
      if (!placed) {
        // Hide failed samples well underground instead of leaving stale matrices.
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
      const shader = mat.userData.shader as { uniforms?: Record<string, { value: number }> } | undefined;
      if (shader?.uniforms?.uWindTime) shader.uniforms.uWindTime.value = windTime;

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
