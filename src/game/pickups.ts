import * as THREE from 'three';
import { glowTexture } from './textures';

/*
 * Ground pickups dropped by bots: health vial / ammo pouch.
 * Bobbing, spinning, glowing; walk-over collection; 25 s lifetime
 * (blinks in the last 5 s). Nothing is ever wasted: a pickup collected
 * when its resource is full converts to points in Game.
 */

export type PickupKind = 'health' | 'ammo';

interface Pickup {
  kind: PickupKind;
  group: THREE.Group;
  pos: THREE.Vector3;
  t: number;
  alive: boolean;
}

export class Pickups {
  private items: Pickup[] = [];
  private glowTex: THREE.Texture | null;

  constructor(private scene: THREE.Scene) {
    this.glowTex = glowTexture();
  }

  spawn(kind: PickupKind, at: THREE.Vector3) {
    const g = new THREE.Group();
    g.position.copy(at);
    if (kind === 'health') {
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.13, 0.15, 0.3, 10),
        new THREE.MeshStandardMaterial({ color: '#e8e3d5', roughness: 0.4 }),
      );
      body.position.y = 0.32;
      g.add(body);
      const crossMat = new THREE.MeshStandardMaterial({ color: '#c62f22', roughness: 0.5, emissive: '#5a0f08' });
      const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.07, 0.02), crossMat);
      c1.position.set(0, 0.32, 0.145);
      g.add(c1);
      const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.2, 0.02), crossMat);
      c2.position.set(0, 0.32, 0.145);
      g.add(c2);
    } else {
      const pouch = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.26, 0.2),
        new THREE.MeshStandardMaterial({ color: '#6b4a2e', roughness: 0.85 }),
      );
      pouch.position.y = 0.3;
      g.add(pouch);
      const band = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.07, 0.22),
        new THREE.MeshStandardMaterial({ color: '#b08a3e', roughness: 0.4, metalness: 0.6 }),
      );
      band.position.y = 0.42;
      g.add(band);
    }
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.9, 0.9),
      new THREE.MeshBasicMaterial({
        ...(this.glowTex ? { map: this.glowTex } : {}),
        color: kind === 'health' ? '#7dff8a' : '#ffd75e',
        transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    glow.position.y = 0.32;
    g.add(glow);

    this.scene.add(g);
    this.items.push({ kind, group: g, pos: at.clone(), t: 0, alive: true });
  }

  get count() { return this.items.length; }

  clear() {
    for (const p of this.items) this.scene.remove(p.group);
    this.items = [];
  }

  update(dt: number, playerPos: THREE.Vector3, onCollect: (kind: PickupKind, at: THREE.Vector3) => void) {
    for (const p of this.items) {
      if (!p.alive) continue;
      p.t += dt;
      p.group.rotation.y += dt * 2.2;
      p.group.position.y = p.pos.y + 0.12 + Math.sin(p.t * 3) * 0.06;
      // blink when expiring
      p.group.visible = !(p.t > 20 && Math.sin(p.t * 14) > 0.2);
      if (p.t > 25) {
        p.alive = false;
        this.scene.remove(p.group);
        continue;
      }
      const dx = playerPos.x - p.pos.x;
      const dz = playerPos.z - p.pos.z;
      if (dx * dx + dz * dz < 1.15 * 1.15) {
        p.alive = false;
        this.scene.remove(p.group);
        onCollect(p.kind, p.pos.clone());
      }
    }
    this.items = this.items.filter((p) => p.alive);
  }
}
