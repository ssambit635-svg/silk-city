import * as THREE from 'three';
import { CONFIG } from '../config';

/*
 * Height-attenuated exponential fog for the big ground-covering materials
 * (terrain, props, grass, water).
 *
 * Plain scene fog (FogExp2) is distance-only: a ridge top 800 m away looks
 * exactly as hazy as the valley floor 800 m away. Real aerial perspective is
 * not — valleys fill with haze, peaks stay clear. This helper patches the
 * fog chunk of a MeshStandardMaterial so the exponential falloff is scaled
 * by exp(-worldY * falloff): low ground fogs fully, high ground much less.
 *
 * Requires scene.fog to be set (FogExp2, same density) — three supplies the
 * fogColor uniform and vFogDepth automatically; only the factor math changes.
 * The density/falloff values come from CONFIG.atmosphere.
 */
export function injectHeightFog(mat: THREE.Material): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFogDensityH = { value: CONFIG.atmosphere.fogDensity };
    shader.uniforms.uFogHeightFalloff = { value: CONFIG.atmosphere.fogHeightFalloff };

    shader.vertexShader = ('varying float vFogWorldY;\n' + shader.vertexShader).replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      {
        vec4 fw4 = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          fw4 = instanceMatrix * fw4;
        #endif
        vFogWorldY = ( modelMatrix * fw4 ).y;
      }`,
    );

    shader.fragmentShader = (
      'varying float vFogWorldY;\nuniform float uFogDensityH;\nuniform float uFogHeightFalloff;\n' +
      shader.fragmentShader
    ).replace(
      '#include <fog_fragment>',
      `#ifdef USE_FOG
        float fogHgtF = exp( - max( vFogWorldY, 0.0 ) * uFogHeightFalloff );
        float fogHF = 1.0 - exp( - uFogDensityH * uFogDensityH * vFogDepth * vFogDepth * fogHgtF );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, clamp( fogHF, 0.0, 1.0 ) );
      #endif`,
    );
  };
}
