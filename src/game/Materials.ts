import * as BABYLON from '@babylonjs/core';

/*
 * Procedural PBR material library.
 *
 * Everything is generated on 2D canvases at boot so the game ships no texture
 * files: albedo (with baked weathering), normal map (from a height field),
 * roughness and ambient-occlusion channels. Each builder returns a
 * PBRMaterial wired to real lighting + the scene environment cubemap, so
 * surfaces react to the sunset sun instead of looking like flat plastic.
 */

export interface PbrSet {
  albedo: BABYLON.DynamicTexture;
  bump: BABYLON.DynamicTexture;
  rough: BABYLON.DynamicTexture;
}

/** maximum anisotropy the GPU we are running on actually supports */
export function maxAnisotropy(scene: BABYLON.Scene): number {
  try {
    const caps = scene.getEngine().getCaps();
    return Math.max(1, Math.min(16, caps.maxAnisotropy ?? 1));
  } catch { return 1; }
}

function tex(name: string, w: number, h: number, scene: BABYLON.Scene, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, gamma = false): BABYLON.DynamicTexture {
  const t = new BABYLON.DynamicTexture(name, { width: w, height: h }, scene, true);
  const ctx = t.getContext() as unknown as CanvasRenderingContext2D;
  draw(ctx, w, h);
  t.update();
  t.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
  t.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
  t.gammaSpace = gamma;
  // Trilinear filtering alone turns the road into a grey smear 30 m ahead of the
  // car: the track ribbon's V coordinate is compressed 17x (1/17 per metre) so
  // the GPU picks a mip level that has already averaged the asphalt aggregate
  // away. Anisotropic filtering is what keeps the tarmac texture crisp all the
  // way to the horizon, and it is essentially free on every desktop GPU.
  t.anisotropicFilteringLevel = maxAnisotropy(scene);
  return t;
}

/** seeded random so every run builds the same textures */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/* ------------------------------------------------------------------ noise */
/** cheap value-noise fBm on a canvas, used to give every surface micro-variation */
function fbmCanvas(size: number, seed: number, octaves = 4): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const rnd = rng(seed);
  const field: number[] = [];
  for (let o = 0; o < octaves; o++) {
    const grid = 2 << o;                     // 2, 4, 8, 16 …
    const g: number[] = [];
    for (let i = 0; i < grid * grid; i++) g.push(rnd());
    field.push(grid);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * grid, fy = (y / size) * grid;
        const x0 = Math.floor(fx) % grid, y0 = Math.floor(fy) % grid;
        const x1 = (x0 + 1) % grid, y1 = (y0 + 1) % grid;
        const tx = fx - Math.floor(fx), ty = fy - Math.floor(fy);
        const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
        const a = g[y0 * grid + x0], b = g[y0 * grid + x1];
        const cc = g[y1 * grid + x0], d = g[y1 * grid + x1];
        const v = (a + (b - a) * sx) + ((cc + (d - cc) * sx) - (a + (b - a) * sx)) * sy;
        const idx = (y * size + x);
        if (o === 0) img.data[idx * 4 + 3] = 0; // reserve
        const prev = img.data[idx * 4];
        const add = (v * 255) / octaves;
        img.data[idx * 4] = Math.min(255, prev + add);
      }
    }
  }
  for (let i = 0; i < size * size; i++) {
    img.data[i * 4 + 1] = img.data[i * 4];
    img.data[i * 4 + 2] = img.data[i * 4];
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** height canvas -> tangent-space normal map */
function heightToNormal(height: HTMLCanvasElement, strength = 2.2): HTMLCanvasElement {
  const w = height.width, h = height.height;
  const src = height.getContext('2d')!.getImageData(0, 0, w, h).data;
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  const octx = out.getContext('2d')!;
  const dst = octx.createImageData(w, h);
  const at = (x: number, y: number) => {
    const xx = (x + w) % w, yy = (y + h) % h;
    return src[(yy * w + xx) * 4] / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nx = -dx, ny = -dy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const i = (y * w + x) * 4;
      dst.data[i] = ((nx / l) * 0.5 + 0.5) * 255;
      dst.data[i + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      dst.data[i + 2] = ((nz / l) * 0.5 + 0.5) * 255;
      dst.data[i + 3] = 255;
    }
  }
  octx.putImageData(dst, 0, 0);
  return out;
}

function canvasToTexture(c: HTMLCanvasElement, name: string, scene: BABYLON.Scene): BABYLON.DynamicTexture {
  const t = new BABYLON.DynamicTexture(name, c as unknown as HTMLCanvasElement, scene, true);
  t.update();
  t.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
  t.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
  return t;
}

/* --------------------------------------------------------------- asphalt */
export function asphaltSet(scene: BABYLON.Scene): PbrSet {
  const W = 1024, H = 1024;
  const rnd = rng(7001);
  const albedo = tex('asphaltAlbedo', W, H, scene, (ctx) => {
    ctx.fillStyle = '#22242a';
    ctx.fillRect(0, 0, W, H);
    // tar-aggregate speckle
    for (let i = 0; i < 150000; i++) {
      const v = 24 + rnd() * 58;
      ctx.fillStyle = `rgba(${v},${v},${v + 4},${0.35 + rnd() * 0.4})`;
      ctx.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 2, 1 + rnd() * 2);
    }
    // broad tonal blotches (oil, dust, sun-bleach)
    for (let i = 0; i < 26; i++) {
      const r = 90 + rnd() * 260;
      const g = ctx.createRadialGradient(rnd() * W, rnd() * H, 0, rnd() * W, rnd() * H, r);
      const dark = rnd() < 0.55;
      g.addColorStop(0, dark ? 'rgba(8,8,10,0.20)' : 'rgba(96,96,104,0.14)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    // repair patches (sharp-edged, darker, with seam lines)
    for (let i = 0; i < 16; i++) {
      const pw = 80 + rnd() * 230, ph = 50 + rnd() * 150;
      const x = rnd() * W, y = rnd() * H;
      ctx.fillStyle = `rgba(14,15,18,${0.45 + rnd() * 0.35})`;
      ctx.fillRect(x, y, pw, ph);
      ctx.strokeStyle = 'rgba(150,150,158,0.18)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, pw, ph);
      // crack running out of the patch
      ctx.strokeStyle = 'rgba(6,6,8,0.6)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      let cx = x + rnd() * pw, cy = y + ph;
      ctx.moveTo(cx, cy);
      for (let k = 0; k < 14; k++) { cx += (rnd() - 0.5) * 26; cy += 8 + rnd() * 16; ctx.lineTo(cx, cy); }
      ctx.stroke();
    }
    // long skid marks drifted along the racing line
    for (let i = 0; i < 46; i++) {
      const y = rnd() * H;
      const len = 120 + rnd() * 460;
      const x = rnd() * W;
      for (let s = 0; s < 3; s++) {
        ctx.strokeStyle = `rgba(6,6,7,${0.07 + rnd() * 0.16})`;
        ctx.lineWidth = 2 + rnd() * 7;
        ctx.beginPath();
        ctx.moveTo(x + s * 3, y + s * 2);
        ctx.bezierCurveTo(x + len * 0.3, y + (rnd() - 0.5) * 20, x + len * 0.7, y + (rnd() - 0.5) * 20, x + len, y + (rnd() - 0.5) * 14);
        ctx.stroke();
      }
    }
    // hairline cracks web
    for (let i = 0; i < 60; i++) {
      ctx.strokeStyle = `rgba(130,130,138,${0.05 + rnd() * 0.07})`;
      ctx.lineWidth = 1;
      let cx = rnd() * W, cy = rnd() * H;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let k = 0; k < 8; k++) { cx += (rnd() - 0.5) * 40; cy += (rnd() - 0.5) * 40; ctx.lineTo(cx, cy); }
      ctx.stroke();
    }
    // faint sun-bleach streaks
    for (let i = 0; i < 10; i++) {
      ctx.fillStyle = 'rgba(120,118,112,0.045)';
      ctx.fillRect(0, rnd() * H, W, 20 + rnd() * 60);
    }
  }, true);

  // height map for the normal pass
  const height = document.createElement('canvas');
  height.width = 512; height.height = 512;
  const hc = height.getContext('2d')!;
  hc.fillStyle = '#808080';
  hc.fillRect(0, 0, 512, 512);
  const hr = rng(7002);
  for (let i = 0; i < 42000; i++) {
    const v = 90 + hr() * 90;
    hc.fillStyle = `rgba(${v},${v},${v},0.5)`;
    hc.fillRect(hr() * 512, hr() * 512, 1 + hr() * 2, 1 + hr() * 2);
  }
  for (let i = 0; i < 12; i++) {
    const x = hr() * 512, y = hr() * 512;
    hc.strokeStyle = 'rgba(40,40,40,0.8)';
    hc.lineWidth = 1.2;
    hc.beginPath(); hc.moveTo(x, y);
    let cx = x, cy = y;
    for (let k = 0; k < 12; k++) { cx += (hr() - 0.5) * 30; cy += 10 + hr() * 20; hc.lineTo(cx, cy); }
    hc.stroke();
  }
  const bump = canvasToTexture(heightToNormal(height, 3.0), 'asphaltBump', scene);

  const rough = tex('asphaltRough', 512, 512, scene, (ctx) => {
    ctx.fillStyle = '#b4b4b4';   // 0.7 base
    ctx.fillRect(0, 0, 512, 512);
    const rr = rng(7003);
    for (let i = 0; i < 500 * 40; i++) {
      const v = 110 + rr() * 110;
      ctx.fillStyle = `rgba(${v},${v},${v},0.5)`;
      ctx.fillRect(rr() * 512, rr() * 512, 2, 2);
    }
    // polished race line = smoother (darker in roughness)
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.42, 'rgba(0,0,0,0.45)');
    g.addColorStop(0.58, 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
  });
  return { albedo, bump, rough };
}

/* --------------------------------------------------------------- concrete */
export function concreteSet(scene: BABYLON.Scene, seed = 11): PbrSet {
  const S = 512;
  const rnd = rng(seed);
  const albedo = tex(`concreteAlbedo${seed}`, S, S, scene, (ctx) => {
    ctx.fillStyle = '#8d8b86';
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 30000; i++) {
      const v = 110 + rnd() * 90;
      ctx.fillStyle = `rgba(${v},${v - 2},${v - 6},0.35)`;
      ctx.fillRect(rnd() * S, rnd() * S, 2, 2);
    }
    // water-stain drips
    for (let i = 0; i < 26; i++) {
      const x = rnd() * S;
      const g = ctx.createLinearGradient(x, 0, x, S * (0.4 + rnd() * 0.6));
      g.addColorStop(0, 'rgba(48,46,42,0.22)');
      g.addColorStop(1, 'rgba(48,46,42,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 4 + rnd() * 16, S);
    }
    // form-board seams
    ctx.strokeStyle = 'rgba(60,58,54,0.45)';
    ctx.lineWidth = 2;
    for (let y = 0; y < S; y += S / 4) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(S, y); ctx.stroke(); }
    for (let x = 0; x < S; x += S / 3) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, S); ctx.stroke(); }
    // chipped corners
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = `rgba(196,192,184,0.5)`;
      ctx.beginPath();
      ctx.arc(rnd() * S, rnd() * S, 1.5 + rnd() * 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }, true);
  const bump = canvasToTexture(heightToNormal(fbmCanvas(256, seed * 7, 4), 2.4), `concreteBump${seed}`, scene);
  const rough = tex(`concreteRough${seed}`, 256, 256, scene, (ctx) => {
    ctx.fillStyle = '#c8c8c8';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 9000; i++) {
      const v = 150 + rnd() * 80;
      ctx.fillStyle = `rgba(${v},${v},${v},0.4)`;
      ctx.fillRect(rnd() * 256, rnd() * 256, 3, 3);
    }
  });
  return { albedo, bump, rough };
}

/* ------------------------------------------------------------- painted wall */
export function paintedWallSet(scene: BABYLON.Scene, base: [number, number, number], seed = 23): PbrSet {
  const S = 512;
  const rnd = rng(seed);
  const c = base.map(v => Math.round(v * 255));
  const albedo = tex(`paintAlbedo${seed}`, S, S, scene, (ctx) => {
    ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
    ctx.fillRect(0, 0, S, S);
    // vertical streaks of grime + chips
    for (let i = 0; i < 50; i++) {
      const x = rnd() * S;
      ctx.fillStyle = `rgba(20,18,16,${0.03 + rnd() * 0.08})`;
      ctx.fillRect(x, 0, 2 + rnd() * 8, S);
    }
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = `rgba(210,205,196,${0.15 + rnd() * 0.35})`;
      ctx.beginPath();
      ctx.arc(rnd() * S, rnd() * S, 0.6 + rnd() * 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = `rgba(30,26,22,${0.06 + rnd() * 0.12})`;
      ctx.fillRect(rnd() * S, rnd() * S, 10 + rnd() * 70, 4 + rnd() * 22);
    }
  }, true);
  const bump = canvasToTexture(heightToNormal(fbmCanvas(256, seed * 13, 3), 1.6), `paintBump${seed}`, scene);
  const rough = tex(`paintRough${seed}`, 256, 256, scene, (ctx) => {
    ctx.fillStyle = '#9a9a9a';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 6000; i++) {
      const v = 110 + rnd() * 100;
      ctx.fillStyle = `rgba(${v},${v},${v},0.5)`;
      ctx.fillRect(rnd() * 256, rnd() * 256, 2, 2);
    }
  });
  return { albedo, bump, rough };
}

/* ------------------------------------------------------------------- glass */
export function glassSet(scene: BABYLON.Scene): PbrSet {
  const S = 512;
  const rnd = rng(71);
  const albedo = tex('glassAlbedo', S, S, scene, (ctx) => {
    ctx.fillStyle = '#10161f';
    ctx.fillRect(0, 0, S, S);
    // sky-tinted reflection streaks
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = `rgba(150,180,215,${0.03 + rnd() * 0.10})`;
      ctx.beginPath();
      ctx.ellipse(rnd() * S, rnd() * S, 20 + rnd() * 90, 6 + rnd() * 26, rnd() * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    // mullion / frame lines: a window grid
    ctx.strokeStyle = 'rgba(10,12,16,0.9)';
    ctx.lineWidth = 7;
    for (let x = 0; x <= S; x += S / 4) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, S); ctx.stroke(); }
    for (let y = 0; y <= S; y += S / 3) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(S, y); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(190,200,215,0.16)';
    ctx.lineWidth = 1.5;
    for (let x = 0; x <= S; x += S / 4) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, S); ctx.stroke(); }
    // a few warm interior lights
    for (let i = 0; i < 8; i++) {
      const x = Math.floor(rnd() * 4) * (S / 4) + 20, y = Math.floor(rnd() * 3) * (S / 3) + 20;
      ctx.fillStyle = `rgba(255,214,150,${0.25 + rnd() * 0.4})`;
      ctx.fillRect(x, y, 40 + rnd() * 60, 22 + rnd() * 40);
    }
  }, true);
  const bump = canvasToTexture(fbmCanvas(256, 72, 2), 'glassBump', scene);
  const rough = tex('glassRough', 256, 256, scene, (ctx) => {
    ctx.fillStyle = '#1e1e1e';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 3000; i++) {
      const v = 20 + rnd() * 60;
      ctx.fillStyle = `rgba(${v},${v},${v},0.4)`;
      ctx.fillRect(rnd() * 256, rnd() * 256, 2, 2);
    }
  });
  return { albedo, bump, rough };
}

/* ------------------------------------------------------------------- metal */
export function metalSet(scene: BABYLON.Scene, seed = 31): PbrSet {
  const S = 512;
  const rnd = rng(seed);
  const albedo = tex(`metalAlbedo${seed}`, S, S, scene, (ctx) => {
    ctx.fillStyle = '#585c63';
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 900; i++) {
      const v = 70 + rnd() * 60;
      ctx.strokeStyle = `rgba(${v},${v + 4},${v + 8},${0.10 + rnd() * 0.16})`;
      ctx.lineWidth = 0.6 + rnd() * 1.2;
      ctx.beginPath();
      const y = rnd() * S;
      ctx.moveTo(0, y); ctx.lineTo(S, y + (rnd() - 0.5) * 8);
      ctx.stroke();
    }
    // rust blooms
    for (let i = 0; i < 18; i++) {
      const g = ctx.createRadialGradient(rnd() * S, rnd() * S, 0, rnd() * S, rnd() * S, 20 + rnd() * 70);
      g.addColorStop(0, 'rgba(120,62,26,0.22)');
      g.addColorStop(1, 'rgba(120,62,26,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, S, S);
    }
  }, true);
  const bump = canvasToTexture(heightToNormal(fbmCanvas(256, seed * 5, 3), 1.2), `metalBump${seed}`, scene);
  const rough = tex(`metalRough${seed}`, S, S, scene, (ctx) => {
    ctx.fillStyle = '#8a8a8a';
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 5000; i++) {
      const v = 90 + rnd() * 110;
      ctx.fillStyle = `rgba(${v},${v},${v},0.5)`;
      ctx.fillRect(rnd() * S, rnd() * S, 3, 3);
    }
  });
  return { albedo, bump, rough };
}

/* -------------------------------------------------------------------- grass */
export function grassSet(scene: BABYLON.Scene): PbrSet {
  const S = 1024;
  const rnd = rng(909);
  const albedo = tex('grassAlbedo', S, S, scene, (ctx) => {
    ctx.fillStyle = '#3f5a2c';
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 90000; i++) {
      const g = 60 + rnd() * 110;
      ctx.strokeStyle = `rgba(${40 + rnd() * 50},${g},${26 + rnd() * 40},${0.28 + rnd() * 0.4})`;
      ctx.lineWidth = 1;
      const x = rnd() * S, y = rnd() * S;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rnd() - 0.5) * 5, y - 3 - rnd() * 7);
      ctx.stroke();
    }
    // mowing stripes + worn dirt
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(20,30,10,0.10)' : 'rgba(120,140,70,0.06)';
      ctx.fillRect(0, (i * S) / 8, S, S / 8);
    }
    for (let i = 0; i < 22; i++) {
      const g = ctx.createRadialGradient(rnd() * S, rnd() * S, 0, rnd() * S, rnd() * S, 40 + rnd() * 140);
      g.addColorStop(0, 'rgba(92,74,44,0.30)');
      g.addColorStop(1, 'rgba(92,74,44,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, S, S);
    }
  }, true);
  const bump = canvasToTexture(heightToNormal(fbmCanvas(256, 910, 4), 2.6), 'grassBump', scene);
  const rough = tex('grassRough', 256, 256, scene, (ctx) => {
    ctx.fillStyle = '#e0e0e0';
    ctx.fillRect(0, 0, 256, 256);
  });
  return { albedo, bump, rough };
}

/* ---------------------------------------------------------- material helper */
/** build a PBRMaterial from a generated set */
export function pbr(scene: BABYLON.Scene, name: string, set: PbrSet, opts: {
  metallic?: number;
  roughness?: number;
  bumpLevel?: number;
  uvScale?: number;
  emissive?: BABYLON.Color3;
  alpha?: number;
  clearCoat?: boolean;
} = {}): BABYLON.PBRMaterial {
  const m = new BABYLON.PBRMaterial(name, scene);
  m.albedoTexture = set.albedo;
  m.bumpTexture = set.bump;
  m.bumpTexture.level = opts.bumpLevel ?? 1;
  m.metallicTexture = set.rough;
  m.metallic = opts.metallic ?? 0;
  m.roughness = opts.roughness ?? 1;
  // ORM convention: green = roughness, blue = metallic (scalar used here),
  // red = AO. Our generated "rough" maps are grayscale so green is the value.
  m.useRoughnessFromMetallicTextureGreen = true;
  m.useRoughnessFromMetallicTextureAlpha = false;
  m.useMetallnessFromMetallicTextureBlue = false;
  m.useAmbientOcclusionFromMetallicTextureRed = false;
  m.useAlphaFromAlbedoTexture = false;
  m.environmentIntensity = 0.85;
  m.forceIrradianceInFragment = true;
  if (opts.emissive) { m.emissiveColor = opts.emissive; m.emissiveIntensity = 1; }
  if (opts.alpha !== undefined) { m.alpha = opts.alpha; m.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND; }
  if (opts.clearCoat) {
    m.clearCoat.isEnabled = true;
    m.clearCoat.intensity = 0.8;
    m.clearCoat.roughness = 0.06;
  }
  return m;
}

/** simple PBR material with no textures (grid rails, poles, trims) */
export function flatPbr(scene: BABYLON.Scene, name: string, color: [number, number, number], metallic = 0.5, roughness = 0.5): BABYLON.PBRMaterial {
  const m = new BABYLON.PBRMaterial(name, scene);
  m.albedoColor = new BABYLON.Color3(color[0], color[1], color[2]);
  m.metallic = metallic;
  m.roughness = roughness;
  m.environmentIntensity = 0.9;
  return m;
}
