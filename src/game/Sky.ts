import * as BABYLON from '@babylonjs/core';

/*
 * Procedural sunset sky.
 *
 * A large inverted sphere painted from an equirectangular canvas: deep blue
 * zenith, magenta mids, a hot orange horizon, layered cloud streaks, and a
 * blazing sun tucked just above the ridge. Using a textured dome (instead of a
 * custom shader) keeps it working across WebGL1/2 and lets the same canvas
 * feed the environment cubemap for PBR reflections.
 */

export interface SkyResult {
  dome: BABYLON.Mesh;
  sunDisc: BABYLON.Mesh;
  sunDir: BABYLON.Vector3;
  clouds: BABYLON.Mesh[];
}

/** draw the equirectangular sunset panorama used by both dome and env map */
export function paintSunsetPanorama(sunDir: BABYLON.Vector3, w = 2048, h = 1024): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;

  // --- vertical gradient: zenith -> horizon -> ground -----------------------
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0.00, '#0a1a3f');
  g.addColorStop(0.18, '#1b3a74');
  g.addColorStop(0.32, '#4a5a94');
  g.addColorStop(0.42, '#9a6a8c');
  g.addColorStop(0.47, '#e2814f');
  g.addColorStop(0.50, '#ffb15e');
  g.addColorStop(0.515, '#ff8a3a');
  g.addColorStop(0.56, '#6b4a3a');
  g.addColorStop(0.66, '#2a211c');
  g.addColorStop(1.00, '#12100e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // --- sun position in equirect uv -----------------------------------------
  const dir = sunDir.clone().normalize();
  const u = (Math.atan2(dir.x, dir.z) / (Math.PI * 2) + 0.5) * w;
  const v = (0.5 - Math.asin(Math.max(-1, Math.min(1, dir.y))) / Math.PI) * h;

  const paintGlow = (cx: number) => {
    const halo = ctx.createRadialGradient(cx, v, 0, cx, v, 460);
    halo.addColorStop(0.00, 'rgba(255,255,240,1)');
    halo.addColorStop(0.03, 'rgba(255,246,205,1)');
    halo.addColorStop(0.07, 'rgba(255,206,120,0.95)');
    halo.addColorStop(0.16, 'rgba(255,150,70,0.55)');
    halo.addColorStop(0.34, 'rgba(255,110,40,0.22)');
    halo.addColorStop(1.00, 'rgba(255,90,20,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);
    // bright core
    const core = ctx.createRadialGradient(cx, v, 0, cx, v, 42);
    core.addColorStop(0, 'rgba(255,255,255,1)');
    core.addColorStop(0.55, 'rgba(255,248,214,0.95)');
    core.addColorStop(1, 'rgba(255,214,130,0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, v, 42, 0, Math.PI * 2);
    ctx.fill();
  };
  paintGlow(u);
  paintGlow(u - w);   // wrap
  paintGlow(u + w);

  // --- layered clouds -------------------------------------------------------
  let seed = 20270101;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let layer = 0; layer < 4; layer++) {
    const count = 70 + layer * 30;
    const bandV = h * (0.34 + layer * 0.035);
    for (let i = 0; i < count; i++) {
      const cx = rnd() * w;
      const cy = bandV + (rnd() - 0.5) * h * (0.06 + layer * 0.02);
      const cw = 90 + rnd() * 420;
      const ch = 8 + rnd() * 26;
      // clouds near the sun catch the light
      const nearSun = Math.max(0, 1 - Math.abs(cx - u) / (w * 0.42));
      const warm = Math.round(140 + nearSun * 110);
      ctx.fillStyle = `rgba(${Math.min(255, warm + 60)},${Math.round(110 + nearSun * 120)},${Math.round(90 + nearSun * 60)},${0.07 + rnd() * 0.20})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw, ch, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // cirrus wisps
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = '#ffd7a8';
  for (let i = 0; i < 90; i++) {
    ctx.lineWidth = 1 + rnd() * 3;
    ctx.beginPath();
    const x = rnd() * w, y = h * (0.28 + rnd() * 0.22);
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + 120, y - 18, x + 280, y + 14, x + 460, y - 6);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // --- distant horizon haze band -------------------------------------------
  const haze = ctx.createLinearGradient(0, h * 0.44, 0, h * 0.56);
  haze.addColorStop(0, 'rgba(255,170,110,0)');
  haze.addColorStop(0.5, 'rgba(255,170,110,0.35)');
  haze.addColorStop(1, 'rgba(255,140,80,0)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, h * 0.44, w, h * 0.12);

  return c;
}

/** equirect sky texture: full 360° panorama mapped on an inside-out sphere */
export function buildSky(scene: BABYLON.Scene, sunDir: BABYLON.Vector3): SkyResult {
  const panic = paintSunsetPanorama(sunDir, 2048, 1024);
  const skyTex = new BABYLON.DynamicTexture('skyPanorama', panic as unknown as HTMLCanvasElement, scene, true);
  skyTex.update();
  skyTex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
  skyTex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;

  const dome = BABYLON.MeshBuilder.CreateSphere('skyDome', { diameter: 8000, segments: 32, sideOrientation: BABYLON.Mesh.BACKSIDE }, scene);
  const skyMat = new BABYLON.StandardMaterial('skyMat', scene);
  skyMat.diffuseTexture = skyTex;
  skyMat.emissiveTexture = skyTex;
  skyMat.diffuseColor = new BABYLON.Color3(0, 0, 0);
  skyMat.specularColor = new BABYLON.Color3(0, 0, 0);
  skyMat.emissiveColor = new BABYLON.Color3(1, 1, 1);
  skyMat.disableLighting = true;
  skyMat.backFaceCulling = false;
  skyMat.fogEnabled = false;
  dome.material = skyMat;
  dome.isPickable = false;
  dome.infiniteDistance = true;
  dome.renderingGroupId = 0;

  // blazing sun disc (a soft additive sprite that reads at any distance)
  const sunDisc = BABYLON.MeshBuilder.CreateSphere('sunDisc', { diameter: 260, segments: 16 }, scene);
  const sunMat = new BABYLON.StandardMaterial('sunDiscMat', scene);
  sunMat.disableLighting = true;
  sunMat.emissiveColor = new BABYLON.Color3(1.0, 0.92, 0.72);
  sunMat.diffuseColor = new BABYLON.Color3(1, 0.9, 0.7);
  sunMat.fogEnabled = false;
  sunDisc.material = sunMat;
  sunDisc.isPickable = false;
  sunDisc.infiniteDistance = true;
  sunDisc.position.copyFrom(sunDir.scale(3200));

  return { dome, sunDisc, sunDir, clouds: [] };
}

/** soft volumetric-looking cloud billboards near the horizon */
export function buildClouds(scene: BABYLON.Scene): BABYLON.Mesh[] {
  const out: BABYLON.Mesh[] = [];
  const tex = new BABYLON.DynamicTexture('cloudTex', { width: 256, height: 128 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 256, 128);
  let s = 99;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 34; i++) {
    const cx = 40 + rnd() * 176, cy = 48 + rnd() * 46;
    const r = 18 + rnd() * 44;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(255,${200 + rnd() * 40},${170 + rnd() * 50},${0.30 + rnd() * 0.28})`);
    g.addColorStop(1, 'rgba(255,180,140,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 1.7, r, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  tex.update();
  tex.hasAlpha = true;

  const mat = new BABYLON.StandardMaterial('cloudMat', scene);
  mat.diffuseTexture = tex;
  mat.opacityTexture = tex;
  mat.emissiveColor = new BABYLON.Color3(1.0, 0.82, 0.66);
  mat.disableLighting = true;
  mat.backFaceCulling = false;
  mat.fogEnabled = false;

  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + (i % 3) * 0.17;
    const d = 1900 + (i % 5) * 320;
    const c = BABYLON.MeshBuilder.CreatePlane(`cloud${i}`, { width: 900 + (i % 4) * 240, height: 330 }, scene);
    c.position.set(Math.cos(a) * d, 330 + (i % 4) * 130, Math.sin(a) * d);
    c.lookAt(new BABYLON.Vector3(0, c.position.y * 0.6, 0));
    c.material = mat;
    c.isPickable = false;
    c.infiniteDistance = false;
    out.push(c);
  }
  return out;
}
