import * as THREE from 'three';

/*
 * Procedural canvas textures — zero external assets, nothing to 404.
 * Headless (no document) returns null; materials then fall back to flat
 * colours so logic tests can build the whole map in node.
 */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Ctx = CanvasRenderingContext2D;

function make(
  size: number,
  draw: (g: Ctx, s: number, rnd: () => number) => void,
  seed: number,
): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  if (!g) return null;
  draw(g, size, mulberry32(seed));
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function speckle(g: Ctx, s: number, rnd: () => number, n: number, cols: string[], aMax = 0.16) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = cols[(rnd() * cols.length) | 0];
    g.globalAlpha = 0.04 + rnd() * aMax;
    const r = 1 + rnd() * 3;
    g.fillRect(rnd() * s, rnd() * s, r, r);
  }
  g.globalAlpha = 1;
}

/** Large stone slabs for the courtyard floor. */
export function pavingTexture(): THREE.Texture | null {
  return make(512, (g, s, rnd) => {
    g.fillStyle = '#6f6a61';
    g.fillRect(0, 0, s, s);
    const cell = s / 4;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const v = 96 + ((rnd() * 40) | 0);
        g.fillStyle = `rgb(${v + 6},${v},${v - 10})`;
        g.fillRect(x * cell + 3, y * cell + 3, cell - 6, cell - 6);
        // worn sheen blotches
        for (let i = 0; i < 7; i++) {
          g.fillStyle = rnd() < 0.5 ? '#7d776c' : '#5f5a52';
          g.globalAlpha = 0.16;
          g.beginPath();
          g.ellipse(x * cell + rnd() * cell, y * cell + rnd() * cell, 8 + rnd() * 26, 5 + rnd() * 14, rnd() * 3, 0, 7);
          g.fill();
        }
        g.globalAlpha = 1;
      }
    }
    g.strokeStyle = 'rgba(28,24,20,0.85)';
    g.lineWidth = 5;
    for (let i = 0; i <= 4; i++) {
      g.beginPath(); g.moveTo(i * cell, 0); g.lineTo(i * cell, s); g.stroke();
      g.beginPath(); g.moveTo(0, i * cell); g.lineTo(s, i * cell); g.stroke();
    }
    // moss creeping into joints
    g.strokeStyle = 'rgba(90,110,62,0.5)';
    g.lineWidth = 3;
    for (let i = 0; i < 22; i++) {
      const x = ((rnd() * 4) | 0) * cell, y = rnd() * s;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 14 + rnd() * 30); g.stroke();
    }
    speckle(g, s, rnd, 2600, ['#4c4740', '#8a857a', '#3d3a34']);
  }, 11);
}

/** Packed earth for outside the walls / under structures. */
export function earthTexture(): THREE.Texture | null {
  return make(256, (g, s, rnd) => {
    g.fillStyle = '#54432f';
    g.fillRect(0, 0, s, s);
    speckle(g, s, rnd, 3200, ['#6b563c', '#41321f', '#7d6a4c', '#33281a'], 0.22);
    for (let i = 0; i < 160; i++) {
      g.fillStyle = '#8a8064';
      g.globalAlpha = 0.5;
      g.fillRect(rnd() * s, rnd() * s, 2, 2);
    }
    g.globalAlpha = 1;
  }, 23);
}

/** Warm plaster (walls of shrine hall / perimeter). */
export function plasterTexture(): THREE.Texture | null {
  return make(256, (g, s, rnd) => {
    g.fillStyle = '#c9b48d';
    g.fillRect(0, 0, s, s);
    // streaks running down
    for (let i = 0; i < 90; i++) {
      g.fillStyle = rnd() < 0.5 ? '#b39a72' : '#d8c5a2';
      g.globalAlpha = 0.10 + rnd() * 0.14;
      const x = rnd() * s;
      g.fillRect(x, rnd() * s * 0.4, 1 + rnd() * 3, 30 + rnd() * 120);
    }
    g.globalAlpha = 1;
    speckle(g, s, rnd, 1500, ['#a68c62', '#e2d2ae'], 0.12);
    // grime at the base
    const grad = g.createLinearGradient(0, s * 0.75, 0, s);
    grad.addColorStop(0, 'rgba(90,70,45,0)');
    grad.addColorStop(1, 'rgba(90,70,45,0.45)');
    g.fillStyle = grad;
    g.fillRect(0, s * 0.75, s, s * 0.25);
  }, 37);
}

/** Dark weathered wood planks (pillars, beams, gates). */
export function woodTexture(): THREE.Texture | null {
  return make(256, (g, s, rnd) => {
    g.fillStyle = '#5a4130';
    g.fillRect(0, 0, s, s);
    const pw = s / 4;
    for (let p = 0; p < 4; p++) {
      const v = 74 + ((rnd() * 40) | 0);
      g.fillStyle = `rgb(${v + 18},${v - 2},${v - 24})`;
      g.fillRect(p * pw + 2, 0, pw - 4, s);
      // grain lines
      for (let i = 0; i < 26; i++) {
        g.strokeStyle = rnd() < 0.5 ? 'rgba(30,20,12,0.35)' : 'rgba(160,120,80,0.25)';
        g.lineWidth = 1;
        const x = p * pw + 4 + rnd() * (pw - 8);
        g.beginPath();
        g.moveTo(x, 0);
        g.bezierCurveTo(x + (rnd() - 0.5) * 6, s * 0.33, x + (rnd() - 0.5) * 6, s * 0.66, x + (rnd() - 0.5) * 4, s);
        g.stroke();
      }
      // knot
      if (rnd() < 0.6) {
        const kx = p * pw + pw * (0.3 + rnd() * 0.4), ky = rnd() * s;
        g.fillStyle = 'rgba(35,22,12,0.8)';
        g.beginPath(); g.ellipse(kx, ky, 4, 6, 0, 0, 7); g.fill();
      }
    }
    speckle(g, s, rnd, 700, ['#3a2a1a', '#7a5a3c'], 0.15);
  }, 53);
}

/** Dark kawara roof tiles (rows of arcs). */
export function tileTexture(): THREE.Texture | null {
  return make(256, (g, s, rnd) => {
    g.fillStyle = '#3f3b3a';
    g.fillRect(0, 0, s, s);
    const tw = s / 8, th = s / 8;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const v = 52 + ((rnd() * 30) | 0);
        g.fillStyle = `rgb(${v + 6},${v + 2},${v - 2})`;
        g.fillRect(x * tw + 1, y * th + 1, tw - 2, th - 2);
        g.fillStyle = 'rgba(255,230,200,0.10)';
        g.fillRect(x * tw + 2, y * th + 2, tw - 4, 3);
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.fillRect(x * tw + 2, (y + 1) * th - 5, tw - 4, 3);
      }
    }
    speckle(g, s, rnd, 900, ['#2c2928', '#5c564f'], 0.18);
  }, 71);
}

/** Soft radial sprite (muzzle flash / glow). */
export function glowTexture(): THREE.Texture | null {
  return make(128, (g, s) => {
    const grad = g.createRadialGradient(s / 2, s / 2, 2, s / 2, s / 2, s / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, s, s);
  }, 97);
}
