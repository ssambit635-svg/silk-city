import * as THREE from 'three';
import { CONFIG } from '../config';
import { sky as kitSky, type KitSun } from '../render/kit/look.js';

/*
 * Sky + sun via the realism kit (src/render/kit/look.js):
 *   sky(scene, 'table_mountain_2_puresky', { to, sunPower: 2.5, shadow: 45 })
 * loads the CC0 HDR (live Poly Haven scan in dev, packed assets.js for the
 * final build), installs it as scene.background/environment, measures the
 * sun position from the photo and returns the matching DirectionalLight.
 * `to = -135deg` puts that sun front-left of the spawn view (camera looks
 * north; left = west), about 7 degrees up: long shadows, warm side light.
 * The sun's shadow frustum snap-follows the player every frame
 * (sun.follow in updateShadowFocus).
 *
 * The old gradient dome, sun-disc shader, procedural PMREM env and cloud
 * decks are gone — the photograph carries the sky. scene.fog is also gone:
 * fog now lives in the Look pass (height-attenuated volumetrics), and the
 * legacy injectHeightFog patches simply compile out without a scene fog.
 * Until the HDR arrives (or if the network is unavailable) a dim hemisphere
 * fill keeps the world readable; sunDir keeps the config-time golden-hour
 * value as a fallback heading.
 */
export class Sky {
  /** Kit sun once the HDR has loaded (null during load / offline). */
  sun: KitSun | null = null;
  readonly sunReady: Promise<KitSun | null>;
  readonly hemi: THREE.HemisphereLight;
  /** Unit vector pointing from scene toward the sun. */
  readonly sunDir = new THREE.Vector3(0, 1, 0);

  private desiredShadow: number;

  constructor(scene: THREE.Scene, shadowMapSize: number = CONFIG.shadow.mapSize) {
    this.desiredShadow = shadowMapSize;
    this.hemi = new THREE.HemisphereLight('#bcd8ff', '#5f7268', 0.3);
    scene.add(this.hemi);
    scene.fog = null;
    this.applyTime(CONFIG.day.time); // fallback heading until the photo sun is measured

    this.sunReady = kitSky(scene, CONFIG.kit.skySlug, {
      to: CONFIG.kit.sunTo,
      sunPower: CONFIG.kit.sunPower,
      shadow: CONFIG.kit.shadowExtent,
      map: shadowMapSize,
    })
      .then((sun) => {
        this.sun = sun;
        this.applyShadowSize(); // a preset may have changed it during the HDR load
        this.sunDir.copy(sun.dir);
        this.hemi.intensity = 0.12; // the HDR environment carries the sky fill now
        return sun;
      })
      .catch((err) => {
        console.warn('[kit-sky] HDR failed to load, hemisphere fallback only:', err);
        return null;
      });
  }

  /** Keeps the fallback sun heading coherent if config.day.time changes. */
  applyTime(t: number): void {
    if (this.sun) {
      this.sunDir.copy(this.sun.dir);
      return;
    }
    const phi = (t - 0.25) * Math.PI * 2;
    const elev = Math.sin(phi) * CONFIG.atmosphere.sunElevationScale;
    const azim = Math.cos(phi);
    this.sunDir.set(azim * 0.85, Math.max(elev, -0.6), 0.42).normalize();
    this.hemi.intensity = 0.3;
  }

  /** Runtime shadow-map resize for quality presets (no reload). */
  setShadowSize(n: number) {
    this.desiredShadow = n;
    this.applyShadowSize();
  }

  private applyShadowSize() {
    const sun = this.sun;
    if (!sun) return;
    if (sun.shadow.mapSize.x === this.desiredShadow) return;
    sun.shadow.mapSize.set(this.desiredShadow, this.desiredShadow);
    if (sun.shadow.map) {
      sun.shadow.map.dispose();
      sun.shadow.map = null;
    }
  }

  /** Per-frame: snap the sun shadow frustum to the actor (kit follow). */
  updateShadowFocus(focus: THREE.Vector3) {
    this.sun?.follow(focus);
  }

  /** Clouds live in the sky photograph now; nothing to animate per frame. */
  tick(_dt: number) {}
}
