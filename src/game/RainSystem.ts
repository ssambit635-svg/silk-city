import * as BABYLON from '@babylonjs/core';

/*
 * Advanced rain.
 *
 * Layers, cheap to expensive:
 *   1. drops        — individual streak particles around the camera (Atmosphere)
 *   2. splashes     — micro rings where drops land on the asphalt (here)
 *   3. tyre spray   — plume thrown up behind every moving wheel (here)
 *   4. road mist    — low-lying additive haze sheet (here)
 *   5. puddles      — animated ripple rings that flash specular as the sky
 *                     reflection moves across them (here)
 *   6. lens droplets— beads that cling to the camera and slide (overlay quad)
 *
 * All of it is scaled by a single 0..1 wetness value so light rain and a
 * downpour look different.
 */

function dotTexture(scene: BABYLON.Scene, name: string, soft = 0.5): BABYLON.DynamicTexture {
  const tex = new BABYLON.DynamicTexture(name, { width: 128, height: 128 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(soft, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  tex.update();
  tex.hasAlpha = true;
  return tex;
}

/** soft blob mask used as the puddle's alpha: irregular, never a perfect disc */
function puddleMask(scene: BABYLON.Scene, seed: number): BABYLON.DynamicTexture {
  const tex = new BABYLON.DynamicTexture(`puddleMask${seed}`, { width: 128, height: 128 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 128, 128);
  let s = seed * 7919 + 13;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  ctx.fillStyle = 'rgba(255,255,255,1)';
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const rr = 26 + rnd() * 16;
    const cx = 64 + Math.cos(a) * (10 + rnd() * 14);
    const cy = 64 + Math.sin(a) * (10 + rnd() * 14);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rr * (0.7 + rnd() * 0.6), rr * (0.7 + rnd() * 0.6), rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // ragged edge: knock a few bites out
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    ctx.arc(rnd() * 128, rnd() * 128, 6 + rnd() * 13, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  tex.update();
  tex.hasAlpha = true;
  return tex;
}

function rippleTexture(scene: BABYLON.Scene): BABYLON.DynamicTexture {
  const tex = new BABYLON.DynamicTexture('rippleTex', { width: 128, height: 128 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 128, 128);
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(64, 64, 14 + i * 16, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(220,235,255,${0.5 - i * 0.14})`;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  tex.update();
  tex.hasAlpha = true;
  return tex;
}

export interface RainQuality {
  /** 0..1: heavy rain */
  wet: number;
  /** camera position + forward */
  camPos: BABYLON.Vector3;
  camFwd: BABYLON.Vector3;
}

export class RainSystem {
  private scene: BABYLON.Scene;
  private splashes: BABYLON.ParticleSystem;
  private sprayL: BABYLON.ParticleSystem;
  private sprayR: BABYLON.ParticleSystem;
  private mist: BABYLON.Mesh;
  private mistMat: BABYLON.StandardMaterial;
  private lens: BABYLON.Mesh;
  private lensMat: BABYLON.StandardMaterial;
  private lensTex: BABYLON.DynamicTexture;
  private puddleRipples: BABYLON.ParticleSystem;
  private rippleMat: BABYLON.StandardMaterial;
  private puddleMeshes: BABYLON.Mesh[] = [];
  private puddleMats: BABYLON.PBRMaterial[] = [];
  private wet = 0;
  private target = 0;
  private lensCtx: CanvasRenderingContext2D;
  private lensDrops: { x: number; y: number; r: number; v: number; life: number }[] = [];
  private lensAcc = 0;
  private ripples: { mesh: BABYLON.Mesh; t: number; dur: number }[] = [];

  constructor(scene: BABYLON.Scene, camera: BABYLON.Camera) {
    this.scene = scene;
    const soft = dotTexture(scene, 'rainSoft');

    // ---- 2. splashes on the ground around the camera ---------------------
    this.splashes = new BABYLON.ParticleSystem('rainSplash', 900, scene);
    this.splashes.particleTexture = soft;
    this.splashes.blendMode = BABYLON.ParticleSystem.BLENDMODE_ADD;
    this.splashes.emitter = new BABYLON.Vector3(0, 0, 0);
    this.splashes.minEmitBox = new BABYLON.Vector3(-26, 0, -26);
    this.splashes.maxEmitBox = new BABYLON.Vector3(26, 0, 26);
    this.splashes.minLifeTime = 0.12;
    this.splashes.maxLifeTime = 0.28;
    this.splashes.minSize = 0.06;
    this.splashes.maxSize = 0.22;
    this.splashes.emitRate = 0;
    this.splashes.direction1 = new BABYLON.Vector3(-1.4, 1.4, -1.4);
    this.splashes.direction2 = new BABYLON.Vector3(1.4, 2.6, 1.4);
    this.splashes.minEmitPower = 0.6;
    this.splashes.maxEmitPower = 1.8;
    this.splashes.gravity = new BABYLON.Vector3(0, -9, 0);
    this.splashes.color1 = new BABYLON.Color4(0.78, 0.86, 1, 0.5);
    this.splashes.color2 = new BABYLON.Color4(0.62, 0.72, 0.9, 0.4);
    this.splashes.colorDead = new BABYLON.Color4(0.6, 0.7, 0.9, 0);
    this.splashes.start();

    // ---- 3. tyre spray: two plumes thrown up behind the rear wheels ------
    const makeSpray = (name: string, x: number) => {
      const ps = new BABYLON.ParticleSystem(name, 420, scene);
      ps.particleTexture = soft;
      ps.blendMode = BABYLON.ParticleSystem.BLENDMODE_STANDARD;
      ps.emitter = new BABYLON.Vector3(x, 0.12, -1.5);
      ps.minEmitBox = new BABYLON.Vector3(-0.22, 0, -0.15);
      ps.maxEmitBox = new BABYLON.Vector3(0.22, 0.12, 0.15);
      ps.minLifeTime = 0.45;
      ps.maxLifeTime = 1.15;
      ps.minSize = 0.18;
      ps.maxSize = 0.55;
      ps.emitRate = 0;
      ps.direction1 = new BABYLON.Vector3(-0.7, 0.7, -3.2);
      ps.direction2 = new BABYLON.Vector3(0.7, 2.1, -1.1);
      ps.minEmitPower = 1.4;
      ps.maxEmitPower = 4.2;
      ps.gravity = new BABYLON.Vector3(0, -3.4, 0);
      ps.addSizeGradient(0, 0.25);
      ps.addSizeGradient(1, 1.15);
      ps.color1 = new BABYLON.Color4(0.66, 0.72, 0.80, 0.22);
      ps.color2 = new BABYLON.Color4(0.55, 0.61, 0.70, 0.16);
      ps.colorDead = new BABYLON.Color4(0.5, 0.55, 0.62, 0);
      ps.start();
      return ps;
    };
    this.sprayL = makeSpray('rainSprayL', -0.78);
    this.sprayR = makeSpray('rainSprayR', 0.78);

    // ---- 4. road mist: a low additive sheet that follows the camera ------
    const mistTex = dotTexture(scene, 'mistTex', 0.25);
    mistTex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    mistTex.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    mistTex.uScale = 5;
    mistTex.vScale = 5;
    this.mistMat = new BABYLON.StandardMaterial('rainMistMat', scene);
    this.mistMat.disableLighting = true;
    this.mistMat.emissiveTexture = mistTex;
    this.mistMat.opacityTexture = mistTex;
    this.mistMat.emissiveColor = new BABYLON.Color3(0.42, 0.47, 0.54);
    this.mistMat.alpha = 0;
    this.mistMat.backFaceCulling = false;
    this.mistMat.disableDepthWrite = true;
    this.mistMat.fogEnabled = false;
    this.mist = BABYLON.MeshBuilder.CreateGround('rainMist', { width: 160, height: 160, subdivisions: 1 }, scene);
    this.mist.position.y = 0.16;
    this.mist.material = this.mistMat;
    this.mist.isPickable = false;
    this.mist.receiveShadows = false;
    this.mist.setEnabled(false);

    // ---- 5. puddles: flat glossy discs + animated ripple rings ------------
    this.rippleMat = new BABYLON.StandardMaterial('puddleRippleMat', scene);
    this.rippleMat.disableLighting = true;
    this.rippleMat.emissiveTexture = rippleTexture(scene);
    this.rippleMat.opacityTexture = this.rippleMat.emissiveTexture;
    this.rippleMat.emissiveColor = new BABYLON.Color3(0.75, 0.82, 0.92);
    this.rippleMat.alpha = 0.55;
    this.rippleMat.backFaceCulling = false;
    this.rippleMat.disableDepthWrite = true;
    this.rippleMat.fogEnabled = true;
    this.puddleRipples = new BABYLON.ParticleSystem('puddleRipples', 240, scene);
    this.puddleRipples.particleTexture = rippleTexture(scene);
    this.puddleRipples.blendMode = BABYLON.ParticleSystem.BLENDMODE_ADD;
    this.puddleRipples.emitter = new BABYLON.Vector3(0, 0.03, 0);
    this.puddleRipples.minEmitBox = new BABYLON.Vector3(-22, 0, -22);
    this.puddleRipples.maxEmitBox = new BABYLON.Vector3(22, 0, 22);
    this.puddleRipples.minLifeTime = 0.7;
    this.puddleRipples.maxLifeTime = 1.2;
    this.puddleRipples.minSize = 0.3;
    this.puddleRipples.maxSize = 0.9;
    this.puddleRipples.emitRate = 0;
    this.puddleRipples.direction1 = new BABYLON.Vector3(0, 0, 0);
    this.puddleRipples.direction2 = new BABYLON.Vector3(0, 0, 0);
    this.puddleRipples.minEmitPower = 0;
    this.puddleRipples.maxEmitPower = 0;
    this.puddleRipples.color1 = new BABYLON.Color4(0.7, 0.8, 0.95, 0.7);
    this.puddleRipples.color2 = new BABYLON.Color4(0.55, 0.65, 0.85, 0.5);
    this.puddleRipples.colorDead = new BABYLON.Color4(0.4, 0.5, 0.7, 0);
    this.puddleRipples.addSizeGradient(0, 0.25);
    this.puddleRipples.addSizeGradient(1, 1.1);
    this.puddleRipples.start();

    // ---- 5b. standing water: real puddle sheets on the asphalt ------------
    // Thin water films that are always there (the circuit is in the wet
    // season) and grow as the surface gets wetter. They are placed along the
    // racing line where tyre rubber has polished the surface flat.
    try {
      const track = (globalThis as { __track?: { samples: { x: number; z: number; nx: number; nz: number }[] } }).__track;
      if (track?.samples?.length) {
        const samples = track.samples;
        const hw = 7.4;
        const masks = [puddleMask(scene, 1), puddleMask(scene, 4), puddleMask(scene, 9)];
        for (let i = 0; i < 46; i++) {
          const idx = Math.floor(Math.random() * samples.length);
          const sm = samples[idx];
          const lat = (Math.random() * 2 - 1) * hw;
          const size = 2.6 + Math.random() * 5.4;
          const mat = new BABYLON.PBRMaterial(`puddleMat${i}`, scene);
          mat.albedoColor = new BABYLON.Color3(0.014, 0.017, 0.021);
          mat.metallic = 0.0;
          mat.roughness = 0.035;
          mat.environmentIntensity = 1.9;
          mat.alpha = 0.5;
          mat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
          mat.backFaceCulling = false;
          mat.useAlphaFromAlbedoTexture = false;
          mat.albedoTexture = masks[i % masks.length];
          mat.opacityTexture = masks[i % masks.length];
          mat.alphaCutOff = 0;
          mat.disableDepthWrite = true;
          mat.zOffset = -2;
          const m = BABYLON.MeshBuilder.CreatePlane(`puddle${i}`, { width: size, height: size }, scene);
          m.rotation.x = Math.PI / 2;
          m.rotation.y = Math.random() * Math.PI * 2;
          m.position.set(sm.x + sm.nx * lat, 0.0135 + i * 0.00002, sm.z + sm.nz * lat);
          m.material = mat;
          m.isPickable = false;
          m.receiveShadows = true;
          m.setEnabled(false);
          this.puddleMeshes.push(m);
          this.puddleMats.push(mat);
        }
      }
    } catch (err) {
      console.warn('[horizon-x] puddle sheets unavailable:', err);
    }

    // ---- 6. lens droplets: a camera-parented overlay ----------------------
    this.lensTex = new BABYLON.DynamicTexture('lensRain', { width: 512, height: 288 }, scene, true);
    this.lensCtx = this.lensTex.getContext() as unknown as CanvasRenderingContext2D;
    this.lensTex.hasAlpha = true;
    this.lensMat = new BABYLON.StandardMaterial('lensRainMat', scene);
    this.lensMat.disableLighting = true;
    this.lensMat.emissiveTexture = this.lensTex;
    this.lensMat.opacityTexture = this.lensTex;
    this.lensMat.emissiveColor = new BABYLON.Color3(0.68, 0.78, 0.92);
    this.lensMat.alpha = 0;
    this.lensMat.backFaceCulling = false;
    this.lensMat.disableDepthWrite = true;
    this.lensMat.fogEnabled = false;
    this.lensMat.needAlphaBlending = () => true;
    this.lens = BABYLON.MeshBuilder.CreatePlane('lensRainPlane', { width: 1, height: 1 }, scene);
    this.lens.material = this.lensMat;
    this.lens.parent = camera;
    this.lens.position.set(0, 0, 0.4);
    this.lens.isPickable = false;
    this.lens.renderingGroupId = 1;
    this.lens.setEnabled(false);
  }

  /** 0 = dry, 1 = downpour */
  setWetness(w: number) {
    this.target = Math.max(0, Math.min(1, w));
  }

  /** per-frame: drive particle rates and move emitters with the car/camera */
  update(dt: number, carPos: BABYLON.Vector3, carFwd: BABYLON.Vector3, carSpeed: number, cam: RainQuality) {
    this.wet += (this.target - this.wet) * Math.min(1, dt * 2.2);
    const wet = this.wet;

    // world-anchored layers follow the camera
    (this.splashes.emitter as BABYLON.Vector3).set(cam.camPos.x, 0.04, cam.camPos.z);
    this.splashes.emitRate = wet * 520;
    (this.puddleRipples.emitter as BABYLON.Vector3).set(cam.camPos.x, 0.05, cam.camPos.z);
    this.puddleRipples.emitRate = Math.max(0, wet - 0.15) * 90;

    // standing water films: always faintly present, growing with wetness
    const puddleLevel = Math.max(0.12, wet);
    for (let i = 0; i < this.puddleMeshes.length; i++) {
      const m = this.puddleMeshes[i];
      const on = puddleLevel > 0.14 || i % 3 === 0;
      if (m.isEnabled() !== on) m.setEnabled(on);
      const mat = this.puddleMats[i];
      const a = (0.10 + puddleLevel * 0.42) * (i % 3 === 0 ? 1 : 0.75);
      mat.alpha = a;
      mat.roughness = 0.055 - puddleLevel * 0.03;
    }

    this.mist.setEnabled(wet > 0.05);
    if (wet > 0.05) {
      this.mist.position.set(cam.camPos.x, 0.16, cam.camPos.z);
      this.mistMat.alpha = Math.min(0.07, wet * 0.06);
    }

    // tyre spray anchored behind the rear axle, thrown backwards
    const speed01 = Math.min(1, Math.abs(carSpeed) / 55);
    const sprayRate = wet * speed01 * 300;
    for (const [ps, side] of [[this.sprayL, -1], [this.sprayR, 1]] as const) {
      const e = ps.emitter as BABYLON.Vector3;
      e.set(
        carPos.x - carFwd.x * 1.35 + carFwd.z * side * 0.78,
        0.14,
        carPos.z - carFwd.z * 1.35 - carFwd.x * side * 0.78,
      );
      ps.emitRate = sprayRate;
    }

    // ---- lens droplets ---------------------------------------------------
    this.lens.setEnabled(wet > 0.08);
    if (wet > 0.08) {
      this.lensMat.alpha = Math.min(0.9, wet * 0.95);
      // fill the viewport exactly at this aspect ratio / fov
      const eng = this.scene.getEngine();
      const vw = eng.getRenderWidth() || 1280;
      const vh = eng.getRenderHeight() || 720;
      const dist = 0.4;
      const fov = this.scene.activeCamera?.fov ?? 1.0;
      const h = 2 * dist * Math.tan(0.5 * fov) * 1.03;
      const w = h * (vw / vh);
      // keep the plane square in world units (CreatePlane is 1×1) and scale
      this.lens.scaling.set(w, h, 1);
      this.lens.position.set(0, 0, dist);
      this.updateLens(dt, wet, Math.abs(carSpeed));
    } else {
      this.lensDrops.length = 0;
    }
  }

  private updateLens(dt: number, wet: number, speed: number) {
    const ctx = this.lensCtx;
    const W = 512, H = 288;
    ctx.clearRect(0, 0, W, H);
    // mist veil
    ctx.fillStyle = `rgba(150,170,195,${0.04 + wet * 0.10})`;
    ctx.fillRect(0, 0, W, H);

    // only a handful of droplets on the lens at a time — they should read as
    // occasional water on a camera, not as a field of bubbles
    const cap = 5 + Math.floor(wet * 12);
    this.lensAcc += dt * (0.5 + wet * 3.5 + speed * 0.05);
    while (this.lensAcc > 1 && this.lensDrops.length < cap) {
      this.lensAcc -= 1;
      this.lensDrops.push({
        x: Math.random() * W,
        y: Math.random() * H * 0.6,
        r: 2 + Math.random() * 5,
        v: 30 + Math.random() * 110 + speed * 1.6,
        life: 0,
      });
    }
    let alive = 0;
    for (const d of this.lensDrops) {
      d.life += dt;
      d.r += dt * 0.8;
      d.y += d.v * dt;
      d.x += Math.sin(d.y * 0.06) * dt * 14;
      if (d.y > H + 20) continue;
      this.lensDrops[alive++] = d;
      // droplet: soft translucent bead with a small specular sparkle — an
      // out-of-focus drop on the lens, not a soap bubble
      const g = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, d.r);
      g.addColorStop(0, 'rgba(235,245,255,0.30)');
      g.addColorStop(0.55, 'rgba(200,220,245,0.16)');
      g.addColorStop(1, 'rgba(180,205,235,0.0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
      // sparkle
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.arc(d.x - d.r * 0.3, d.y - d.r * 0.34, Math.max(0.5, d.r * 0.16), 0, Math.PI * 2);
      ctx.fill();
      // runnel: a faint tail, only on the ones big enough to streak
      if (d.r > 4) {
        ctx.strokeStyle = 'rgba(215,232,250,0.10)';
        ctx.lineWidth = d.r * 0.8;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x + Math.sin(d.y * 0.05) * 3, d.y - d.r * 4.5);
        ctx.stroke();
      }
    }
    this.lensDrops.length = alive;
    this.lensTex.update();
    this.lensTex.hasAlpha = true;
  }

  dispose() {
    this.splashes.dispose();
    this.sprayL.dispose();
    this.sprayR.dispose();
    this.puddleRipples.dispose();
    this.mist.dispose();
    this.lens.dispose();
    this.lensMat.dispose();
    this.mistMat.dispose();
    this.rippleMat.dispose();
    this.lensTex.dispose();
  }
}
