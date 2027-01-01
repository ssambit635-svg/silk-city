import * as BABYLON from '@babylonjs/core';

/*
 * Water on a car.
 *
 * Two separate systems, both driven by a 0..1 "wetness" value that comes from
 * the weather preset:
 *   - a beading layer that slides down the glass (droplets that merge, gain
 *     mass and streak downwards — the classic rain-on-windscreen look)
 *   - a static bead sheen over the painted panels, so the body catches
 *     highlights the way a wet car does
 *
 * The maps are DynamicTextures repainted at ~20 Hz, which is cheap and needs
 * no shaders of our own.
 */

export class CarRain {
  private glassTex: BABYLON.DynamicTexture;
  private coatTex: BABYLON.DynamicTexture;
  private glassCtx: CanvasRenderingContext2D;
  private coatCtx: CanvasRenderingContext2D;
  private drops: { x: number; y: number; r: number; v: number; life: number }[] = [];
  private acc = 0;
  private wet = 0;
  private targetWet = 0;
  private glassMat: BABYLON.PBRMaterial | null = null;
  private coatMat: BABYLON.PBRMaterial | null = null;
  private W = 512;
  private H = 512;

  constructor(scene: BABYLON.Scene, glassMat: BABYLON.PBRMaterial | null, coatMat: BABYLON.PBRMaterial | null) {
    this.glassMat = glassMat;
    this.coatMat = coatMat;

    this.glassTex = new BABYLON.DynamicTexture('carRainGlass', { width: this.W, height: this.H }, scene, true);
    this.glassCtx = this.glassTex.getContext() as unknown as CanvasRenderingContext2D;
    this.glassTex.hasAlpha = true;
    this.glassTex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    this.glassTex.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;

    this.coatTex = new BABYLON.DynamicTexture('carRainCoat', { width: 256, height: 256 }, scene, true);
    this.coatCtx = this.coatTex.getContext() as unknown as CanvasRenderingContext2D;
    this.coatTex.hasAlpha = true;

    this.paintClear();
    // the rain sheet rides on the glass as an alpha-blended overlay in the
    // clear-coat bump slot: beads break the mirror reflection up
    if (this.glassMat) {
      this.glassMat.clearCoat.isEnabled = true;
      this.glassMat.clearCoat.bumpTexture = this.glassTex;
      this.glassMat.clearCoat.bumpTexture.level = 0.0;
    }
    if (this.coatMat) {
      this.coatMat.clearCoat.bumpTexture = this.coatTex;
      this.coatMat.clearCoat.bumpTexture.level = 0.0;
    }
  }

  setWetness(w: number) {
    this.targetWet = Math.max(0, Math.min(1, w));
  }

  update(dt: number) {
    // ease toward the weather target
    this.wet += (this.targetWet - this.wet) * Math.min(1, dt * 2.5);
    const wet = this.wet;

    if (this.glassMat) this.glassMat.clearCoat.bumpTexture!.level = wet * 0.55;
    if (this.coatMat) this.coatMat.clearCoat.bumpTexture!.level = wet * 0.28;

    if (wet < 0.02) {
      if (this.drops.length) this.drops.length = 0;
      return;
    }

    // spawn beads
    this.acc += dt * (6 + wet * 30);
    while (this.acc > 1) {
      this.acc -= 1;
      this.drops.push({
        x: Math.random() * this.W,
        y: Math.random() * this.H * 0.6,
        r: 2 + Math.random() * 5,
        v: 8 + Math.random() * 26,
        life: 0,
      });
    }

    // update + repaint at ~20 Hz
    const c = this.glassCtx;
    c.clearRect(0, 0, this.W, this.H);
    c.fillStyle = `rgba(190,215,255,${0.05 + wet * 0.10})`;
    c.fillRect(0, 0, this.W, this.H);
    let alive = 0;
    for (const d of this.drops) {
      d.life += dt;
      d.r += dt * 0.35;
      d.y += d.v * dt * (0.6 + d.r * 0.12);
      d.x -= dt * 2.2 * (1 + d.r * 0.1);
      if (d.y > this.H + 12) continue;
      this.drops[alive++] = d;
      // bead body
      c.beginPath();
      c.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      c.fillStyle = 'rgba(210,230,255,0.35)';
      c.fill();
      // highlight
      c.beginPath();
      c.arc(d.x - d.r * 0.3, d.y - d.r * 0.3, d.r * 0.35, 0, Math.PI * 2);
      c.fillStyle = 'rgba(255,255,255,0.75)';
      c.fill();
      // trailing streak
      c.strokeStyle = `rgba(200,225,255,${0.12 + Math.min(0.35, d.v * 0.01)})`;
      c.lineWidth = d.r * 0.7;
      c.beginPath();
      c.moveTo(d.x + d.r * 0.15, d.y);
      c.lineTo(d.x + d.r * 0.35, d.y - d.r * 2.2);
      c.stroke();
    }
    this.drops.length = alive;
    this.glassTex.update();
    this.glassTex.hasAlpha = true;

    // coat beads (sparser, on the paint)
    const cc = this.coatCtx;
    cc.clearRect(0, 0, 256, 256);
    if (wet > 0.15) {
      const n = Math.floor((wet - 0.15) * 130);
      for (let i = 0; i < n; i++) {
        const x = (i * 97.13) % 256;
        const y = (i * 53.71 + Math.sin(i) * 30) % 256;
        const r = 1.4 + ((i * 7) % 5) * 0.55;
        cc.beginPath();
        cc.arc(x, y, r, 0, Math.PI * 2);
        cc.fillStyle = 'rgba(200,220,255,0.55)';
        cc.fill();
      }
      this.coatTex.update();
      this.coatTex.hasAlpha = true;
    }
  }

  private paintClear() {
    this.glassCtx.clearRect(0, 0, this.W, this.H);
    this.glassTex.update();
    this.coatCtx.clearRect(0, 0, 256, 256);
    this.coatTex.update();
  }

  dispose() {
    this.glassTex.dispose();
    this.coatTex.dispose();
  }
}
