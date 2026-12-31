import * as THREE from 'three';
import { CONFIG } from '../config';

/*
 * Quality presets: low / medium / high (table in CONFIG.quality).
 *
 * - Auto-selected once at startup from the WebGL renderer string:
 *   Intel → low (integrated GPUs, e.g. the Iris Xe dev laptop),
 *   NVIDIA/RTX/GeForce → high, everything else → medium.
 * - The player cycles presets live with the P key (debug overlay); applying
 *   a preset touches renderer pixel ratio, Look steps/bloom resolution, sun
 *   shadow size, grass pool (count/blades/fade), tree LOD bands + chunk
 *   instance stride, and the blossom-petal ambience — no reload.
 * - HIGH is defined to match the pre-preset scene exactly (same grass
 *   counts/blades/fades and tree bands as the frozen look), so a strong
 *   GPU sees the identical screenshot; see the table comments in config.ts.
 */

export type QualityName = keyof typeof CONFIG.quality;
export type QualityPreset = (typeof CONFIG.quality)[QualityName];

export const QUALITY_CYCLE: QualityName[] = ['low', 'medium', 'high'];

/** Mutable session state (single source of truth for the active preset). */
export const qualityState: { current: QualityName } = { current: 'medium' };

export function presetOf(name: QualityName = qualityState.current): QualityPreset {
  return CONFIG.quality[name];
}

export function nextQuality(name: QualityName): QualityName {
  const i = QUALITY_CYCLE.indexOf(name);
  return QUALITY_CYCLE[(i + 1) % QUALITY_CYCLE.length];
}

/** Startup auto-pick from the GPU renderer string. */
export function detectQuality(renderer: THREE.WebGLRenderer): QualityName {
  try {
    const gl = renderer.getContext() as WebGLRenderingContext;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const raw = ext
      ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER);
    const s = String(raw ?? '');
    if (/intel/i.test(s)) return 'low';
    if (/nvidia|geforce|rtx/i.test(s)) return 'high';
    return 'medium';
  } catch {
    return 'medium';
  }
}
