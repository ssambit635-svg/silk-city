import * as BABYLON from '@babylonjs/core';

/*
 * Cinematic post-processing.
 *
 * Owns everything that happens after the scene renders:
 *   - DefaultRenderingPipeline: MSAA, FXAA, bloom, ACES tone mapping, vignette,
 *     film grain, chromatic aberration, depth of field
 *   - MotionBlurPostProcess (separate from the default pipeline in Babylon 7):
 *     camera-motion blur that fades in with speed so gameplay stays readable
 *   - quality presets (cinematic / ultra / high / balanced)
 */

export type QualityKey = 'cinematic' | 'ultra' | 'high' | 'balanced';

export interface QualityPreset {
  key: QualityKey;
  label: string;
  msaa: number;
  fxaa: boolean;
  ssao: boolean;
  ssaoRatio: number;
  shadowSize: number;
  motionBlurSamples: number;
  bloomScale: number;
  hardwareScaling: number;
  grain: number;
  chromatic: number;
  /** shadow-filter quality (false = hard, cheapest PCF) */
  softShadows: boolean;
  /** start with the camera motion-blur pass attached (the governor may drop it later) */
  motionBlur: boolean;
  /** IBL cubemap face size in px (sky reflections on paint and glass) */
  envSize: number;
}

export const QUALITY: Record<QualityKey, QualityPreset> = {
  cinematic: {
    key: 'cinematic', label: 'CINEMATIC', msaa: 8, fxaa: true, ssao: true, ssaoRatio: 1,
    shadowSize: 4096, motionBlurSamples: 16, bloomScale: 1, hardwareScaling: 1, grain: 0.14, chromatic: 0.55,
    softShadows: true, motionBlur: true, envSize: 256,
  },
  ultra: {
    key: 'ultra', label: 'ULTRA', msaa: 4, fxaa: true, ssao: true, ssaoRatio: 0.75,
    shadowSize: 2048, motionBlurSamples: 12, bloomScale: 0.85, hardwareScaling: 1, grain: 0.12, chromatic: 0.4,
    softShadows: true, motionBlur: true, envSize: 128,
  },
  high: {
    key: 'high', label: 'HIGH', msaa: 4, fxaa: true, ssao: true, ssaoRatio: 0.5,
    shadowSize: 2048, motionBlurSamples: 8, bloomScale: 0.7, hardwareScaling: 1, grain: 0.08, chromatic: 0.25,
    softShadows: true, motionBlur: true, envSize: 128,
  },
  balanced: {
    key: 'balanced', label: 'BALANCED', msaa: 2, fxaa: true, ssao: false, ssaoRatio: 0.5,
    shadowSize: 1024, motionBlurSamples: 4, bloomScale: 0.5, hardwareScaling: 1.15, grain: 0.05, chromatic: 0.1,
    softShadows: false, motionBlur: true, envSize: 64,
  },
};

export const QUALITY_ORDER: QualityKey[] = ['cinematic', 'ultra', 'high', 'balanced'];

export interface PostFxRefs {
  scene: BABYLON.Scene;
  camera: BABYLON.Camera;
  pipeline: BABYLON.DefaultRenderingPipeline;
  shadowGen: BABYLON.ShadowGenerator;
  /** the SSAO2 pipeline, so the preset's ssao / ssaoRatio can drive it */
  ssao?: BABYLON.SSAO2RenderingPipeline | null;
}

export class PostFx {
  private refs: PostFxRefs;
  private motion: BABYLON.MotionBlurPostProcess | null = null;
  private quality: QualityKey = 'high';
  private blurAmount = 0;
  private targetBlur = 0;
  private dofEnabled = false;
  private motionAttached = true;

  constructor(refs: PostFxRefs, quality: QualityKey = 'high') {
    this.refs = refs;
    // camera motion blur (Babylon calls it camera-based when isObjectBased is false)
    try {
      const m = new BABYLON.MotionBlurPostProcess('speedBlur', this.refs.scene, 1.0, this.refs.camera);
      m.isObjectBased = false;
      m.motionStrength = 0;
      m.motionBlurSamples = 8;
      this.motion = m;
    } catch (err) {
      console.warn('[horizon-x] motion blur unavailable:', err);
    }
    this.applyQuality(quality);
  }

  /** switch graphics preset — shadows, MSAA, SSAO ratio, bloom, grain */
  applyQuality(key: QualityKey) {
    const q = QUALITY[key];
    this.quality = key;
    const { pipeline, scene, shadowGen } = this.refs;
    const engine = scene.getEngine();

    // NOTE: once racing, the hardware scaling level is owned by the dynamic
    // resolution governor in Game (it drops the internal buffer on a slow machine
    // and raises it again on a fast one). Applying a preset resets that: the new
    // preset's baseline is the starting point and the ceiling, and Game re-seeds
    // its own copy of the level right after calling this.
    engine.setHardwareScalingLevel(q.hardwareScaling);
    try { pipeline.samples = q.msaa; } catch { /* */ }
    pipeline.fxaaEnabled = q.fxaa;
    pipeline.bloomScale = q.bloomScale;
    pipeline.bloomKernel = q.key === 'balanced' ? 48 : 64;
    pipeline.grainEnabled = q.grain > 0.01;
    pipeline.grain.intensity = q.grain;
    pipeline.grain.animated = true;
    pipeline.chromaticAberrationEnabled = q.chromatic > 0.01;
    pipeline.chromaticAberration.aberrationAmount = q.chromatic;
    pipeline.chromaticAberration.radialIntensity = 0.8;

    // ambient occlusion cost: SSAO2 re-renders the depth/normal buffers and
    // blurs them, which is one of the two heaviest passes in the frame. The
    // `ssao` / `ssaoRatio` fields used to be dead data — now they actually
    // scale the AO buffer (and BALANCED has no AO at all).
    const ssao = this.refs.ssao;
    if (ssao) {
      try {
        // only tune the AO pipeline here — Game.syncSsao() is the single owner
        // of attach/detach (it has to know about the showroom and the governor)
        ssao.totalStrength = q.ssao ? 0.85 : 0;
        (ssao as unknown as { ssaoRatio?: number }).ssaoRatio = q.ssaoRatio;
      } catch { /* */ }
    }

    // shadow map resolution + filter cost
    if (shadowGen) {
      try {
        const sg = shadowGen as unknown as {
          mapSize: { width: number; height: number };
          blurKernel?: number;
          blurScale?: number;
          useKernelBlur?: boolean;
          useBlurExponentialShadowMap?: boolean;
          usePoissonSampling?: boolean;
        };
        const size = q.shadowSize;
        sg.mapSize = { width: size, height: size };
        // Poissant/PCF soft filtering is the single most expensive part of the
        // shadow pass; the lowest preset trades the soft penumbra for a hard
        // shadow instead of keeping a 24-tap kernel for a 1024 map.
        sg.usePoissonSampling = !q.softShadows;
        if (!q.softShadows) {
          sg.useKernelBlur = false;
          sg.useBlurExponentialShadowMap = false;
          sg.blurKernel = 4;
          sg.blurScale = 1;
        }
        shadowGen.getShadowMap()?.resetRefreshCounter();
      } catch { /* */ }
    }
    if (this.motion) {
      this.motion.motionBlurSamples = q.motionBlurSamples;
      // a disabled-but-existing post process still costs a full-screen blit and
      // a render-target copy; fade it out and detach it from the camera instead.
      this.setMotionBlurEnabled(q.motionBlur);
    }
  }

  get currentQuality(): QualityKey {
    return this.quality;
  }

  /**
   * Attach / detach the camera motion-blur pass from the camera. A detached
   * post process is skipped by Babylon's render pipeline entirely, whereas an
   * attached one with motionStrength = 0 still pays for the copy + blit.
   */
  /**
   * Public escape hatch for the resolution governor when frames are still slow.
   * Returns true only if it actually changed something, so the governor's
   * "shed one thing per window" chain can keep falling through to the next step.
   */
  disableMotionBlur(): boolean {
    return this.setMotionBlurEnabled(false);
  }

  private setMotionBlurEnabled(on: boolean): boolean {
    if (!this.motion || on === this.motionAttached) return false;
    this.motionAttached = on;
    try {
      const cam = this.refs.camera;
      if (on) cam.attachPostProcess(this.motion);
      else cam.detachPostProcess(this.motion);
    } catch { /* */ }
    if (!on) this.motion.motionStrength = 0;
    return true;
  }

  /** depth of field for photo mode / replays (off during racing) */
  setDof(on: boolean, focusDistance = 6, fStop = 2.0) {
    const { pipeline } = this.refs;
    this.dofEnabled = on;
    pipeline.depthOfFieldEnabled = on;
    if (!on) return;
    pipeline.depthOfFieldBlurLevel = BABYLON.DepthOfFieldEffectBlurLevel.Medium;
    pipeline.depthOfField.focusDistance = focusDistance * 1000; // mm
    pipeline.depthOfField.fStop = fStop;
    pipeline.depthOfField.focalLength = 60;
    pipeline.depthOfField.lensSize = 60;
  }

  get hasDof(): boolean { return this.dofEnabled; }

  /**
   * @param speed01 0..1 normalised speed
   * @param boosting 0..1 nitro strength
   * @param cinematic true in photo/replay so blur is stronger
   */
  update(dt: number, speed01: number, boosting: number, cinematic: boolean) {
    if (!this.motion || !this.motionAttached) return;
    // IMPORTANT: Babylon's camera motion blur is velocity based — it multiplies
    // the view matrix delta by motionStrength, so a low frame rate (large dt)
    // produces a smear across the whole frame. Keep the ceiling low and clamp
    // dt so a stutter can never turn the frame into a streak.
    const step = Math.min(dt, 1 / 30);
    // subtle in gameplay: only really ramps above ~60% speed plus a nitro kick
    const base = Math.max(0, speed01 - 0.55) * (cinematic ? 0.9 : 0.35);
    this.targetBlur = Math.min(0.45, base + boosting * 0.22);
    this.blurAmount += (this.targetBlur - this.blurAmount) * Math.min(1, step * 5);
    this.motion.motionStrength = this.blurAmount;
  }

  /** exposure adaptation: a short dip when the camera moves into bright light */
  setAdaptiveExposure(target: number) {
    const ip = this.refs.pipeline.imageProcessing;
    ip.exposure = BABYLON.Scalar.Lerp(ip.exposure, target, 0.06);
  }
}
