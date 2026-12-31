import * as THREE from 'three';
import { clamp } from '../config';

/*
 * Phase 1.21 collision — capsule vs AABB/circle colliders, NO physics engine.
 *
 * Why not cannon-es: the ground here is an analytic heightfield and the
 * player controller is kinematic (velocity + heightAt snap). A rigid-body
 * engine would fight that model (heightfield collision, slope/step rules,
 * mounted-player exemptions) for zero gameplay gain, and its weight hurts
 * the low preset. The prompt allows the AABB/raycast route; the target is
 * identical behaviour: sweep-substepped moves that cannot tunnel, wall/
 * fence/tree/horse push-out, jump-over low obstacles, slope slide, and a
 * fall-through respawn. Ground height itself comes from the heightfield
 * (the "raycast down" — exact same surface the mesh renders).
 *
 * Colliders live in a 16 m spatial hash. Static world colliders (houses,
 * fences, well/shrine) register once at build; chunk trees/rocks register
 * with their chunk key and unregister on chunk dispose. The horse is a
 * single dynamic OBB refreshed per frame.
 *
 * `topY` is the world-space top of the collider: if the player's feet are
 * above topY - 0.55 the collider is skipped, so low fences/rails/logs can
 * be jumped over while walls (topY = roofline) always block.
 */

export interface CircleCol {
  kind: 'circle';
  x: number;
  z: number;
  r: number;
  topY: number;
  key: string;
}
export interface ObbCol {
  kind: 'obb';
  cx: number;
  cz: number;
  hw: number; // half extent along local X
  hd: number; // half extent along local Z
  yaw: number; // rotationY (three.js convention)
  topY: number;
  key: string;
}
export type Collider = CircleCol | ObbCol;

const CELL = 16;
const grid = new Map<string, Collider[]>();
const byKey = new Map<string, Collider[]>();

function cellKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

function insert(c: Collider, minX: number, minZ: number, maxX: number, maxZ: number) {
  const x0 = Math.floor(minX / CELL);
  const x1 = Math.floor(maxX / CELL);
  const z0 = Math.floor(minZ / CELL);
  const z1 = Math.floor(maxZ / CELL);
  for (let ix = x0; ix <= x1; ix++) {
    for (let iz = z0; iz <= z1; iz++) {
      const k = cellKey(ix, iz);
      const arr = grid.get(k) ?? [];
      arr.push(c);
      grid.set(k, arr);
    }
  }
  if (c.key) {
    const arr = byKey.get(c.key) ?? [];
    arr.push(c);
    byKey.set(c.key, arr);
  }
}

export function addCircle(x: number, z: number, r: number, topY: number, key = ''): CircleCol {
  const c: CircleCol = { kind: 'circle', x, z, r, topY, key };
  insert(c, x - r, z - r, x + r, z + r);
  return c;
}

export function addObb(
  cx: number, cz: number, hw: number, hd: number, yaw: number, topY: number, key = '',
): ObbCol {
  const c: ObbCol = { kind: 'obb', cx, cz, hw, hd, yaw, topY, key };
  const ext = Math.hypot(hw, hd);
  insert(c, cx - ext, cz - ext, cx + ext, cz + ext);
  return c;
}

/** Remove every collider registered under a key (chunk unload). */
export function removeColliders(key: string) {
  const list = byKey.get(key);
  if (!list) return;
  byKey.delete(key);
  for (const c of list) {
    const ext = c.kind === 'circle' ? c.r : Math.hypot(c.hw, c.hd);
    const cx = c.kind === 'circle' ? c.x : c.cx;
    const cz = c.kind === 'circle' ? c.z : c.cz;
    const x0 = Math.floor((cx - ext) / CELL);
    const x1 = Math.floor((cx + ext) / CELL);
    const z0 = Math.floor((cz - ext) / CELL);
    const z1 = Math.floor((cz + ext) / CELL);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const k = cellKey(ix, iz);
        const arr = grid.get(k);
        if (!arr) continue;
        const i = arr.indexOf(c);
        if (i >= 0) arr.splice(i, 1);
        if (!arr.length) grid.delete(k);
      }
    }
  }
}

export function clearColliders() {
  grid.clear();
  byKey.clear();
}

/** Dynamic horse body collider (refreshed per frame; null topY hides it). */
export const horseCol = { active: false, x: 0, z: 0, yaw: 0, topY: 0 };
export function setHorseCollider(x: number, z: number, yaw: number, topY: number) {
  horseCol.active = true;
  horseCol.x = x;
  horseCol.z = z;
  horseCol.yaw = yaw;
  horseCol.topY = topY;
}
export function hideHorseCollider() {
  horseCol.active = false;
}

/** Push a 2D circle (player capsule footprint) out of an OBB. Returns true on hit. */
function pushOutObb(pos: THREE.Vector3, radius: number, c: ObbCol): boolean {
  const cos = Math.cos(c.yaw);
  const sin = Math.sin(c.yaw);
  const dx = pos.x - c.cx;
  const dz = pos.z - c.cz;
  // three.js rotationY: world = (lx*cos + lz*sin, -lx*sin + lz*cos). Invert:
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  const qx = clamp(lx, -c.hw, c.hw);
  const qz = clamp(lz, -c.hd, c.hd);
  let nlx: number;
  let nlz: number;
  if (qx === lx && qz === lz) {
    // Centre inside the box: exit along the shallowest face (+radius).
    const penX = c.hw - Math.abs(lx);
    const penZ = c.hd - Math.abs(lz);
    if (penX < penZ) {
      nlx = Math.sign(lx || 1) * (c.hw + radius);
      nlz = lz;
    } else {
      nlx = lx;
      nlz = Math.sign(lz || 1) * (c.hd + radius);
    }
  } else {
    const ddx = lx - qx;
    const ddz = lz - qz;
    const d2 = ddx * ddx + ddz * ddz;
    if (d2 >= radius * radius) return false;
    const d = Math.sqrt(d2) || 1e-4;
    nlx = qx + (ddx / d) * radius;
    nlz = qz + (ddz / d) * radius;
  }
  pos.x = c.cx + nlx * cos + nlz * sin;
  pos.z = c.cz - nlx * sin + nlz * cos;
  return true;
}

/**
 * Resolve the player capsule (XZ circle at pos, feet at feetY) against all
 * nearby colliders. Returns the number of pushes applied this call.
 */
export function resolveColliders(pos: THREE.Vector3, radius: number, feetY: number): number {
  let hits = 0;
  const cx0 = Math.floor(pos.x / CELL);
  const cz0 = Math.floor(pos.z / CELL);
  for (let ix = cx0 - 1; ix <= cx0 + 1; ix++) {
    for (let iz = cz0 - 1; iz <= cz0 + 1; iz++) {
      const arr = grid.get(cellKey(ix, iz));
      if (!arr) continue;
      for (const c of arr) {
        if (feetY > c.topY - 0.55) continue; // jumped/stepped over it
        if (c.kind === 'circle') {
          const dx = pos.x - c.x;
          const dz = pos.z - c.z;
          const min = radius + c.r;
          const d2 = dx * dx + dz * dz;
          if (d2 < min * min) {
            const d = Math.sqrt(d2) || 1e-4;
            if (d2 > 1e-8) {
              pos.x = c.x + (dx / d) * min;
              pos.z = c.z + (dz / d) * min;
            } else {
              pos.x = c.x + min;
            }
            hits++;
          }
        } else if (pushOutObb(pos, radius, c)) {
          hits++;
        }
      }
    }
  }
  // Horse body (dynamic OBB, ~2.6 x 1.1 m).
  if (horseCol.active && feetY <= horseCol.topY - 0.55) {
    const tmp: ObbCol = {
      kind: 'obb', cx: horseCol.x, cz: horseCol.z, hw: 1.3, hd: 0.55,
      yaw: horseCol.yaw, topY: horseCol.topY, key: '',
    };
    if (pushOutObb(pos, radius, tmp)) hits++;
  }
  return hits;
}

/** Registered collider count (debug/tests). */
export function colliderCount(): number {
  let n = 0;
  for (const arr of grid.values()) n += arr.length;
  return n;
}
