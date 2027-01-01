import * as BABYLON from '@babylonjs/core';

/*
 * Procedural sky environment map.
 *
 * PBR materials (the Corvette paint, chrome, glass) only look metallic when the
 * scene has an environment texture to reflect. We generate a matching equirect
 * sunset panorama on a canvas, convert it to a cubemap with Babylon's own
 * panorama tool and use it as `scene.environmentTexture` — no external HDR file
 * needed, so the game stays self-contained.
 */

/** paint the same sunset our sky shader draws, as an equirectangular panorama */
function drawSkyPanorama(scene: BABYLON.Scene, sunDir: BABYLON.Vector3): HTMLCanvasElement {
  const W = 1024;
  const H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // vertical gradient: deep blue zenith → magenta → orange horizon → dark ground
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0.0, '#0d1a3a');
  g.addColorStop(0.28, '#3b3a63');
  g.addColorStop(0.44, '#a35a63');
  g.addColorStop(0.5, '#ff8a3c');
  g.addColorStop(0.54, '#8a5a48');
  g.addColorStop(0.62, '#3a2e28');
  g.addColorStop(1.0, '#171412');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // sun glow near the horizon (equirect: x maps to longitude, y to latitude)
  const sunU = ((Math.atan2(sunDir.x, sunDir.z) / (Math.PI * 2)) + 0.5) * W;
  const sunV = (0.5 - Math.asin(Math.max(-1, Math.min(1, sunDir.y))) / Math.PI) * H;
  const glow = ctx.createRadialGradient(sunU, sunV, 0, sunU, sunV, 260);
  glow.addColorStop(0, 'rgba(255,236,190,1)');
  glow.addColorStop(0.08, 'rgba(255,196,110,0.95)');
  glow.addColorStop(0.3, 'rgba(255,130,60,0.35)');
  glow.addColorStop(1, 'rgba(255,110,40,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  // wrap the glow on the other edge
  ctx.save();
  ctx.translate(sunU > W / 2 ? -W : W, 0);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // a few warm cloud streaks
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * W;
    const y = H * (0.36 + Math.random() * 0.14);
    const w = 60 + Math.random() * 220;
    const h = 6 + Math.random() * 14;
    ctx.fillStyle = `rgba(255,${140 + Math.random() * 60},${90 + Math.random() * 50},${0.06 + Math.random() * 0.14})`;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  void scene;
  return canvas;
}

/**
 * Build the cubemap and install it as the scene environment.
 * Returns the texture, or null if the engine cannot do raw cube textures.
 */
export function buildEnvironment(scene: BABYLON.Scene, sunDir: BABYLON.Vector3, size = 128): BABYLON.BaseTexture | null {
  try {
    const engine = scene.getEngine();
    const canvas = drawSkyPanorama(scene, sunDir);
    const ctx = canvas.getContext('2d')!;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    // linear float RGB buffer (panorama converter wants 3 channels, 0..1)
    const px = canvas.width * canvas.height;
    const data = new Float32Array(px * 3);
    for (let i = 0; i < px; i++) {
      data[i * 3] = img.data[i * 4] / 255;
      data[i * 3 + 1] = img.data[i * 4 + 1] / 255;
      data[i * 3 + 2] = img.data[i * 4 + 2] / 255;
    }

    const cube = BABYLON.PanoramaToCubeMapTools.ConvertPanoramaToCubemap(data, canvas.width, canvas.height, size, false);
    const faces = [cube.right, cube.left, cube.up, cube.down, cube.front, cube.back].filter(Boolean) as ArrayBufferView[];
    if (faces.length !== 6) return null;

    // convert the float panorama faces into 8-bit RGBA faces (RGBA stays
    // mip-map friendly on every WebGL version)
    const n = size * size;
    const bytes: Uint8Array[] = [];
    for (const f of faces) {
      const src = f as Float32Array;
      const out = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) {
        out[i * 4] = Math.max(0, Math.min(255, Math.round((src[i * 3] ?? 0) * 255)));
        out[i * 4 + 1] = Math.max(0, Math.min(255, Math.round((src[i * 3 + 1] ?? 0) * 255)));
        out[i * 4 + 2] = Math.max(0, Math.min(255, Math.round((src[i * 3 + 2] ?? 0) * 255)));
        out[i * 4 + 3] = 255;
      }
      bytes.push(out);
    }
    const cubeTex = new BABYLON.RawCubeTexture(
      scene,
      bytes as unknown as ArrayBufferView[],
      size,
      BABYLON.Engine.TEXTUREFORMAT_RGBA,
      BABYLON.Engine.TEXTURETYPE_UNSIGNED_BYTE,
      true,
      false,
      BABYLON.Texture.TRILINEAR_SAMPLINGMODE,
    );
    cubeTex.name = 'sunsetEnv';
    cubeTex.gammaSpace = true; // canvas colours are sRGB
    scene.environmentTexture = cubeTex;
    scene.environmentIntensity = 0.95;
    void engine;
    return cubeTex;
  } catch (err) {
    console.warn('[horizon-x] environment map unavailable:', err);
    return null;
  }
}
