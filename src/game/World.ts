import * as BABYLON from '@babylonjs/core';
import { TRACK, WORLD, CAMERA } from './config';
import { Track } from './Track';
import { asphaltSet, flatPbr, grassSet, pbr } from './Materials';

/*
 * Horizon X circuit world.
 *
 * Everything sits on a perfectly flat plane (y = 0) — there is no procedural
 * hill height at all any more, so nothing can float, sink or launch the car.
 * A closed F1-style spline defines the asphalt ribbon, kerbs, run-off,
 * barriers, scenery and the analytic collision walls.
 */

export interface CrashHit {
  hit: boolean;
  nx: number;
  nz: number;
  severity: number;
  kind: string;
  /** true when the car is off the asphalt (grass/gravel drag applies) */
  offTrack: boolean;
}

export class World {
  readonly track: Track;
  scene: BABYLON.Scene;
  sunDir = new BABYLON.Vector3(-0.62, 0.30, -0.55).normalize();
  /** lateral limit where the barriers sit (from the centre line) */
  readonly wallOffset: number;
  private shadowGen: BABYLON.ShadowGenerator | null = null;
  /** PBR materials the weather system tweaks (wet asphalt, snow dusting) */
  roadMat: BABYLON.PBRMaterial | null = null;
  groundMat: BABYLON.PBRMaterial | null = null;
  private grassAlbedoBase: BABYLON.Color3 = new BABYLON.Color3(0.42, 0.62, 0.32);
  private clouds: BABYLON.Mesh[] = [];
  private sunLight: BABYLON.DirectionalLight;

  constructor(scene: BABYLON.Scene) {
    this.scene = scene;
    this.track = new Track();
    // rain system reads the centre-line for puddle placement
    (globalThis as { __track?: unknown }).__track = this.track;
    this.wallOffset = TRACK.width / 2 + TRACK.kerb + TRACK.runOff;
    this.buildSky();
    this.buildGround();
    this.buildTrack();
    this.buildKerbsAndRunOff();
    this.buildBarriers();
    this.buildStartLine();
    this.buildGantry();
    this.buildScenery();
    this.buildMountains();
    this.buildGrandstands();
    this.buildTracksideDetails();
    this.sunLight = scene.getLightByName('sun') as BABYLON.DirectionalLight;
    this.registerWorldShadows();
  }

  /**
   * World shadow casters.
   *
   * Until now only the cars were registered with the shadow generator, so the
   * track, the barriers, the fences, the trees, the grandstands and the gantry
   * all cast nothing: at golden hour a 14 m tall gantry produced no shadow, and
   * the cars' shadows fell onto a completely unshadowed road. The shadow map is
   * a fixed 2048² and the sun frustum follows the car, so the whole visible set
   * has to be in the render list — it is the depth pass that pays for it, and
   * the blur kernel is what makes that expensive, which the quality preset now
   * scales (see PostFx.applyQuality).
   */
  private registerWorldShadows() {
    const sg = this.shadowGen;
    if (!sg) return;
    // Only meshes that can actually reach the shadow frustum and that have
    // meaningful silhouette: skip the 1 m dashes, the loose gravel, the ridge
    // ring and the sky.
    const skip = /ridge|sky|cloud|ground$|dash|pebble|sunDisc|mount/i;
    let n = 0;
    for (const m of this.scene.meshes) {
      if (m.getClassName() !== 'Mesh') continue; // source meshes only; instances follow
      if (skip.test(m.name)) continue;
      if (m.material && (m.material as BABYLON.StandardMaterial).disableLighting) continue;
      if (!m.isEnabled() && !/treeTrunk|treeLeaf|bush/.test(m.name)) continue;
      try { sg.addShadowCaster(m, false); n++; } catch { /* */ }
    }
    // the instanced trees/bushes: registering the *source* mesh covers its instances
    for (const m of [this.scene.getMeshByName('treeTrunk'), this.scene.getMeshByName('treeLeaf'), this.scene.getMeshByName('bush')]) {
      if (m) { try { sg.addShadowCaster(m, false); } catch { /* */ } }
    }
  }

  /** move the sun (and with it the shadow frustum) with the car so shadows stay crisp */
  followCar(pos: BABYLON.Vector3) {
    if (!this.sunLight) return;
    const d = this.sunDir;
    this.sunLight.position.set(pos.x + d.x * 120, 120 + d.y * 60, pos.z + d.z * 120);
  }

  addShadowCaster(mesh: BABYLON.AbstractMesh) {
    this.shadowGen?.addShadowCaster(mesh, false);
  }

  /* ---------------------------------------------------------------- sky */
  private buildSky() {
    const scene = this.scene;
    scene.clearColor = new BABYLON.Color4(0.86, 0.55, 0.36, 1);
    scene.ambientColor = new BABYLON.Color3(0.25, 0.22, 0.24);
    scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
    scene.fogDensity = 0.0013;
    scene.fogColor = new BABYLON.Color3(0.93, 0.66, 0.45);

    // sky fill: hemisphere light (sky colour above, bounce colour below)
    const hemi = new BABYLON.HemisphericLight('hemi', new BABYLON.Vector3(0.2, 1, 0.1), scene);
    hemi.intensity = 0.62;
    hemi.diffuse = new BABYLON.Color3(1.0, 0.86, 0.72);
    hemi.groundColor = new BABYLON.Color3(0.30, 0.26, 0.20);

    // key light: low golden sun with long, soft shadows
    const sun = new BABYLON.DirectionalLight('sun', new BABYLON.Vector3(-this.sunDir.x, -this.sunDir.y, -this.sunDir.z), scene);
    sun.intensity = 2.5;
    sun.diffuse = new BABYLON.Color3(1.0, 0.74, 0.46);
    sun.specular = new BABYLON.Color3(1.0, 0.80, 0.55);
    sun.position = new BABYLON.Vector3(-80, 160, -60);
    sun.shadowMinZ = 1;
    sun.shadowMaxZ = 320;
    const sg = new BABYLON.ShadowGenerator(2048, sun);
    sg.useBlurExponentialShadowMap = true;
    sg.useKernelBlur = true;
    sg.blurKernel = 24;
    sg.darkness = 0.24;
    // NOTE: the shadow map is re-rendered every frame on purpose — the sun
    // follows the car, so the shadow projection matrix changes every frame and
    // a stale map makes the shadows slide off the cars. Cost is controlled with
    // map size + blur kernel instead (see PostFx.applyQuality).
    this.shadowGen = sg;

    // NOTE: the sky dome, sun disc, clouds, fog, IBL and colour grade are all
    // owned by Atmosphere (src/game/Atmosphere.ts) so a weather preset can
    // switch them together.
  }

  updateClouds(dt: number) {
    for (const c of this.clouds) {
      c.position.x += dt * 3.2;
      if (c.position.x > 1900) c.position.x = -1900;
    }
  }

  /* ------------------------------------------------------------- ground */
  private grassTexture(): BABYLON.DynamicTexture {
    const scene = this.scene;
    const tex = new BABYLON.DynamicTexture('grassTex', { width: 256, height: 256 }, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = '#2f4a1f';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 9000; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      const g = 60 + Math.random() * 70;
      ctx.fillStyle = `rgba(${30 + Math.random() * 30},${g},${25 + Math.random() * 20},0.45)`;
      ctx.fillRect(x, y, 2, 2);
    }
    tex.update();
    tex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    tex.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    tex.uScale = 220;
    tex.vScale = 220;
    return tex;
  }

  private buildGround() {
    const scene = this.scene;
    const g = BABYLON.MeshBuilder.CreateGround('ground', { width: WORLD.groundSize, height: WORLD.groundSize, subdivisions: 2 }, scene);
    const set = grassSet(scene);
    const mat = pbr(scene, 'groundMat', set, { metallic: 0.0, roughness: 1.0, bumpLevel: 0.6 });
    for (const t of [mat.albedoTexture, mat.bumpTexture, mat.metallicTexture]) {
      if (t && 'uScale' in t) {
        (t as unknown as { uScale: number; vScale: number }).uScale = 90;
        (t as unknown as { uScale: number; vScale: number }).vScale = 90;
      }
    }
    mat.environmentIntensity = 0.5;
    g.material = mat;
    g.receiveShadows = true;
    g.isPickable = false;
    this.groundMat = mat;
  }

  /** weather response for the ground/road materials */
  setSurfaceWeather(kind: 'none' | 'rain' | 'snow', amount: number) {
    if (this.roadMat) {
      // rain: dark, glossy, mirror-like asphalt (wet film); snow: frost + haze
      const wet = kind === 'rain' ? amount : 0;
      const snow = kind === 'snow' ? amount : 0;
      const m = this.roadMat;
      m.roughness = 0.92 - wet * 0.80 + snow * 0.06;
      m.metallic = wet * 0.35;
      m.environmentIntensity = 0.55 + wet * 0.85;
      // the roughness *texture* is what the shader actually samples, so scale
      // its contribution down as the surface gets wet
      if (m.metallicTexture) m.metallicTexture.level = 1 - wet * 0.72;
      m.clearCoat.isEnabled = wet > 0.05;
      m.clearCoat.intensity = wet * 0.9;
      m.clearCoat.roughness = 0.04;
      m.clearCoat.indexOfRefraction = 1.33;
      m.albedoColor = new BABYLON.Color3(1 - wet * 0.34 - snow * 0.02, 1 - wet * 0.34, 1 - wet * 0.28 + snow * 0.04);
    }
    if (this.groundMat) {
      const snow = kind === 'snow' ? amount : 0;
      const wet = kind === 'rain' ? amount : 0;
      this.groundMat.albedoColor = new BABYLON.Color3(
        this.grassAlbedoBase.r * (1 - snow) + 0.86 * snow,
        this.grassAlbedoBase.g * (1 - snow) + 0.90 * snow,
        this.grassAlbedoBase.b * (1 - snow) + 0.98 * snow,
      ).scale(1 - wet * 0.3);
      this.groundMat.roughness = 1.0 - wet * 0.35;
      this.groundMat.environmentIntensity = 0.5 + wet * 0.3;
    }
  }

  /* -------------------------------------------------------------- track */
  private asphaltTexture(): BABYLON.DynamicTexture {
    const scene = this.scene;
    const W = 1024;
    const H = 512;
    const tex = new BABYLON.DynamicTexture('asphaltTex', { width: W, height: H }, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    // dark asphalt base
    ctx.fillStyle = '#26272b';
    ctx.fillRect(0, 0, W, H);
    // aggregate grain
    for (let i = 0; i < 90000; i++) {
      const v = 26 + Math.random() * 64;
      ctx.fillStyle = `rgba(${v},${v},${v + 5},0.55)`;
      ctx.fillRect(Math.random() * W, Math.random() * H, 2, 2);
    }
    // repair patches (irregular darker rectangles)
    for (let i = 0; i < 14; i++) {
      const pw = 60 + Math.random() * 160;
      const ph = 30 + Math.random() * 90;
      const x = Math.random() * W;
      const y = Math.random() * H;
      ctx.fillStyle = `rgba(14,14,16,${0.25 + Math.random() * 0.25})`;
      ctx.fillRect(x, y, pw, ph);
    }
    // ---- micro-cracks: a cellular fracture web, plus a few long cracks ------
    for (let i = 0; i < 340; i++) {
      let x = Math.random() * W;
      let y = Math.random() * H;
      let a = Math.random() * Math.PI;
      ctx.strokeStyle = `rgba(10,10,12,${0.16 + Math.random() * 0.3})`;
      ctx.lineWidth = 0.6 + Math.random() * 0.9;
      ctx.beginPath();
      ctx.moveTo(x, y);
      const segs = 2 + Math.floor(Math.random() * 5);
      for (let k = 0; k < segs; k++) {
        a += (Math.random() - 0.5) * 1.2;
        x += Math.cos(a) * (6 + Math.random() * 28);
        y += Math.sin(a) * (6 + Math.random() * 28);
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // ---- rubber: dense lapped skid marks laid down along the racing line -----
    // (real circuits are nearly black where the rubber builds up)
    const rubberBand = (yC: number, spread: number, bands: number) => {
      for (let i = 0; i < bands; i++) {
        const y = yC + (Math.random() - 0.5) * spread;
        const len = 60 + Math.random() * 420;
        const x = Math.random() * W;
        const dark = 0.7 + Math.random() * 0.9;
        ctx.strokeStyle = `rgba(${Math.round(6 * dark)},${Math.round(6 * dark)},${Math.round(7 * dark)},${0.12 + Math.random() * 0.3})`;
        ctx.lineWidth = 1.5 + Math.random() * 6.5;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.bezierCurveTo(
          x + len * 0.33, y + (Math.random() - 0.5) * 16,
          x + len * 0.66, y + (Math.random() - 0.5) * 16,
          x + len, y + (Math.random() - 0.5) * 18,
        );
        ctx.stroke();
      }
    };
    rubberBand(H * 0.32, 40, 70);   // left rubber line
    rubberBand(H * 0.68, 40, 70);   // right rubber line
    rubberBand(H * 0.5, 120, 40);   // centre scatter
    // heavy braking-zone rubber patches
    for (let i = 0; i < 16; i++) {
      const x = Math.random() * W;
      const y = H * (0.18 + Math.random() * 0.64);
      const g2 = ctx.createLinearGradient(x, y, x + 140, y);
      g2.addColorStop(0, 'rgba(4,4,5,0)');
      g2.addColorStop(0.4, 'rgba(4,4,5,0.42)');
      g2.addColorStop(1, 'rgba(4,4,5,0)');
      ctx.fillStyle = g2;
      ctx.fillRect(x, y - 12 - Math.random() * 10, 140, 24 + Math.random() * 20);
    }
    // oil drips / coolant stains in the middle of the lane
    for (let i = 0; i < 26; i++) {
      const x = Math.random() * W;
      const y = Math.random() * H;
      const r = 3 + Math.random() * 12;
      const g3 = ctx.createRadialGradient(x, y, 0, x, y, r);
      g3.addColorStop(0, 'rgba(2,2,3,0.45)');
      g3.addColorStop(1, 'rgba(2,2,3,0)');
      ctx.fillStyle = g3;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // concrete seams across the track every ~24 m
    ctx.strokeStyle = 'rgba(160,160,168,0.08)';
    ctx.lineWidth = 2;
    for (let x = 0; x < W; x += W / 16) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    // darker racing line band
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.35, 'rgba(0,0,0,0.25)');
    grad.addColorStop(0.65, 'rgba(0,0,0,0.25)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    // white edge lines
    ctx.fillStyle = '#ececf0';
    ctx.fillRect(0, 5, W, 13);
    ctx.fillRect(0, H - 18, W, 13);
    tex.update();
    tex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    tex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
    return tex;
  }

  /** build a flat ribbon following the track between two lateral offsets */
  private ribbon(name: string, offA: number, offB: number, y: number, uPerMetre: number, vScale: number): BABYLON.Mesh {
    const samples = this.track.samples;
    const n = samples.length;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let prevOff = 0;
    for (let i = 0; i <= n; i++) {
      const s = samples[i % n];
      const off = i === n ? prevOff : s.s;
      if (i < n) prevOff = s.s;
      const ax = s.x + s.nx * offA;
      const az = s.z + s.nz * offA;
      const bx = s.x + s.nx * offB;
      const bz = s.z + s.nz * offB;
      positions.push(ax, y, az, bx, y, bz);
      const u = off * uPerMetre;
      uvs.push(u, 0, u, vScale);
      if (i < n) {
        const k = i * 2;
        // quad: a_i, b_i, a_{i+1}, b_{i+1}
        indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const mesh = new BABYLON.Mesh(name, this.scene);
    const vd = new BABYLON.VertexData();
    vd.positions = positions;
    vd.uvs = uvs;
    vd.indices = indices;
    vd.normals = [];
    BABYLON.VertexData.ComputeNormals(positions, indices, vd.normals!);
    vd.applyToMesh(mesh, false);
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    return mesh;
  }

  private buildTrack() {
    const scene = this.scene;
    const hw = TRACK.width / 2;
    const road = this.ribbon('trackAsphalt', -hw, hw, 0.01, 1 / 17, 1);
    // PBR asphalt: albedo + normal + roughness maps, reacts to the sun + IBL
    const set = asphaltSet(scene);
    const mat = pbr(scene, 'trackMat', set, { metallic: 0.0, roughness: 0.92, bumpLevel: 1.35 });
    mat.backFaceCulling = false;
    mat.environmentIntensity = 0.55;
    road.material = mat;
    this.roadMat = mat;

    // a thin dark border under the road so no grass pokes through at the edges
    const apron = this.ribbon('trackApron', -hw - 0.6, hw + 0.6, 0.004, 1 / 18, 1);
    const apronMat = new BABYLON.StandardMaterial('apronMat', scene);
    apronMat.diffuseColor = new BABYLON.Color3(0.09, 0.09, 0.1);
    apronMat.specularColor = new BABYLON.Color3(0, 0, 0);
    apronMat.backFaceCulling = false;
    apron.material = apronMat;
    apron.alphaIndex = -1;
  }

  private kerbTexture(): BABYLON.DynamicTexture {
    const scene = this.scene;
    const tex = new BABYLON.DynamicTexture('kerbTex', { width: 64, height: 16 }, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = '#d81f26';
    ctx.fillRect(0, 0, 32, 16);
    ctx.fillStyle = '#f2f2f2';
    ctx.fillRect(32, 0, 32, 16);
    tex.update();
    tex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    return tex;
  }

  /** packed gravel: grey stones of every size with darker gaps between them */
  private gravelTexture(): BABYLON.DynamicTexture {
    const scene = this.scene;
    const W = 512;
    const H = 512;
    const tex = new BABYLON.DynamicTexture('gravelTex', { width: W, height: H }, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = '#4a463d';
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 9000; i++) {
      const r = 1 + Math.random() * 4.5;
      const v = 96 + Math.floor(Math.random() * 90);
      const warm = 0.94 + Math.random() * 0.12;
      ctx.fillStyle = `rgb(${Math.round(v * warm)},${Math.round(v * 0.97)},${Math.round(v * 0.88)})`;
      ctx.beginPath();
      ctx.ellipse(Math.random() * W, Math.random() * H, r, r * (0.6 + Math.random() * 0.6),
        Math.random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // shadow pockets between stones
    for (let i = 0; i < 1200; i++) {
      ctx.fillStyle = `rgba(20,18,15,${0.15 + Math.random() * 0.3})`;
      ctx.beginPath();
      ctx.arc(Math.random() * W, Math.random() * H, 1 + Math.random() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    tex.update();
    tex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    tex.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    tex.anisotropicFilteringLevel = 4;
    return tex;
  }

  /** skip the pebbles in software rendering — 600 instances of nothing is not worth it */
  private buildLooseGravel() {
    const scene = this.scene;
    const samples = this.track.samples;
    const n = samples.length;
    const hw = TRACK.width / 2;
    const k = TRACK.kerb;
    const pebble = BABYLON.MeshBuilder.CreateIcoSphere('gravelPebble', { radius: 0.055, subdivisions: 1 }, scene);
    pebble.material = flatPbr(scene, 'gravelPebbleMat', [0.46, 0.44, 0.40], 0.0, 0.95);
    pebble.isPickable = false;
    pebble.receiveShadows = true;
    const COUNT = 620;
    pebble.registerInstancedBuffer('color', 4);
    pebble.instancedBuffers.color = new BABYLON.Color4(1, 1, 1, 1);
    pebble.setEnabled(false);
    for (let i = 0; i < COUNT; i++) {
      const idx = Math.floor(Math.random() * n);
      const s = samples[idx];
      // densest at the shoulder, fading towards the racing line
      const side = Math.random() < 0.5 ? -1 : 1;
      const bias = Math.pow(Math.random(), 2.2);
      const lat = (hw + k + bias * 3.2) * side;
      const jitter = 0.45;
      const inst = pebble.createInstance(`pebble_${i}`);
      inst.position.set(
        s.x + s.nx * lat + (Math.random() - 0.5) * jitter,
        0.014 + Math.random() * 0.02,
        s.z + s.nz * lat + (Math.random() - 0.5) * jitter,
      );
      const sc = 0.5 + Math.pow(Math.random(), 1.5) * 1.7;
      inst.scaling.set(sc, sc, sc);
      inst.rotation.y = Math.random() * Math.PI * 2;
      inst.isPickable = false;
      const t = 0.72 + Math.random() * 0.4;
      inst.instancedBuffers.color = new BABYLON.Color4(t, t * 0.98, t * 0.94, 1);
    }
  }

  private buildKerbsAndRunOff() {
    const scene = this.scene;
    const hw = TRACK.width / 2;
    const k = TRACK.kerb;
    const run = TRACK.runOff;

    const kerbMat = new BABYLON.StandardMaterial('kerbMat', scene);
    kerbMat.diffuseTexture = this.kerbTexture();
    kerbMat.specularColor = new BABYLON.Color3(0.1, 0.1, 0.1);
    kerbMat.backFaceCulling = false;

    const kR = this.ribbon('kerbR', hw, hw + k, 0.012, 1 / 3, 1);
    kR.material = kerbMat;
    const kL = this.ribbon('kerbL', -hw - k, -hw, 0.012, 1 / 3, 1);
    kL.material = kerbMat;

    // run-off: packed gravel with loose stones scattered over it
    const gravelTex = this.gravelTexture();
    const runMat = new BABYLON.StandardMaterial('runOffMat', scene);
    runMat.diffuseTexture = gravelTex;
    runMat.bumpTexture = gravelTex;
    runMat.bumpTexture.level = 1.1;
    runMat.diffuseColor = new BABYLON.Color3(0.86, 0.84, 0.78);
    runMat.specularColor = new BABYLON.Color3(0.03, 0.03, 0.03);
    runMat.backFaceCulling = false;
    const rR = this.ribbon('runOffR', hw + k, hw + k + run, 0.008, 1 / 9, 1);
    rR.material = runMat;
    const rL = this.ribbon('runOffL', -hw - k - run, -hw - k, 0.008, 1 / 9, 1);
    rL.material = runMat;

    // loose gravel that has spilled onto the kerb / asphalt edge: instanced
    // pebbles, densest right at the shoulder and thinning out towards the
    // racing line so the edge of the track is never a razor-straight seam.
    try {
      this.buildLooseGravel();
    } catch (err) {
      console.warn('[horizon-x] loose gravel unavailable:', err);
    }

    this.buildEdgeMarkers();
  }

  /** alternating white / red edge blocks + centre-line dashes (visual speed cues) */
  private buildEdgeMarkers() {
    const scene = this.scene;
    const samples = this.track.samples;
    const n = samples.length;
    const hw = TRACK.width / 2;

    const white = new BABYLON.StandardMaterial('markerWhite', scene);
    white.diffuseColor = new BABYLON.Color3(0.96, 0.96, 0.96);
    white.emissiveColor = new BABYLON.Color3(0.22, 0.22, 0.22);
    white.specularColor = new BABYLON.Color3(0, 0, 0);
    const red = new BABYLON.StandardMaterial('markerRed', scene);
    red.diffuseColor = new BABYLON.Color3(0.85, 0.12, 0.14);
    red.emissiveColor = new BABYLON.Color3(0.2, 0.02, 0.02);
    red.specularColor = new BABYLON.Color3(0, 0, 0);

    const centre = new BABYLON.StandardMaterial('centreDash', scene);
    centre.diffuseColor = new BABYLON.Color3(0.9, 0.9, 0.92);
    centre.emissiveColor = new BABYLON.Color3(0.18, 0.18, 0.18);
    centre.specularColor = new BABYLON.Color3(0, 0, 0);
    centre.backFaceCulling = false;
    white.backFaceCulling = false;
    red.backFaceCulling = false;

    // kerb-edge blocks: alternating white/red quads painted onto the road
    this.buildMarkerRibbon('edgeMarkerR', 3, white, red);
    this.buildMarkerRibbon('edgeMarkerL', -3, white, red);
    this.buildCentreDashes(centre);
  }

  /**
   * Alternating white / red marker blocks along the kerb edge (visual speed cue
   * that costs only two draw calls instead of hundreds of meshes).
   */
  private buildMarkerRibbon(name: string, offsetFromCentre: number, matA: BABYLON.Material, matB: BABYLON.Material) {
    const samples = this.track.samples;
    const n = samples.length;
    const hw = TRACK.width / 2;
    const side = Math.sign(offsetFromCentre);
    const offInner = side * (hw - 0.62);
    const offOuter = side * (hw - 0.06);

    const build = (parity: number, mat: BABYLON.Material) => {
      const positions: number[] = [];
      const indices: number[] = [];
      let vi = 0;
      for (let i = 0; i < n; i += 4) {
        if ((i / 4) % 2 !== parity) continue;
        const a = samples[i];
        const b = samples[(i + 4) % n];
        // quad: inner-a, outer-a, inner-b, outer-b
        positions.push(
          a.x + a.nx * offInner, 0.026, a.z + a.nz * offInner,
          a.x + a.nx * offOuter, 0.026, a.z + a.nz * offOuter,
          b.x + b.nx * offInner, 0.026, b.z + b.nz * offInner,
          b.x + b.nx * offOuter, 0.026, b.z + b.nz * offOuter,
        );
        indices.push(vi, vi + 1, vi + 2, vi + 1, vi + 3, vi + 2);
        vi += 4;
      }
      const mesh = new BABYLON.Mesh(`${name}_${parity}`, this.scene);
      const vd = new BABYLON.VertexData();
      vd.positions = positions;
      vd.indices = indices;
      vd.normals = [];
      BABYLON.VertexData.ComputeNormals(positions, indices, vd.normals);
      vd.applyToMesh(mesh, false);
      mesh.material = mat;
      mesh.isPickable = false;
      mesh.receiveShadows = false;
    };
    build(0, matA);
    build(1, matB);
  }

  /** dashed centre line, one shared mesh */
  private buildCentreDashes(mat: BABYLON.Material) {
    const samples = this.track.samples;
    const n = samples.length;
    const positions: number[] = [];
    const indices: number[] = [];
    let vi = 0;
    for (let i = 0; i < n; i += 5) {
      const a = samples[i];
      const b = samples[(i + 2) % n];
      for (const [p, ex, ez] of [[a, a.tx, a.tz], [b, b.tx, b.tz]] as const) {
        const hw = 0.14;
        positions.push(
          p.x + p.nx * hw, 0.03, p.z + p.nz * hw,
          p.x - p.nx * hw, 0.03, p.z - p.nz * hw,
        );
        void ex; void ez;
      }
      // quad order: a+, a-, b+, b- — flipped winding so the normal points up
      indices.push(vi, vi + 2, vi + 1, vi + 1, vi + 2, vi + 3);
      vi += 4;
    }
    const mesh = new BABYLON.Mesh('centreDashes', this.scene);
    const vd = new BABYLON.VertexData();
    vd.positions = positions;
    vd.indices = indices;
    vd.normals = [];
    BABYLON.VertexData.ComputeNormals(positions, indices, vd.normals);
    vd.applyToMesh(mesh, false);
    mesh.material = mat;
    mesh.isPickable = false;
    void n;
  }


  private buildBarriers() {
    const scene = this.scene;
    const samples = this.track.samples;
    const n = samples.length;
    const h = TRACK.wallHeight;
    const off = this.wallOffset;

    // Build the two barrier walls as vertex-coloured ribbons with alternating
    // red/white blocks, plus a dark tyre wall band at the bottom.
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const normals: number[] = [];
    let vi = 0;

    const addWall = (side: number) => {
      const base = vi;
      for (let i = 0; i <= n; i++) {
        const s = samples[i % n];
        const x = s.x + s.nx * off * side;
        const z = s.z + s.nz * off * side;
        // inward facing normal
        const nx2 = -s.nx * side;
        const nz2 = -s.nz * side;
        // bottom, top
        positions.push(x, 0.02, z, x, h, z);
        normals.push(nx2, 0, nz2, nx2, 0, nz2);
        // alternate red / white every 4 samples (8 m)
        const block = Math.floor((i % n) / 4) % 2;
        const c = block === 0 ? [0.86, 0.12, 0.14] : [0.94, 0.94, 0.94];
        colors.push(c[0], c[1], c[2], 1, c[0], c[1], c[2], 1);
        if (i < n) {
          const k = base + i * 2;
          indices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
        }
        vi += 2;
      }
    };
    addWall(1);
    addWall(-1);

    const mesh = new BABYLON.Mesh('barriers', scene);
    const vd = new BABYLON.VertexData();
    vd.positions = positions;
    vd.indices = indices;
    vd.normals = normals;
    vd.colors = colors;
    vd.applyToMesh(mesh, false);
    const mat = new BABYLON.StandardMaterial('barrierMat', scene);
    mat.diffuseColor = new BABYLON.Color3(1, 1, 1);
    mat.specularColor = new BABYLON.Color3(0.25, 0.25, 0.25);
    mat.backFaceCulling = false;
    mesh.material = mat;
    mesh.isPickable = false;

    // top rail: a thin white line along the top of both walls
    const railMat = new BABYLON.StandardMaterial('railMat', scene);
    railMat.diffuseColor = new BABYLON.Color3(0.16, 0.16, 0.18);
    const railR = this.ribbon('railR', off - 0.5, off, h + 0.001, 1 / 10, 1);
    railR.material = railMat;
    const railL = this.ribbon('railL', -off, -off + 0.5, h + 0.001, 1 / 10, 1);
    railL.material = railMat;
  }

  private buildStartLine() {
    const scene = this.scene;
    const i0 = this.track.startIndex();
    const s = this.track.samples[i0];
    const hw = TRACK.width / 2;
    // checkered plane across the track
    const tex = new BABYLON.DynamicTexture('startTex', { width: 256, height: 64 }, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const cols = 16;
    const rows = 4;
    for (let x = 0; x < cols; x++) {
      for (let y = 0; y < rows; y++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#ffffff' : '#111111';
        ctx.fillRect((x * 256) / cols, (y * 64) / rows, 256 / cols, 64 / rows);
      }
    }
    tex.update();
    const mat = new BABYLON.StandardMaterial('startMat', scene);
    mat.diffuseTexture = tex;
    mat.specularColor = new BABYLON.Color3(0.1, 0.1, 0.1);
    mat.emissiveColor = new BABYLON.Color3(0.14, 0.14, 0.14);
    mat.backFaceCulling = false;

    const line = BABYLON.MeshBuilder.CreateGround('startLine', { width: TRACK.width, height: 2.4, subdivisions: 1 }, scene);
    line.position.set(s.x, 0.02, s.z);
    line.rotation.y = Math.atan2(s.tx, s.tz);
    line.material = mat;
    line.isPickable = false;

    // grid slot boxes behind the line
    const slotMat = new BABYLON.StandardMaterial('slotMat', scene);
    slotMat.diffuseColor = new BABYLON.Color3(0.92, 0.92, 0.92);
    slotMat.specularColor = new BABYLON.Color3(0, 0, 0);
    slotMat.backFaceCulling = false;
    for (let g = 0; g < 6; g++) {
      const idx = (i0 - 4 - g * 4 + this.track.samples.length) % this.track.samples.length;
      const p = this.track.samples[idx];
      const side = g % 2 === 0 ? -1 : 1;
      const off = side * 3.4;
      const slot = BABYLON.MeshBuilder.CreateBox(`slot${g}`, { width: 2.6, height: 0.02, depth: 0.22 }, scene);
      slot.position.set(p.x + p.nx * (off - 1.3), 0.022, p.z + p.nz * (off - 1.3));
      slot.rotation.y = Math.atan2(p.tx, p.tz);
      slot.material = slotMat;
      slot.isPickable = false;
    }
  }

  private buildGantry() {
    const scene = this.scene;
    const i0 = this.track.startIndex();
    const s = this.track.samples[i0];
    const off = this.wallOffset + 1.2;
    const yaw = Math.atan2(s.tx, s.tz);
    const root = new BABYLON.TransformNode('gantry', scene);
    root.position.set(s.x, 0, s.z);
    root.rotation.y = yaw;

    const steel = new BABYLON.StandardMaterial('gantrySteel', scene);
    steel.diffuseColor = new BABYLON.Color3(0.18, 0.2, 0.24);
    steel.specularColor = new BABYLON.Color3(0.5, 0.5, 0.55);

    const postH = 11.6;
    for (const side of [-1, 1]) {
      const post = BABYLON.MeshBuilder.CreateBox('gantryPost', { width: 0.7, height: postH, depth: 0.7 }, scene);
      post.position.set(side * off, postH / 2, 0);
      post.parent = root;
      post.material = steel;
      post.isPickable = false;
      post.receiveShadows = true;
    }
    const beam = BABYLON.MeshBuilder.CreateBox('gantryBeam', { width: off * 2 + 1.4, height: 1.1, depth: 0.9 }, scene);
    beam.position.set(0, postH - 0.4, 0);
    beam.parent = root;
    beam.material = steel;
    beam.isPickable = false;

    // sign board: a wide gantry banner. The texture is generated at exactly
    // the aspect ratio of the plane it lands on (no stretching) and has a
    // painted border so the lettering is not left bleeding off the edges.
    const signW = off * 2 - 1;
    const signH = 2.0;
    const texW = 2048;
    const texH = Math.max(96, Math.round(texW * (signH / signW)));
    const tex = new BABYLON.DynamicTexture('gantryTex', { width: texW, height: texH }, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = '#0a0e16';
    ctx.fillRect(0, 0, texW, texH);
    // thin accent rules top and bottom
    ctx.fillStyle = '#ccff00';
    ctx.fillRect(0, 0, texW, Math.max(3, texH * 0.035));
    ctx.fillRect(0, texH - Math.max(3, texH * 0.035), texW, Math.max(3, texH * 0.035));
    ctx.fillStyle = '#ffd75e';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // shrink-to-fit so the whole line always stays inside the board
    let fs = Math.round(texH * 0.62);
    const label = 'HORIZON X  ·  GRAND PRIX';
    do {
      ctx.font = `900 ${fs}px system-ui, -apple-system, sans-serif`;
      fs -= 2;
    } while (ctx.measureText(label).width > texW * 0.92 && fs > 12);
    ctx.fillText(label, texW / 2, texH * 0.52);
    tex.update();
    tex.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;
    tex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
    const signMat = new BABYLON.StandardMaterial('gantrySign', scene);
    signMat.diffuseTexture = tex;
    signMat.emissiveTexture = tex;
    signMat.emissiveColor = new BABYLON.Color3(0.85, 0.85, 0.85);
    signMat.specularColor = new BABYLON.Color3(0, 0, 0);
    for (const face of [1, -1]) {
      const sign = BABYLON.MeshBuilder.CreatePlane('gantrySignFace', { width: signW, height: signH }, scene);
      sign.position.set(0, postH - 1.9, face * 0.5);
      sign.rotation.y = face > 0 ? 0 : Math.PI;
      sign.parent = root;
      sign.material = signMat;
      sign.isPickable = false;
    }
  }

  /* ------------------------------------------------------------ scenery */
  /** tree instances are exposed so the wind layer can animate them */
  treeInstances: BABYLON.InstancedMesh[] = [];

  private buildScenery() {
    const scene = this.scene;
    const rng = World.rng(1337);

    const trunkMat = new BABYLON.StandardMaterial('trunkMat', scene);
    trunkMat.diffuseColor = new BABYLON.Color3(0.24, 0.16, 0.09);
    trunkMat.specularColor = new BABYLON.Color3(0.02, 0.02, 0.02);

    const leafMat = new BABYLON.StandardMaterial('leafMat', scene);
    leafMat.diffuseColor = new BABYLON.Color3(0.20, 0.42, 0.16);
    leafMat.specularColor = new BABYLON.Color3(0.04, 0.06, 0.04);

    // one shared trunk + foliage; instances keep it cheap
    const trunk = BABYLON.MeshBuilder.CreateCylinder('treeTrunk', { diameterTop: 0.5, diameterBottom: 0.85, height: 5.2, tessellation: 7 }, scene);
    trunk.material = trunkMat;
    trunk.isPickable = false;
    const leaf = BABYLON.MeshBuilder.CreateSphere('treeLeaf', { diameter: 7.2, segments: 8 }, scene);
    leaf.scaling.y = 1.15;
    leaf.material = leafMat;
    leaf.isPickable = false;

    const clear = this.wallOffset + 9;
    let placed = 0;
    let guard = 0;
    const spots: { x: number; z: number; sc: number }[] = [];
    while (placed < 340 && guard < 6000) {
      guard++;
      const x = (rng() * 2 - 1) * 900;
      const z = (rng() * 2 - 1) * 900;
      const near = this.track.nearest(x, z);
      if (near.dist < clear) continue;
      // keep a little breathing room between trees
      let ok = true;
      for (const s of spots) {
        if ((s.x - x) ** 2 + (s.z - z) ** 2 < 14 * 14) { ok = false; break; }
      }
      if (!ok) continue;
      spots.push({ x, z, sc: 0.75 + rng() * 0.75 });
      placed++;
    }
    // GPU instances: 1 draw call for all trunks, 1 for all foliage
    spots.forEach((p) => {
      const t = trunk.createInstance(`treeTrunk_${p.x | 0}_${p.z | 0}`);
      t.position.set(p.x, 2.6 * p.sc, p.z);
      t.scaling.setAll(p.sc);
      t.isPickable = false;
      const l = leaf.createInstance(`treeLeaf_${p.x | 0}_${p.z | 0}`);
      l.position.set(p.x, 6.6 * p.sc, p.z);
      l.scaling.set(p.sc * 1.1, p.sc * 1.3, p.sc * 1.1);
      l.isPickable = false;
      this.treeInstances.push(l);
    });
    trunk.setEnabled(false);
    leaf.setEnabled(false);

    // bushes sprinkled closer to the barriers
    const bushMat = new BABYLON.StandardMaterial('bushMat', scene);
    bushMat.diffuseColor = new BABYLON.Color3(0.18, 0.34, 0.14);
    bushMat.specularColor = new BABYLON.Color3(0.02, 0.04, 0.02);
    const bush = BABYLON.MeshBuilder.CreateSphere('bush', { diameter: 2.4, segments: 6 }, scene);
    bush.scaling.y = 0.7;
    bush.material = bushMat;
    bush.isPickable = false;
    const samples = this.track.samples;
    for (let i = 0; i < 220; i++) {
      const s = samples[Math.floor(rng() * samples.length)];
      const side = rng() < 0.5 ? -1 : 1;
      const off = this.wallOffset + 3 + rng() * 9;
      const b = bush.createInstance(`bush_${i}`);
      b.position.set(s.x + s.nx * off * side, 0.8, s.z + s.nz * off * side);
      const sc = 0.7 + rng() * 0.9;
      b.scaling.set(sc, sc * 0.7, sc);
      b.isPickable = false;
    }
    bush.setEnabled(false);
  }

  private buildMountains() {
    const scene = this.scene;
    // A continuous ridge ring around the circuit: silhouettes read as a real
    // mountain range instead of a row of cones. Two rings (near/far) give
    // depth, and vertex colours carry rock -> snow with height.
    const buildRidge = (name: string, radius: number, baseH: number, amp: number, seed: number, snowLine: number) => {
      const N = 320;
      const positions: number[] = [];
      const colors: number[] = [];
      const indices: number[] = [];
      const heightAt = (a: number) => {
        // layered sines + a little hash -> faceted ridgeline
        const s1 = Math.sin(a * 3.0 + seed) * 0.42;
        const s2 = Math.sin(a * 7.0 + seed * 2.1) * 0.26;
        const s3 = Math.sin(a * 13.0 + seed * 3.7) * 0.16;
        const s4 = Math.sin(a * 23.0 + seed * 5.3) * 0.09;
        const peak = Math.pow(Math.max(0, Math.sin(a * 2.0 + seed * 0.7)), 3) * 0.5;
        return Math.max(0.06, baseH + (s1 + s2 + s3 + s4) * amp + peak * amp * 1.4);
      };
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        const h = heightAt(a);
        const x = Math.cos(a) * radius;
        const z = Math.sin(a) * radius;
        // skirt + crest + mid-slope (so the silhouette has a shoulder)
        positions.push(x, 0, z, x * 0.985, h * 0.62, z * 0.985, x * 0.955, h, z * 0.955);
        const rock = 0.10 + 0.02 * Math.sin(a * 9 + seed);
        const snow = Math.min(1, Math.max(0, (h - snowLine) / (snowLine * 0.7)));
        const c0 = [rock * 0.7, rock * 0.72, rock * 0.8];
        const c1 = [rock * 1.1 + snow * 0.35, rock * 1.15 + snow * 0.42, rock * 1.25 + snow * 0.5];
        const c2 = [0.16 + snow * 0.62, 0.16 + snow * 0.66, 0.18 + snow * 0.72];
        colors.push(c0[0], c0[1], c0[2], 1, c1[0], c1[1], c1[2], 1, c2[0], c2[1], c2[2], 1);
        if (i < N) {
          const k = i * 3;
          indices.push(k, k + 3, k + 1, k + 1, k + 3, k + 4, k + 1, k + 4, k + 2, k + 2, k + 4, k + 5);
        }
      }
      const mesh = new BABYLON.Mesh(name, scene);
      const vd = new BABYLON.VertexData();
      vd.positions = positions;
      vd.indices = indices;
      vd.colors = colors;
      vd.normals = [];
      BABYLON.VertexData.ComputeNormals(positions, indices, vd.normals!);
      vd.applyToMesh(mesh, false);
      const mat = new BABYLON.StandardMaterial(`${name}Mat`, scene);
      mat.diffuseColor = new BABYLON.Color3(0.55, 0.56, 0.62);
      mat.specularColor = new BABYLON.Color3(0.05, 0.05, 0.06);
      mat.emissiveColor = new BABYLON.Color3(0.03, 0.03, 0.04);
      mat.backFaceCulling = false;
      mat.fogEnabled = true;
      mesh.material = mat;
      mesh.isPickable = false;
      mesh.receiveShadows = false;
      return mesh;
    };
    buildRidge('ridgeFar', 2450, 300, 420, 1.7, 460);
    buildRidge('ridgeMid', 1750, 190, 320, 4.3, 330);
    buildRidge('ridgeNear', 1150, 90, 190, 8.1, 190);
  }

  private buildGrandstands() {
    const scene = this.scene;
    const i0 = this.track.startIndex();
    const n = this.track.samples.length;
    const offsets = [0, 10, 20, 30, 40, 50, 60, 70]; // roughly 140 m of grandstand along the straight

    const concrete = new BABYLON.StandardMaterial('standConcrete', scene);
    concrete.diffuseColor = new BABYLON.Color3(0.55, 0.55, 0.58);
    concrete.specularColor = new BABYLON.Color3(0.05, 0.05, 0.05);
    const roofMat = new BABYLON.StandardMaterial('standRoof', scene);
    roofMat.diffuseColor = new BABYLON.Color3(0.86, 0.86, 0.9);
    roofMat.specularColor = new BABYLON.Color3(0.2, 0.2, 0.2);
    const crowdMat = new BABYLON.StandardMaterial('crowdMat', scene);
    crowdMat.diffuseColor = new BABYLON.Color3(0.28, 0.3, 0.42);
    crowdMat.specularColor = new BABYLON.Color3(0, 0, 0);

    // place grandstands on the right side of the main straight (pit side)
    for (const d of offsets) {
      const idx = (i0 + d) % n;
      const s = this.track.samples[idx];
      const side = -1; // right side of travel is -x here
      const off = this.wallOffset + 8;
      const yaw = Math.atan2(s.tx, s.tz);
      const root = new BABYLON.TransformNode('stand', scene);
      root.position.set(s.x + s.nx * off * side, 0, s.z + s.nz * off * side);
      root.rotation.y = yaw;

      // stepped seating block
      for (let step = 0; step < 5; step++) {
        const b = BABYLON.MeshBuilder.CreateBox('seatStep', { width: 11, height: 0.9, depth: 1.6 }, scene);
        b.position.set(-side * 0, 0.45 + step * 0.9, 0);
        b.position.x = side * (-1.2 - step * 1.5);
        b.parent = root;
        b.material = concrete;
        b.receiveShadows = true;
        b.isPickable = false;
        if (step > 0) {
          const crowd = BABYLON.MeshBuilder.CreateBox('crowd', { width: 10.2, height: 0.9, depth: 0.5 }, scene);
          crowd.position.set(b.position.x, 0.45 + step * 0.9 + 0.9, 0.4);
          crowd.parent = root;
          crowd.material = crowdMat;
          crowd.isPickable = false;
        }
      }
      // back wall + roof
      const back = BABYLON.MeshBuilder.CreateBox('standBack', { width: 1.2, height: 7.4, depth: 13 }, scene);
      back.position.set(side * -9.6, 3.7, 0);
      back.parent = root;
      back.material = concrete;
      back.isPickable = false;
      const roof = BABYLON.MeshBuilder.CreateBox('standRoof', { width: 13.5, height: 0.35, depth: 13.4 }, scene);
      roof.position.set(side * -4.6, 8.0, 0);
      roof.rotation.z = side * -0.08;
      roof.parent = root;
      roof.material = roofMat;
      roof.isPickable = false;
    }
  }

  private buildTracksideDetails() {
    const scene = this.scene;
    const rng = World.rng(99);
    const samples = this.track.samples;
    const n = samples.length;

    // tyre-wall stacks on the outside of the tightest corners
    const tyreMat = new BABYLON.StandardMaterial('tyreStackMat', scene);
    tyreMat.diffuseColor = new BABYLON.Color3(0.06, 0.06, 0.07);
    tyreMat.specularColor = new BABYLON.Color3(0.05, 0.05, 0.05);

    // distance boards before corners
    const boardTex = new BABYLON.DynamicTexture('boardTex', { width: 128, height: 96 }, scene, true);
    const bctx = boardTex.getContext() as unknown as CanvasRenderingContext2D;
    bctx.fillStyle = '#f2c200';
    bctx.fillRect(0, 0, 128, 96);
    bctx.fillStyle = '#111';
    bctx.font = 'bold 64px system-ui, sans-serif';
    bctx.textAlign = 'center';
    bctx.textBaseline = 'middle';
    bctx.fillText('100', 64, 52);
    boardTex.update();
    const boardMat = new BABYLON.StandardMaterial('boardMat', scene);
    boardMat.diffuseTexture = boardTex;
    boardMat.emissiveColor = new BABYLON.Color3(0.3, 0.26, 0.05);
    boardMat.specularColor = new BABYLON.Color3(0, 0, 0);
    const boardPostMat = new BABYLON.StandardMaterial('boardPostMat', scene);
    boardPostMat.diffuseColor = new BABYLON.Color3(0.2, 0.2, 0.22);

    for (let i = 0; i < n; i += 60) {
      const s = samples[i];
      const side = rng() < 0.5 ? 1 : -1;
      const off = this.wallOffset + 1.6;
      const root = new BABYLON.TransformNode('boardRoot', scene);
      root.position.set(s.x + s.nx * off * side, 0, s.z + s.nz * off * side);
      root.rotation.y = Math.atan2(s.tx, s.tz);
      const post = BABYLON.MeshBuilder.CreateBox('boardPost', { width: 0.16, height: 2.4, depth: 0.16 }, scene);
      post.position.y = 1.2;
      post.parent = root;
      post.material = boardPostMat;
      post.isPickable = false;
      const board = BABYLON.MeshBuilder.CreatePlane('board', { width: 1.5, height: 1.15 }, scene);
      board.position.set(0, 2.5, 0);
      board.rotation.y = Math.PI;
      board.parent = root;
      board.material = boardMat;
      board.isPickable = false;
      const board2 = BABYLON.MeshBuilder.CreatePlane('board2', { width: 1.5, height: 1.15 }, scene);
      board2.position.set(0, 2.5, 0.02);
      board2.parent = root;
      board2.material = boardMat;
      board2.isPickable = false;
    }

    // light poles around the track
    const poleMat = new BABYLON.StandardMaterial('poleMat', scene);
    poleMat.diffuseColor = new BABYLON.Color3(0.24, 0.25, 0.28);
    poleMat.specularColor = new BABYLON.Color3(0.3, 0.3, 0.35);
    const lampMat = new BABYLON.StandardMaterial('lampMat', scene);
    lampMat.emissiveColor = new BABYLON.Color3(1.0, 0.9, 0.7);
    lampMat.diffuseColor = new BABYLON.Color3(1, 0.95, 0.85);
    for (let i = 0; i < n; i += 46) {
      const s = samples[i];
      const side = (i / 46) % 2 === 0 ? 1 : -1;
      const off = this.wallOffset + 5.5;
      const x = s.x + s.nx * off * side;
      const z = s.z + s.nz * off * side;
      const pole = BABYLON.MeshBuilder.CreateCylinder('pole', { diameter: 0.28, height: 11, tessellation: 8 }, scene);
      pole.position.set(x, 5.5, z);
      pole.material = poleMat;
      pole.isPickable = false;
      const head = BABYLON.MeshBuilder.CreateBox('lampHead', { width: 1.6, height: 0.22, depth: 0.6 }, scene);
      head.position.set(x - s.nx * side * 0.6, 11, z - s.nz * side * 0.6);
      head.rotation.y = Math.atan2(s.tx, s.tz);
      head.material = lampMat;
      head.isPickable = false;
    }

    // tyre stacks on the outside of the sharpest corners
    for (let i = 0; i < n; i += 5) {
      const s = samples[i];
      if (Math.abs(s.k) < 1 / 60) continue;
      const side = s.k > 0 ? 1 : -1;
      const off = this.wallOffset + 0.9;
      const x = s.x + s.nx * off * side;
      const z = s.z + s.nz * off * side;
      const stack = BABYLON.MeshBuilder.CreateCylinder(`tyreStack${i}`, { diameter: 1.05, height: 1.5, tessellation: 10 }, scene);
      stack.position.set(x, 0.75, z);
      stack.material = tyreMat;
      stack.isPickable = false;
    }
  }

  /* ----------------------------------------------------------- collisions */
  /**
   * Analytic track collision. Returns the crash response when the car hits the
   * barrier, plus whether it is off the asphalt.
   */
  collide(pos: BABYLON.Vector3, radius: number): CrashHit {
    const nearest = this.track.nearest(pos.x, pos.z);
    const lateral = nearest.lateral;
    const limit = this.wallOffset - radius;
    const absLat = Math.abs(lateral);

    if (absLat > limit) {
      const side = lateral > 0 ? 1 : -1;
      const penetration = absLat - limit;
      const severity = Math.min(1, penetration / Math.max(radius, 0.5));
      return {
        hit: true,
        // push back toward the racing line
        nx: -nearest.nx * side,
        nz: -nearest.nz * side,
        severity,
        kind: 'wall',
        offTrack: true,
      };
    }
    const onTrack = absLat <= TRACK.width / 2 + 0.3;
    return { hit: false, nx: 0, nz: 0, severity: 0, kind: '', offTrack: !onTrack };
  }

  /** random number helper with a fixed seed so scenery is deterministic */
  static rng(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
}

// silence unused import warning for the camera tuning constant (kept for future camera work)
void CAMERA;
