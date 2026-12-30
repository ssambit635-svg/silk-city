import * as THREE from 'three';
import { CONFIG } from '../config';
import { STREAM_POINTS } from './heightfield';

/*
 * Height + stream-attenuated exponential fog for the big ground-covering
 * materials (terrain, props, grass, water).
 *
 * Plain scene fog (FogExp2) is distance-only: a ridge top 800 m away looks
 * exactly as hazy as the valley floor 800 m away. Real aerial perspective is
 * not — haze pools on the valley floor and along the stream, thins on the
 * slopes, and still eats distant peaks into a soft blue-grey. This helper
 * patches the fog chunk of a material so the exponential falloff is scaled
 * by (a) world altitude, (b) a low-altitude valley pool, and (c) distance
 * to the stream polyline (computed per fragment from STREAM_POINTS).
 *
 * Requires scene.fog to be set (FogExp2, same density) — three supplies the
 * fogColor uniform and vFogDepth automatically; only the factor math changes.
 * All values come from CONFIG.atmosphere.
 */
interface FogShader {
  uniforms: Record<string, { value: unknown }>;
  vertexShader: string;
  fragmentShader: string;
}

const STREAM_GLSL = `
float fogDistToSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.0001), 0.0, 1.0);
  return length(pa - ba * h);
}
float streamDistance(vec2 p) {
  float d = 1e9;
  for (int i = 0; i < ${STREAM_POINTS.length - 1}; i++) {
    d = min(d, fogDistToSegment(p, uStreamPoints[i], uStreamPoints[i + 1]));
  }
  return d;
}
`;

/** Adds the height/stream fog uniforms + varyings + shader patches to a built-in material shader. */
export function applyHeightFog(shader: FogShader): void {
  shader.uniforms.uFogDensityH = { value: CONFIG.atmosphere.fogDensity };
  shader.uniforms.uFogHeightFalloff = { value: CONFIG.atmosphere.fogHeightFalloff };
  shader.uniforms.uValleyFogBoost = { value: CONFIG.atmosphere.valleyFogBoost };
  shader.uniforms.uValleyFogHeightFalloff = { value: CONFIG.atmosphere.valleyFogHeightFalloff };
  shader.uniforms.uStreamFogBoost = { value: CONFIG.atmosphere.streamFogBoost };
  shader.uniforms.uStreamFogWidth = { value: CONFIG.atmosphere.streamFogWidth };
  shader.uniforms.uStreamPoints = {
    value: STREAM_POINTS.map(([x, z]) => new THREE.Vector2(x, z)),
  };

  shader.vertexShader = ('varying vec3 vFogWorldPos;\n' + shader.vertexShader).replace(
    '#include <project_vertex>',
    `#include <project_vertex>
    {
      vec4 fw4 = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        fw4 = instanceMatrix * fw4;
      #endif
      vFogWorldPos = ( modelMatrix * fw4 ).xyz;
    }`,
  );

  shader.fragmentShader = (
    'varying vec3 vFogWorldPos;\n' +
    'uniform float uFogDensityH;\n' +
    'uniform float uFogHeightFalloff;\n' +
    'uniform float uValleyFogBoost;\n' +
    'uniform float uValleyFogHeightFalloff;\n' +
    'uniform float uStreamFogBoost;\n' +
    'uniform float uStreamFogWidth;\n' +
    `uniform vec2 uStreamPoints[${STREAM_POINTS.length}];\n` +
    STREAM_GLSL +
    shader.fragmentShader
  ).replace(
    '#include <fog_fragment>',
    `#ifdef USE_FOG
      float fogAlt = max( vFogWorldPos.y, 0.0 );
      float fogHgtF = exp( - fogAlt * uFogHeightFalloff );
      float valleyBoost = 1.0 + uValleyFogBoost * exp( - fogAlt * uValleyFogHeightFalloff );
      float streamSd = streamDistance( vFogWorldPos.xz );
      float streamBoost = 1.0 + uStreamFogBoost * exp( -( streamSd * streamSd ) / max( 1.0, 2.0 * uStreamFogWidth * uStreamFogWidth ) );
      float fogHF = 1.0 - exp( - uFogDensityH * uFogDensityH * vFogDepth * vFogDepth * fogHgtF * valleyBoost * streamBoost );
      gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, clamp( fogHF, 0.0, 1.0 ) );
    #endif`,
  );
}

export function injectHeightFog(mat: THREE.Material): void {
  mat.onBeforeCompile = (shader) => applyHeightFog(shader as unknown as FogShader);
}
