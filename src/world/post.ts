import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { CONFIG } from '../config';

/*
 * Cinematic post chain: RenderPass → subtle UnrealBloom → colour grade → OutputPass.
 * The grade shader (linear HDR, before OutputPass does ACES + sRGB) adds warm
 * highlights, a whisper of teal in the shadows, gentle contrast/saturation and
 * a soft vignette. Everything is switchable from CONFIG.post; `enabled:false`
 * or `strength:0` falls back to a plain renderer.render. On low-end devices
 * bloom auto-disables (grade only) and the pixel ratio is capped — the cost of
 * this chain is reported to the debug overlay every ~10 Hz (post.costMs).
 */

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uStrength: { value: 1 },
    uWarmth: { value: 0.38 },
    uTeal: { value: 0.5 },
    uContrast: { value: 0.07 },
    uSaturation: { value: 1.12 },
    uVignette: { value: 0.3 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uStrength;
    uniform float uWarmth;
    uniform float uTeal;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVignette;
    varying vec2 vUv;
    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      float s = clamp(uStrength, 0.0, 1.0);
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));

      // Gentle contrast around mid-grey (linear working space).
      col = mix(col, (col - 0.5) * (1.0 + uContrast) + 0.5, s);

      // Saturation lift, strength-scaled.
      float lum2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col, mix(vec3(lum2), col, uSaturation), s);

      // Warm highlights (sun glow, bright petals, sky near the sun).
      float hi = clamp(luma, 0.0, 1.0);
      col *= mix(vec3(1.0), vec3(1.1, 1.01, 0.88), hi * uWarmth * s);

      // Teal shadows: cool multiply + tiny lift so shade goes blue-green, not grey.
      float sh = 1.0 - smoothstep(0.0, 0.55, lum2);
      col *= mix(vec3(1.0), vec3(0.92, 1.03, 1.08), sh * 0.4 * uTeal * s);
      col += vec3(-0.003, 0.009, 0.016) * sh * uTeal * s;

      // Soft vignette.
      float d = distance(vUv, vec2(0.5));
      col *= 1.0 - uVignette * s * smoothstep(0.55, 0.98, d) * 0.5;

      gl_FragColor = vec4(col, 1.0);
    }`,
};

/** Heuristic low-end check: weak CPUs/ram or small coarse-pointer screens skip bloom. */
export function isLowEndDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  const smallScreen =
    coarse && typeof screen !== 'undefined' && Math.min(screen.width, screen.height) < 760;
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 3 || smallScreen;
}

export class CinematicPost {
  /** EMA of composer cost in ms (0 when the chain is off). */
  costMs = 0;
  readonly bloomEnabled: boolean;
  private readonly enabled: boolean;
  private composer: EffectComposer | null = null;
  private readonly pixelRatio: number;

  constructor(
    private renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
  ) {
    const cfg = CONFIG.post;
    const lowEnd = isLowEndDevice();
    this.pixelRatio = Math.min(
      window.devicePixelRatio || 1,
      lowEnd ? Math.min(CONFIG.render.pixelRatioMax, cfg.lowEndPixelRatioMax) : CONFIG.render.pixelRatioMax,
    );
    this.renderer.setPixelRatio(this.pixelRatio);
    this.enabled = cfg.enabled && cfg.strength > 0;
    this.bloomEnabled = this.enabled && cfg.bloom && !(cfg.autoDisableBloomOnLowEnd && lowEnd);
    if (!this.enabled) return;

    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(width, height);
    this.composer.addPass(new RenderPass(scene, camera));
    if (this.bloomEnabled) {
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        cfg.bloomStrength,
        cfg.bloomRadius,
        cfg.bloomThreshold,
      );
      this.composer.addPass(bloom);
    }
    const grade = new ShaderPass(GradeShader as never);
    (grade.uniforms.uStrength as { value: number }).value = cfg.strength;
    this.composer.addPass(grade);
    this.composer.addPass(new OutputPass());
  }

  get active() {
    return this.enabled && this.composer !== null;
  }

  resize(width: number, height: number) {
    this.renderer.setSize(width, height, false);
    this.composer?.setPixelRatio(this.pixelRatio);
    this.composer?.setSize(width, height);
  }

  render(scene: THREE.Scene, camera: THREE.Camera) {
    if (!this.composer) {
      this.renderer.render(scene, camera);
      return;
    }
    const t0 = performance.now();
    // Accumulate draw calls across every internal pass for the debug overlay.
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.composer.render();
    this.renderer.info.autoReset = true;
    const ms = performance.now() - t0;
    this.costMs += (ms - this.costMs) * 0.08;
  }
}
