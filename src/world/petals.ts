import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Heightfield } from './heightfield';
import { mulberry32 } from './props';

/*
 * Drifting blossom petals (ambient life, GoT-style): a few hundred tiny
 * folded petal quads tumbling down around the player, respawning near the
 * camera so the air always carries a light fall. One InstancedMesh, one
 * draw call; matrices update per frame only while enabled.
 * Quality presets gate it: off on low, on (subtle) on medium/high.
 */

const COUNT = 260;
const RADIUS = 26;

export interface PetalField {
  update(dt: number, focus: THREE.Vector3, heights: Heightfield): void;
  mesh: THREE.InstancedMesh;
  setEnabled(on: boolean): void;
  enabled: boolean;
}

function petalGeometry(): THREE.BufferGeometry {
  // Small folded diamond petal (~9 cm long), ridge toward the viewer.
  const top = new THREE.Vector3(0, 0.048, 0);
  const left = new THREE.Vector3(-0.03, 0.002, 0.004);
  const mid = new THREE.Vector3(0, -0.004, 0.016);
  const right = new THREE.Vector3(0.03, 0.002, 0.004);
  const bot = new THREE.Vector3(0, -0.048, 0);
  const positions: number[] = [];
  const push = (p: THREE.Vector3) => positions.push(p.x, p.y, p.z);
  const tris: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [
    [top, left, mid],
    [top, mid, right],
    [left, bot, mid],
    [mid, bot, right],
  ];
  for (const [a, b, c] of tris) {
    push(a);
    push(b);
    push(c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

export function buildPetals(scene: THREE.Scene | null, heights: Heightfield): PetalField {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: false,
    side: THREE.DoubleSide,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.35,
  });
  const mesh = new THREE.InstancedMesh(petalGeometry(), mat, COUNT);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  const rnd = mulberry32(60606);
  const px = new Float32Array(COUNT);
  const py = new Float32Array(COUNT);
  const pz = new Float32Array(COUNT);
  const phase = new Float32Array(COUNT);
  const fall = new Float32Array(COUNT);
  const spinX = new Float32Array(COUNT);
  const spinZ = new Float32Array(COUNT);
  const sizeS = new Float32Array(COUNT);
  const col = new THREE.Color();
  const pinkA = new THREE.Color('#ffffff');
  const pinkB = new THREE.Color('#f6e3ea');
  const pinkC = new THREE.Color('#f2c6d6');

  const respawn = (i: number, fx: number, fz: number, top: boolean) => {
    const a = rnd() * Math.PI * 2;
    const r = (top ? 2 : 5) + rnd() * (RADIUS - 5);
    px[i] = fx + Math.cos(a) * r;
    pz[i] = fz + Math.sin(a) * r;
    const gy = heights.heightAt(px[i], pz[i]);
    py[i] = gy + 0.4 + rnd() * (top ? 6.5 : 4.5);
  };

  for (let i = 0; i < COUNT; i++) {
    respawn(i, CONFIG.spawn.x, CONFIG.spawn.z, false);
    phase[i] = rnd() * Math.PI * 2;
    fall[i] = 0.45 + rnd() * 0.5;
    spinX[i] = 0.6 + rnd() * 1.6;
    spinZ[i] = 0.5 + rnd() * 1.4;
    sizeS[i] = 0.8 + rnd() * 0.7;
    col.copy(pinkA).lerp(rnd() < 0.5 ? pinkB : pinkC, rnd() * 0.85).multiplyScalar(0.9 + rnd() * 0.18);
    mesh.setColorAt(i, col);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  if (scene) scene.add(mesh);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  let time = 0;
  let enabled = true;

  const field: PetalField = {
    mesh,
    get enabled() {
      return enabled;
    },
    setEnabled(on: boolean) {
      enabled = on;
      mesh.visible = on;
    },
    update(dt: number, focus: THREE.Vector3, heights: Heightfield) {
      if (!enabled) return;
      time += dt;
      for (let i = 0; i < COUNT; i++) {
        py[i] -= fall[i] * dt;
        px[i] += (Math.sin(time * 0.9 + phase[i]) * 0.45 + 0.3) * dt;
        pz[i] += Math.cos(time * 0.7 + phase[i]) * 0.4 * dt;
        const dx = px[i] - focus.x;
        const dz = pz[i] - focus.z;
        const gy = heights.heightAt(px[i], pz[i]) + 0.12;
        if (py[i] < gy || dx * dx + dz * dz > RADIUS * RADIUS) {
          respawn(i, focus.x, focus.z, true);
        }
        e.set(time * spinX[i] + phase[i], phase[i] * 2.1, time * spinZ[i]);
        q.setFromEuler(e);
        v.set(px[i], py[i], pz[i]);
        sc.setScalar(sizeS[i]);
        m.compose(v, q, sc);
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
  return field;
}
