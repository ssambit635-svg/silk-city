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
}

export const QUALITY: Record<QualityKey, QualityPreset> = {
  cinematic: {
    key: 'cinematic', label: 'CINEMATIC', msaa: 8, fxaa: true, ssao: true, ssaoRatio: 1,
    shadowSize: 4096, motionBlurSamples: 16, bloomScale: 1, hardwareScaling: 1, grain: 0.14, chromatic: 0.55,
  },
  ultra: {
    key: 'ultra', label: 'ULTRA', msaa: 4, fxaa: true, ssao: true, ssaoRatio: 0.75,
    shadowSize: 2048, motionBlurSamples: 12, bloomScale: 0.85, hardwareScaling: 1, grain: 0.12, chromatic: 0.4,
  },
  high: {
    key: 'high', label: 'HIGH', msaa: 4, fxaa: true, ssao: true, ssaoRatio: 0.5,
    shadowSize: 2048, motionBlurSamples: 8, bloomScale: 0.7, hardwareScaling: 1, grain: 0.08, chromatic: 0.25,
  },
  balanced: {
    key: 'balanced', label: 'BALANCED', msaa: 2, fxaa: true, ssao: false, ssaoRatio: 0.5,
    shadowSize: 1024, motionBlurSamples: 4, bloomScale: 0.5, hardwareScaling: 1.15, grain: 0.05, chromatic: 0.1,
  },
};

export const QUALITY_ORDER: QualityKey[] = ['cinematic', 'ultra', 'high', 'balanced'];

export interface PostFxRefs {
  scene: BABYLON.Scene;
  camera: BABYLON.Camera;
  pipeline: BABYLON.DefaultRenderingPipeline;
  shadowGen: BABYLON.ShadowGenerator;
}

export class PostFx {
  private refs: PostFxRefs;
  private motion: BABYLON.MotionBlurPostProcess | null = null;
  private quality: QualityKey = 'high';
  private blurAmount = 0;
  private targetBlur = 0;
  private dofEnabled = false;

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

    // shadow map resolution
    if (shadowGen) {
      try {
        const size = q.shadowSize;
        (shadowGen as unknown as { mapSize: { width: number; height: number } }).mapSize = { width: size, height: size };
        shadowGen.getShadowMap()?.resetRefreshCounter();
      } catch { /* */ }
    }
    if (this.motion) this.motion.motionBlurSamples = q.motionBlurSamples;
  }

  get currentQuality(): QualityKey {
    return this.quality;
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
    if (!this.motion) return;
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
