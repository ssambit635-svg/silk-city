import * as THREE from 'three';

/*
 * Pooled particles + bullet tracers. Fixed buffers, zero allocation in the
 * hot loop. Points material with vertex colours; dead particles park at
 * y=-999.
 */

const MAX = 700;

export class Particles {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private grav: Float32Array;
  private cursor = 0;
  private geo: THREE.BufferGeometry;

  constructor(scene: THREE.Scene) {
    this.pos = new Float32Array(MAX * 3);
    this.col = new Float32Array(MAX * 3);
    this.vel = new Float32Array(MAX * 3);
    this.life = new Float32Array(MAX);
    this.maxLife = new Float32Array(MAX).fill(1);
    this.grav = new Float32Array(MAX);
    for (let i = 0; i < MAX; i++) this.pos[i * 3 + 1] = -999;

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.PointsMaterial({
      size: 0.09,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
  }

  burst(p: THREE.Vector3, color: THREE.ColorRepresentation, count: number, speed: number, life: number, gravity = 6) {
    const c = new THREE.Color(color);
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % MAX;
      const i3 = i * 3;
      this.pos[i3] = p.x; this.pos[i3 + 1] = p.y; this.pos[i3 + 2] = p.z;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      const sp = speed * (0.35 + Math.random() * 0.85);
      this.vel[i3] = Math.sin(ph) * Math.cos(th) * sp;
      this.vel[i3 + 1] = Math.abs(Math.cos(ph)) * sp * 0.9 + speed * 0.25;
      this.vel[i3 + 2] = Math.sin(ph) * Math.sin(th) * sp;
      const jitter = 0.75 + Math.random() * 0.45;
      this.col[i3] = c.r * jitter; this.col[i3 + 1] = c.g * jitter; this.col[i3 + 2] = c.b * jitter;
      this.life[i] = this.maxLife[i] = life * (0.5 + Math.random() * 0.8);
      this.grav[i] = gravity;
    }
  }

  update(dt: number) {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const i3 = i * 3;
      if (this.life[i] <= 0) {
        this.pos[i3 + 1] = -999;
        continue;
      }
      this.vel[i3 + 1] -= this.grav[i] * dt;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      if (this.pos[i3 + 1] < 0.03) {
        this.pos[i3 + 1] = 0.03;
        this.vel[i3 + 1] *= -0.35;
        this.vel[i3] *= 0.8;
        this.vel[i3 + 2] *= 0.8;
      }
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }
}

/* ---- ambient drifting motes (embers over the courtyard) ---- */

export class Motes {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private geo: THREE.BufferGeometry;
  private count: number;

  constructor(scene: THREE.Scene, count = 130) {
    this.count = count;
    this.pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      this.pos[i * 3] = (Math.random() - 0.5) * 56;
      this.pos[i * 3 + 1] = Math.random() * 5;
      this.pos[i * 3 + 2] = (Math.random() - 0.5) * 56;
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.PointsMaterial({
      color: '#ffb85e', size: 0.055, transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    scene.add(this.points);
  }

  update(dt: number, t: number) {
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      this.pos[i3 + 1] += dt * 0.12;
      this.pos[i3] += Math.sin(t * 0.7 + i * 1.7) * dt * 0.25;
      this.pos[i3 + 2] += Math.cos(t * 0.55 + i * 2.3) * dt * 0.25;
      if (this.pos[i3 + 1] > 5.5) this.pos[i3 + 1] = 0.1;
      if (this.pos[i3] > 28) this.pos[i3] = -28; else if (this.pos[i3] < -28) this.pos[i3] = 28;
      if (this.pos[i3 + 2] > 28) this.pos[i3 + 2] = -28; else if (this.pos[i3 + 2] < -28) this.pos[i3 + 2] = 28;
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
}

/* ---- pooled tracers (stretched thin boxes) ---- */

interface Tracer {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

export class Tracers {
  private pool: Tracer[] = [];
  private cursor = 0;

  constructor(scene: THREE.Scene) {
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#ffd75e', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 1), mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      scene.add(mesh);
      this.pool.push({ mesh, mat, life: 0, maxLife: 0.07 });
    }
  }

  fire(from: THREE.Vector3, to: THREE.Vector3, color: THREE.ColorRepresentation) {
    const t = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.pool.length;
    const len = from.distanceTo(to);
    if (len < 0.2) return;
    t.mesh.position.copy(from).add(to).multiplyScalar(0.5);
    t.mesh.lookAt(to);
    t.mesh.scale.set(1, 1, len);
    t.mat.color.set(color);
    t.mat.opacity = 0.85;
    t.mesh.visible = true;
    t.life = t.maxLife;
  }

  update(dt: number) {
    for (const t of this.pool) {
      if (t.life <= 0) continue;
      t.life -= dt;
      t.mat.opacity = Math.max(0, (t.life / t.maxLife) * 0.85);
      if (t.life <= 0) t.mesh.visible = false;
    }
  }
}
