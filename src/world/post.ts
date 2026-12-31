import * as THREE from 'three';
import { Look, type KitCheckResult, type KitSun } from '../render/kit/look.js';
import { CONFIG } from '../config';

/*
 * Renderer post chain = the realism kit's Look pass (contact AO, volumetric
 * height fog + light shafts, bloom, sun flare, AgX film out). This replaces
 * the previous hand-rolled grade/bloom EffectComposer chain.
 *
 * - Antialiasing comes from the Look render target's MSAA samples (the canvas
 *   renderer itself is created with antialias:false in Game).
 * - Pixel ratio: desktop cap 2, mobile cap 1.5 (kit spec).
 * - The lamp (kit sun) arrives asynchronously once the sky HDR loads; the
 *   adapter binds it on the first frame it exists (fog colour ring included).
 * - Cost is timed per frame (EMA) and shown in the debug overlay as POST ms.
 * - look.check(player) runs once after the first rendered frame; the result
 *   is logged to the console and exposed as window.__lookCheck for QA.
 */

export function isLowEndDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const coarse =
    typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
  const smallScreen =
    coarse && typeof screen !== 'undefined' && Math.min(screen.width, screen.height) < 760;
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 3 || smallScreen;
}

export interface LookQualityOpts {
  pixelRatio: number;
  lookSteps: number;
  bloomScale: number;
}

export class LookPost {
  /** EMA of Look cost in ms (0 when disabled). */
  costMs = 0;
  /** Last look.check() result (also on window.__lookCheck). */
  lastCheck: KitCheckResult | null = null;
  private look: Look | null = null;
  private checked = false;
  private pixelRatio: number;
  private bloomScale = 1;
  private bloomW = -1;
  private bloomH = -1;
  private readonly tmpSize = new THREE.Vector2();

  constructor(
    private renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
    private getLamp: () => KitSun | null,
    quality?: LookQualityOpts,
  ) {
    const lowEnd = isLowEndDevice();
    this.pixelRatio = Math.min(
      window.devicePixelRatio || 1,
      quality?.pixelRatio ?? (lowEnd ? CONFIG.render.mobilePixelRatioMax : CONFIG.render.pixelRatioMax),
    );
    if (quality) this.bloomScale = quality.bloomScale;
    this.renderer.setPixelRatio(this.pixelRatio);
    if (CONFIG.look.enabled) {
      this.look = new Look(renderer, scene, camera, {
        lamp: getLamp() ?? undefined,
        exposure: CONFIG.look.exposure,
        contrast: CONFIG.look.contrast,
        saturation: CONFIG.look.saturation,
        bloom: CONFIG.look.bloom,
        flare: CONFIG.look.flare,
        fog: CONFIG.look.fog,
        fogTop: CONFIG.look.fogTop,
        fogColor: CONFIG.look.fogColor,
        steps: quality?.lookSteps ?? CONFIG.look.steps,
        ao: CONFIG.look.ao,
        aoSize: CONFIG.look.aoSize,
        vignette: CONFIG.look.vignette,
        grain: CONFIG.look.grain,
        warm: CONFIG.look.warm,
      });
    }
  }

  /**
   * Applies a quality preset live: pixel ratio (Look targets resize via
   * size()), volumetric shaft steps (the kit bakes STEPS as a shader define
   * on its raymarch material — mutate + needsUpdate recompiles it), and
   * bloom resolution scale (enforced per frame in render()).
   */
  applyQuality(p: LookQualityOpts) {
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, p.pixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.bloomScale = p.bloomScale;
    this.bloomW = -1;
    this.bloomH = -1;
    if (this.look) {
      const look = this.look as unknown as {
        o: Record<string, unknown>;
        mHalf?: THREE.ShaderMaterial;
      };
      look.o.steps = p.lookSteps;
      if (look.mHalf?.defines) {
        look.mHalf.defines.STEPS = p.lookSteps;
        look.mHalf.needsUpdate = true;
      }
    }
  }

  get active() {
    return this.look !== null;
  }

  get bloomEnabled() {
    return this.look !== null && CONFIG.look.bloom > 0;
  }

  resize(width: number, height: number) {
    this.renderer.setSize(width, height, false);
    // Look reads the drawing-buffer size itself every frame (size()).
  }

  render(scene: THREE.Scene, camera: THREE.Camera, hero?: THREE.Object3D) {
    if (!this.look) {
      this.renderer.render(scene, camera);
      return;
    }
    const lamp = this.getLamp();
    if (lamp && this.look.o.lamp !== lamp) {
      this.look.o.lamp = lamp;
      this.look.o.ring = lamp.ring;
    }
    // Bloom resolution scale: Look.size() resets bloom to the full drawing
    // buffer on resize (but early-returns when unchanged), so re-apply the
    // scaled size whenever the target size actually changes.
    if (this.bloomScale < 1) {
      const db = this.renderer.getDrawingBufferSize(this.tmpSize);
      const bw = Math.max(2, Math.round(db.x * this.bloomScale));
      const bh = Math.max(2, Math.round(db.y * this.bloomScale));
      if (bw !== this.bloomW || bh !== this.bloomH) {
        (this.look.bloom as unknown as { setSize: (w: number, h: number) => void }).setSize(bw, bh);
        this.bloomW = bw;
        this.bloomH = bh;
      }
    } else if (this.bloomW !== -1) {
      const db = this.renderer.getDrawingBufferSize(this.tmpSize);
      (this.look.bloom as unknown as { setSize: (w: number, h: number) => void }).setSize(db.x, db.y);
      this.bloomW = -1;
      this.bloomH = -1;
    }
    const t0 = performance.now();
    // Accumulate draw calls across the Look's internal passes for the overlay.
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.look.render();
    this.renderer.info.autoReset = true;
    const ms = performance.now() - t0;
    this.costMs += (ms - this.costMs) * 0.08;

    if (!this.checked && hero) {
      this.checked = true;
      try {
        this.lastCheck = this.look.check(hero, { person: true });
        (window as unknown as { __lookCheck?: KitCheckResult }).__lookCheck = this.lastCheck;
        console.info('[look.check]', JSON.stringify(this.lastCheck));
      } catch (err) {
        console.warn('[look.check] failed:', err);
      }
    }
  }
}
