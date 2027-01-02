import * as BABYLON from '@babylonjs/core';
import type { Track } from './Track';

/*
 * Live track minimap drawn on a 2D canvas: the circuit outline, the player dot
 * (with heading) and every rival. Pure canvas 2D — cheap and readable.
 */

export class Minimap {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private track: Track;
  private offscreen: HTMLCanvasElement;
  private scale = 1;
  private offX = 0;
  private offZ = 0;

  constructor(id: string, track: Track) {
    this.track = track;
    const el = document.getElementById(id);
    if (!el || !(el instanceof HTMLCanvasElement)) throw new Error(`missing canvas #${id}`);
    this.canvas = el;
    this.ctx = el.getContext('2d')!;

    // pre-render the circuit outline once
    const samples = track.samples;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const s of samples) {
      minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
      minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z);
    }
    const pad = 12;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const sc = Math.min((w - pad * 2) / (maxX - minX), (h - pad * 2) / (maxZ - minZ));
    this.scale = sc;
    this.offX = pad - minX * sc + ((w - pad * 2) - (maxX - minX) * sc) / 2;
    this.offZ = pad - minZ * sc + ((h - pad * 2) - (maxZ - minZ) * sc) / 2;

    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d')!;
    octx.clearRect(0, 0, w, h);
    // dark plate
    octx.fillStyle = 'rgba(8,10,18,0.55)';
    roundRect(octx, 0, 0, w, h, 10);
    octx.fill();
    // track ribbon
    octx.beginPath();
    samples.forEach((s, i) => {
      const x = this.px(s.x);
      const z = this.pz(s.z);
      if (i === 0) octx.moveTo(x, z);
      else octx.lineTo(x, z);
    });
    octx.closePath();
    octx.strokeStyle = 'rgba(210,214,226,0.9)';
    octx.lineWidth = 4.5;
    octx.lineJoin = 'round';
    octx.stroke();
    octx.strokeStyle = 'rgba(60,64,78,0.9)';
    octx.lineWidth = 2;
    octx.stroke();
    // start/finish tick
    const s0 = samples[0];
    const x0 = this.px(s0.x);
    const z0 = this.pz(s0.z);
    const nx = s0.nx;
    const nz = s0.nz;
    octx.strokeStyle = '#ffd75e';
    octx.lineWidth = 2;
    octx.beginPath();
    octx.moveTo(x0 + nx * 6, z0 + nz * 6);
    octx.lineTo(x0 - nx * 6, z0 - nz * 6);
    octx.stroke();
    this.offscreen = off;
  }

  private px(x: number): number { return x * this.scale + this.offX; }
  private pz(z: number): number { return z * this.scale + this.offZ; }

  update(player: { x: number; z: number; yaw: number }, rivals: { x: number; z: number; color: [number, number, number] }[]) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(this.offscreen, 0, 0);

    for (const r of rivals) {
      ctx.beginPath();
      ctx.arc(this.px(r.x), this.pz(r.z), 3.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgb(${Math.round(r.color[0] * 255)},${Math.round(r.color[1] * 255)},${Math.round(r.color[2] * 255)})`;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    // player: arrow showing heading
    const x = this.px(player.x);
    const z = this.pz(player.z);
    const a = player.yaw;
    ctx.save();
    ctx.translate(x, z);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(0, -6.5);
    ctx.lineTo(4.6, 5);
    ctx.lineTo(0, 2.6);
    ctx.lineTo(-4.6, 5);
    ctx.closePath();
    ctx.fillStyle = '#ffd75e';
    ctx.fill();
    ctx.strokeStyle = '#1a1206';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }

  dispose() { /* canvas is owned by the DOM */ }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

void BABYLON;
