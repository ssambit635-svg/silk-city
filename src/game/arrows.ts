import * as THREE from 'three';
import type { Box } from './map';
import { rayBox, type ShotTarget } from './weapons';

/*
 * Physical arrows (Phase 3): gravity arc, substepped collision against bot
 * hit-spheres, walls (ray-AABB) and ground (arrows stick where they land).
 * The stepping core is pure (operates on plain state) so it is unit-tested
 * headless; ArrowManager wraps it with pooled meshes.
 */

export interface ArrowState {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  alive: boolean; // flying (stuck arrows: alive=false, stuckT counts down)
  stuckT: number; // >0 while stuck in a surface before fading out
  friendly: boolean; // player-fired arrows hit bots; enemy arrows hit the player
  dmgMul: number; // player arrows: bow draw multiplier
  damageAmt: number; // enemy arrows: flat damage
  fromPos: THREE.Vector3; // shooter origin (for damage-direction indicator)
}

export interface PlayerCapsule {
  x: number;
  z: number;
  y0: number; // feet+0.25
  y1: number; // feet+1.65
  r: number;
}

export interface ArrowEvents {
  onBotHit(arrow: ArrowState, targetId: number, headshot: boolean, point: THREE.Vector3): void;
  onWallHit(arrow: ArrowState, point: THREE.Vector3): void;
  onPlayerHit(arrow: ArrowState, point: THREE.Vector3): void;
}

const GRAV = 9.2;

function pointSphereDist2(p: THREE.Vector3, c: THREE.Vector3): number {
  const dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z;
  return dx * dx + dy * dy + dz * dz;
}

/** Advance all arrows one frame. Pure logic over ArrowState[]. */
export function stepArrows(
  arrows: ArrowState[],
  dt: number,
  targets: ShotTarget[],
  walls: Box[],
  player: PlayerCapsule | null,
  events: ArrowEvents,
) {
  for (const a of arrows) {
    if (a.stuckT > 0) {
      a.stuckT -= dt;
      continue;
    }
    if (!a.alive) continue;

    const stepLen = a.vel.length() * dt;
    const subs = Math.max(1, Math.ceil(stepLen / 0.35));
    const sdt = dt / subs;
    let consumed = false;

    for (let s = 0; s < subs && !consumed; s++) {
      const prev = a.pos.clone();
      a.vel.y -= GRAV * sdt;
      a.pos.addScaledVector(a.vel, sdt);

      // ground stick
      if (a.pos.y <= 0.02) {
        a.pos.y = 0.02;
        a.alive = false;
        a.stuckT = 4;
        events.onWallHit(a, a.pos.clone());
        consumed = true;
        break;
      }

      // walls: segment vs AABB
      const segDir = a.pos.clone().sub(prev);
      const segLen = segDir.length();
      if (segLen > 1e-6) {
        segDir.multiplyScalar(1 / segLen);
        for (const w of walls) {
          const t = rayBox(prev, segDir, w);
          if (t >= 0 && t <= segLen) {
            a.pos.copy(prev).addScaledVector(segDir, t);
            a.alive = false;
            a.stuckT = 4;
            events.onWallHit(a, a.pos.clone());
            consumed = true;
            break;
          }
        }
        if (consumed) break;
      }

      if (a.friendly) {
        // bots: head first, then body
        for (const tg of targets) {
          if (!tg.alive) continue;
          const hr = (tg.headR ?? 0.27) + 0.05;
          if (pointSphereDist2(a.pos, tg.head) < hr * hr) {
            events.onBotHit(a, tg.id, true, a.pos.clone());
            consumed = true;
            break;
          }
          const br = (tg.bodyR ?? 0.46) + 0.05;
          if (pointSphereDist2(a.pos, tg.body) < br * br) {
            events.onBotHit(a, tg.id, false, a.pos.clone());
            consumed = true;
            break;
          }
        }
      } else if (player) {
        // enemy arrow vs player capsule
        const cy = Math.max(player.y0, Math.min(player.y1, a.pos.y));
        const dx = a.pos.x - player.x, dz = a.pos.z - player.z, dy = a.pos.y - cy;
        if (dx * dx + dz * dz + dy * dy < player.r * player.r) {
          events.onPlayerHit(a, a.pos.clone());
          consumed = true;
        }
      }
    }
    if (consumed) {
      a.alive = false;
      if (a.stuckT <= 0) a.stuckT = 0.0001; // consumed by a hit: remove next frame
    }
  }
}

/* ---------------- pooled meshes ---------------- */

interface PooledArrow {
  state: ArrowState;
  mesh: THREE.Group;
}

export class ArrowManager {
  private pool: PooledArrow[] = [];
  private cursor = 0;

  constructor(private scene: THREE.Scene) {
    for (let i = 0; i < 28; i++) {
      const g = new THREE.Group();
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.011, 0.011, 0.8, 6),
        new THREE.MeshStandardMaterial({ color: '#b59a6a', roughness: 0.7 }),
      );
      shaft.rotation.x = Math.PI / 2; // along +Z after group lookAt (+Z forward)
      g.add(shaft);
      const head = new THREE.Mesh(
        new THREE.ConeGeometry(0.022, 0.1, 6),
        new THREE.MeshStandardMaterial({ color: '#9aa2ab', roughness: 0.3, metalness: 0.85 }),
      );
      head.rotation.x = Math.PI / 2;
      head.position.z = 0.44;
      g.add(head);
      const fletchMat = new THREE.MeshStandardMaterial({ color: '#c62f22', roughness: 0.8 });
      for (const rz of [0, Math.PI / 2]) {
        const f = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.003, 0.16), fletchMat);
        f.position.z = -0.34;
        f.rotation.z = rz;
        g.add(f);
      }
      g.visible = false;
      g.frustumCulled = false;
      this.scene.add(g);
      this.pool.push({
        mesh: g,
        state: {
          pos: new THREE.Vector3(0, -100, 0),
          vel: new THREE.Vector3(),
          alive: false,
          stuckT: 0,
          friendly: true,
          dmgMul: 1,
          damageAmt: 10,
          fromPos: new THREE.Vector3(),
        },
      });
    }
  }

  private take(): PooledArrow {
    // prefer a free slot, else round-robin reuse
    for (const p of this.pool) {
      if (!p.state.alive && p.state.stuckT <= 0) return p;
    }
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.pool.length;
    return p;
  }

  firePlayer(from: THREE.Vector3, dir: THREE.Vector3, speed: number, dmgMul: number) {
    const p = this.take();
    p.state.pos.copy(from);
    p.state.vel.copy(dir).multiplyScalar(speed);
    p.state.alive = true;
    p.state.stuckT = 0;
    p.state.friendly = true;
    p.state.dmgMul = dmgMul;
    p.state.fromPos.copy(from);
    p.mesh.visible = true;
    this.syncMesh(p);
  }

  fireEnemy(from: THREE.Vector3, dir: THREE.Vector3, speed: number, damageAmt: number) {
    const p = this.take();
    p.state.pos.copy(from);
    p.state.vel.copy(dir).multiplyScalar(speed);
    p.state.alive = true;
    p.state.stuckT = 0;
    p.state.friendly = false;
    p.state.damageAmt = damageAmt;
    p.state.fromPos.copy(from);
    p.mesh.visible = true;
    this.syncMesh(p);
  }

  private syncMesh(p: PooledArrow) {
    p.mesh.position.copy(p.state.pos);
    if (p.state.vel.lengthSq() > 0.01) {
      const look = p.state.pos.clone().add(p.state.vel);
      p.mesh.lookAt(look);
    }
  }

  update(
    dt: number,
    targets: ShotTarget[],
    walls: Box[],
    player: PlayerCapsule | null,
    events: ArrowEvents,
  ) {
    const states = this.pool.map((p) => p.state);
    stepArrows(states, dt, targets, walls, player, events);
    for (const p of this.pool) {
      const st = p.state;
      if (st.alive) {
        this.syncMesh(p);
        p.mesh.visible = true;
      } else if (st.stuckT > 0) {
        p.mesh.visible = true;
        // sinking fade in the last second
        if (st.stuckT < 1) {
          p.mesh.position.y = Math.max(-0.3, p.mesh.position.y - dt * 0.25);
        }
      } else {
        p.mesh.visible = false;
      }
    }
  }

  clear() {
    for (const p of this.pool) {
      p.state.alive = false;
      p.state.stuckT = 0;
      p.mesh.visible = false;
    }
  }
}
