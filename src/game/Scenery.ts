import * as BABYLON from '@babylonjs/core';

/*
 * Environmental detail layer.
 *
 * Adds the things that make a circuit feel lived-in without adding draw calls:
 *   - wind: every tree instance sways on a shared sine field (cheap, animated
 *     by writing instance rotation, no vertex shader)
 *   - clouds: soft billboard sprites drifting across the sky
 *   - streetlights: poles + lamp heads along the straight; they light up as
 *     the weather preset gets darker
 *   - distant skyline: a low-poly city silhouette ring beyond the mountains
 *   - dust: a few dust motes drifting near the surface at speed
 */

export interface SceneryRefs {
  scene: BABYLON.Scene;
  track: { samples: { x: number; z: number; nx: number; nz: number; tx: number; tz: number }[]; length: number };
  wallOffset: number;
}

export class Scenery {
  private scene: BABYLON.Scene;
  private sway: { node: BABYLON.InstancedMesh; base: number; phase: number; amp: number }[] = [];
  private clouds: BABYLON.Mesh[] = [];
  private lampMats: BABYLON.PBRMaterial[] = [];
  private lamps: BABYLON.Mesh[] = [];
  private dust: BABYLON.ParticleSystem;
  private t = 0;
  private wind = 0.55;
  private lampOn = 0;

  constructor(refs: SceneryRefs, existingTrees: BABYLON.InstancedMesh[]) {
    this.scene = refs.scene;

    // ---- wind sway on the tree instances -------------------------------
    for (let i = 0; i < existingTrees.length; i++) {
      const n = existingTrees[i];
      if (!n || !n.name.startsWith('treeLeaf')) continue;
      this.sway.push({
        node: n,
        base: n.rotation.z,
        phase: (i * 1.37) % 6.283,
        amp: 0.03 + (i % 5) * 0.006,
      });
    }

    // ---- clouds: soft sprites high above the circuit -------------------
    const cloudTex = this.cloudTexture();
    for (let i = 0; i < 22; i++) {
      const m = BABYLON.MeshBuilder.CreatePlane(`cloudPlane${i}`, { width: 1, height: 1 }, refs.scene);
      const mat = new BABYLON.StandardMaterial(`cloudMat${i}`, refs.scene);
      mat.disableLighting = true;
      mat.emissiveTexture = cloudTex;
      mat.opacityTexture = cloudTex;
      mat.emissiveColor = new BABYLON.Color3(1, 0.98, 0.95);
      mat.alpha = 0.55;
      mat.backFaceCulling = false;
      mat.disableDepthWrite = true;
      mat.fogEnabled = false;
      m.material = mat;
      const size = 700 + Math.random() * 900;
      m.scaling.set(size, size * 0.42, 1);
      m.position.set((Math.random() * 2 - 1) * 2400, 560 + Math.random() * 520, (Math.random() * 2 - 1) * 2400);
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = Math.random() * Math.PI;
      m.isPickable = false;
      m.receiveShadows = false;
      m.renderingGroupId = 0;
      this.clouds.push(m);
    }

    // ---- streetlights along the circuit --------------------------------
    const poleMat = new BABYLON.PBRMaterial('lampPole', refs.scene);
    poleMat.albedoColor = new BABYLON.Color3(0.09, 0.09, 0.1);
    poleMat.metallic = 0.6;
    poleMat.roughness = 0.45;
    const pole = BABYLON.MeshBuilder.CreateCylinder('lampPoleMesh', { diameter: 0.16, height: 9, tessellation: 8 }, refs.scene);
    pole.material = poleMat;
    pole.isPickable = false;
    const arm = BABYLON.MeshBuilder.CreateBox('lampArmMesh', { width: 1.4, height: 0.1, depth: 0.12 }, refs.scene);
    arm.material = poleMat;
    arm.isPickable = false;

    const samples = refs.track.samples;
    const step = Math.max(1, Math.round(samples.length / 44));
    for (let i = 0; i < samples.length; i += step) {
      const s = samples[i];
      const side = (i / step) % 2 === 0 ? 1 : -1;
      const off = refs.wallOffset + 5.5;
      const px = s.x + s.nx * off * side;
      const pz = s.z + s.nz * off * side;
      const p = pole.createInstance(`lampPole_${i}`);
      p.position.set(px, 4.5, pz);
      p.isPickable = false;
      const a = arm.createInstance(`lampArm_${i}`);
      a.position.set(px - s.nx * side * 0.7, 8.9, pz - s.nz * side * 0.7);
      a.rotation.y = Math.atan2(s.nx, s.nz) + Math.PI / 2;
      a.isPickable = false;
      // lamp head: emissive, driven by weather darkness
      const head = BABYLON.MeshBuilder.CreateSphere(`lampHead_${i}`, { diameter: 0.44, segments: 6 }, refs.scene);
      const hm = new BABYLON.PBRMaterial(`lampHeadMat_${i}`, refs.scene);
      hm.albedoColor = new BABYLON.Color3(0.22, 0.21, 0.19);
      hm.metallic = 0;
      hm.roughness = 0.5;
      hm.emissiveColor = new BABYLON.Color3(0, 0, 0);
      head.material = hm;
      head.position.set(px - s.nx * side * 1.35, 8.78, pz - s.nz * side * 1.35);
      head.isPickable = false;
      this.lampMats.push(hm);
      this.lamps.push(head);
    }
    pole.setEnabled(false);
    arm.setEnabled(false);

    // ---- distant city skyline -----------------------------------------
    const skyMat = new BABYLON.StandardMaterial('skylineMat', refs.scene);
    skyMat.diffuseColor = new BABYLON.Color3(0.16, 0.18, 0.22);
    skyMat.emissiveColor = new BABYLON.Color3(0.02, 0.025, 0.03);
    skyMat.fogEnabled = true;
    skyMat.backFaceCulling = false;
    const box = BABYLON.MeshBuilder.CreateBox('skylineBlock', { width: 1, height: 1, depth: 1 }, refs.scene);
    box.material = skyMat;
    box.isPickable = false;
    let seed = 9917;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < 190; i++) {
      const a = (i / 190) * Math.PI * 2 + rnd() * 0.05;
      const r = 1900 + rnd() * 420;
      const h = 60 + rnd() * 260;
      const w = 40 + rnd() * 90;
      const b = box.createInstance(`skyline_${i}`);
      b.position.set(Math.cos(a) * r, h / 2, Math.sin(a) * r);
      b.scaling.set(w, h, w * (0.6 + rnd() * 0.8));
      b.rotation.y = rnd() * Math.PI;
      b.isPickable = false;
    }
    box.setEnabled(false);

    // ---- dust motes kicked up at speed ---------------------------------
    const dustTex = this.dotTexture();
    this.dust = new BABYLON.ParticleSystem('sceneryDust', 220, refs.scene);
    this.dust.particleTexture = dustTex;
    this.dust.blendMode = BABYLON.ParticleSystem.BLENDMODE_STANDARD;
    this.dust.emitter = new BABYLON.Vector3(0, 0.4, 0);
    this.dust.minEmitBox = new BABYLON.Vector3(-14, 0, -14);
    this.dust.maxEmitBox = new BABYLON.Vector3(14, 0.6, 14);
    this.dust.minLifeTime = 0.6;
    this.dust.maxLifeTime = 1.6;
    this.dust.minSize = 0.12;
    this.dust.maxSize = 0.55;
    this.dust.emitRate = 0;
    this.dust.direction1 = new BABYLON.Vector3(-1.6, 0.2, -1.6);
    this.dust.direction2 = new BABYLON.Vector3(1.6, 1.2, 1.6);
    this.dust.minEmitPower = 0.5;
    this.dust.maxEmitPower = 2.4;
    this.dust.gravity = new BABYLON.Vector3(0, -0.6, 0);
    this.dust.color1 = new BABYLON.Color4(0.72, 0.68, 0.58, 0.22);
    this.dust.color2 = new BABYLON.Color4(0.62, 0.58, 0.5, 0.16);
    this.dust.colorDead = new BABYLON.Color4(0.55, 0.52, 0.46, 0);
    this.dust.start();
  }

  private dotTexture(): BABYLON.DynamicTexture {
    const tex = new BABYLON.DynamicTexture('dustDot', { width: 64, height: 64 }, this.scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    tex.update();
    tex.hasAlpha = true;
    return tex;
  }

  private cloudTexture(): BABYLON.DynamicTexture {
    const tex = new BABYLON.DynamicTexture('cloudSprite', { width: 256, height: 128 }, this.scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, 256, 128);
    for (let i = 0; i < 26; i++) {
      const x = 30 + Math.random() * 196;
      const y = 40 + Math.random() * 52;
      const r = 22 + Math.random() * 40;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.36)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.16)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    tex.update();
    tex.hasAlpha = true;
    return tex;
  }

  /** darkness 0..1 from the weather preset: lamps fade in as it gets dark */
  setDarkness(d: number) {
    this.lampOn = Math.max(0, Math.min(1, d));
    const c = 0.25 + this.lampOn * 2.4;
    for (const m of this.lampMats) {
      m.emissiveColor.set(1.0 * c, 0.86 * c, 0.60 * c);
      m.emissiveIntensity = 1;
    }
  }

  setWind(w: number) { this.wind = w; }

  update(dt: number, carPos: BABYLON.Vector3, carSpeed: number) {
    this.t += dt;
    // trees: every instance leans on the same wind field, with a per-tree phase
    for (const s of this.sway) {
      const gust = 0.5 + 0.5 * Math.sin(this.t * 0.7 + s.phase * 0.4);
      const sway = Math.sin(this.t * 1.9 + s.phase) * s.amp * this.wind * (0.5 + gust);
      s.node.rotation.z = s.base + sway;
    }
    // clouds drift and slowly breathe
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.position.x += dt * (4.2 + (i % 5) * 1.6);
      if (c.position.x > 2600) c.position.x = -2600;
      c.rotation.z += dt * 0.004 * (i % 2 ? 1 : -1);
    }
    // dust only when the car is really moving
    const speed01 = Math.min(1, Math.abs(carSpeed) / 60);
    this.dust.emitRate = Math.max(0, speed01 - 0.35) * 90;
    (this.dust.emitter as BABYLON.Vector3).set(carPos.x, 0.35, carPos.z);
  }

  dispose() {
    this.dust.dispose();
    for (const c of this.clouds) c.dispose();
    for (const l of this.lamps) l.dispose();
  }
}
