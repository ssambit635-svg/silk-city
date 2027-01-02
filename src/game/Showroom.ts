import * as BABYLON from '@babylonjs/core';

/*
 * Showroom / studio environment.
 *
 * Used by the main menu, the garage and the dealership so all three share one
 * premium presentation instead of three different looks. It is a set of props
 * (turntable, studio backdrop, softbox light panels, reflective floor) that is
 * toggled on when a showroom is open and stripped back off for racing.
 *
 * The car itself stays exactly where it is — the showroom moves to the car, so
 * nothing about the physics or the race scene has to be reloaded.
 */

export interface LightingPreset {
  key: string;
  label: string;
  /** stage floor tint */
  floor: [number, number, number];
  /** backdrop gradient (top / bottom) */
  top: [number, number, number];
  bottom: [number, number, number];
  /** softbox panel brightness */
  panel: [number, number, number];
  keyLight: [number, number, number];
  fillLight: [number, number, number];
  rimLight: [number, number, number];
  keyIntensity: number;
  fillIntensity: number;
  rimIntensity: number;
  exposure: number;
  contrast: number;
  saturation: number;
  vignette: number;
  fog: number;
  fogColor: [number, number, number];
}

export const SHOWROOM_PRESETS: LightingPreset[] = [
  {
    key: 'studio',
    label: 'DAYLIGHT STUDIO',
    floor: [0.022, 0.024, 0.030], top: [0.085, 0.095, 0.115], bottom: [0.022, 0.024, 0.030],
    panel: [1.0, 0.99, 0.96], keyLight: [1.0, 0.98, 0.94], fillLight: [0.70, 0.78, 1.0], rimLight: [0.86, 0.92, 1.0],
    keyIntensity: 3.2, fillIntensity: 0.85, rimIntensity: 2.2,
    exposure: 1.0, contrast: 1.1, saturation: 1.0, vignette: 0.9, fog: 0.0016, fogColor: [0.05, 0.055, 0.07],
  },
  {
    key: 'golden',
    label: 'GOLDEN HOUR',
    floor: [0.032, 0.024, 0.018], top: [0.30, 0.185, 0.105], bottom: [0.045, 0.030, 0.020],
    panel: [1.0, 0.80, 0.56], keyLight: [1.0, 0.74, 0.46], fillLight: [0.58, 0.50, 0.60], rimLight: [1.0, 0.58, 0.28],
    keyIntensity: 2.8, fillIntensity: 0.75, rimIntensity: 2.6,
    exposure: 1.04, contrast: 1.12, saturation: 1.06, vignette: 1.0, fog: 0.0022, fogColor: [0.10, 0.065, 0.04],
  },
  {
    key: 'night',
    label: 'NIGHT STUDIO',
    floor: [0.014, 0.016, 0.024], top: [0.030, 0.038, 0.062], bottom: [0.010, 0.012, 0.018],
    panel: [0.42, 0.50, 0.70], keyLight: [0.60, 0.72, 1.0], fillLight: [0.26, 0.32, 0.52], rimLight: [1.0, 0.62, 0.28],
    keyIntensity: 2.4, fillIntensity: 0.6, rimIntensity: 3.0,
    exposure: 1.12, contrast: 1.16, saturation: 1.02, vignette: 1.3, fog: 0.004, fogColor: [0.022, 0.026, 0.04],
  },
  {
    key: 'carbon',
    label: 'CARBON VAULT',
    floor: [0.018, 0.019, 0.023], top: [0.085, 0.090, 0.105], bottom: [0.024, 0.026, 0.032],
    panel: [0.72, 0.78, 0.90], keyLight: [0.88, 0.92, 1.0], fillLight: [0.42, 0.46, 0.60], rimLight: [0.28, 0.78, 1.0],
    keyIntensity: 2.6, fillIntensity: 0.6, rimIntensity: 3.0,
    exposure: 1.05, contrast: 1.18, saturation: 0.94, vignette: 1.1, fog: 0.003, fogColor: [0.028, 0.032, 0.042],
  },
];

export class Showroom {
  readonly root: BABYLON.TransformNode;
  private scene: BABYLON.Scene;
  private turntable: BABYLON.Mesh;
  private theatre: BABYLON.Mesh;
  private floor: BABYLON.Mesh;
  private panels: BABYLON.Mesh[] = [];
  private keyLight: BABYLON.DirectionalLight;
  private fillLight: BABYLON.HemisphericLight;
  private rimLight: BABYLON.PointLight;
  private panelMat: BABYLON.PBRMaterial;
  private floorMat: BABYLON.PBRMaterial;
  private ringMat: BABYLON.PBRMaterial;
  private active = false;
  private centre = new BABYLON.Vector3();
  private spin = 0;
  private spinTarget = 0;
  private presetIndex = 0;

  constructor(scene: BABYLON.Scene) {
    this.scene = scene;
    this.root = new BABYLON.TransformNode('showroom', scene);

    /* ---- reflective studio floor ---------------------------------- */
    this.floorMat = new BABYLON.PBRMaterial('showroomFloor', scene);
    this.floorMat.albedoColor = new BABYLON.Color3(0.04, 0.042, 0.05);
    this.floorMat.metallic = 0.0;
    this.floorMat.roughness = 0.16;
    this.floorMat.environmentIntensity = 1.4;
    this.floorMat.clearCoat.isEnabled = true;
    this.floorMat.clearCoat.intensity = 0.85;
    this.floorMat.clearCoat.roughness = 0.05;
    this.floor = BABYLON.MeshBuilder.CreateDisc('showroomFloor', { radius: 26, tessellation: 72 }, scene);
    this.floor.rotation.x = Math.PI / 2;
    this.floor.position.y = 0.004;
    this.floor.material = this.floorMat;
    this.floor.parent = this.root;
    this.floor.isPickable = false;
    this.floor.receiveShadows = true;

    /* ---- turntable disc (slightly raised, lit rim) ---------------- */
    const ttMat = new BABYLON.PBRMaterial('showroomTurntable', scene);
    ttMat.albedoColor = new BABYLON.Color3(0.09, 0.095, 0.105);
    ttMat.metallic = 0.85;
    ttMat.roughness = 0.22;
    ttMat.environmentIntensity = 1.5;
    ttMat.clearCoat.isEnabled = true;
    ttMat.clearCoat.intensity = 0.8;
    ttMat.clearCoat.roughness = 0.04;
    this.turntable = BABYLON.MeshBuilder.CreateDisc('showroomTurntable', { radius: 3.5, tessellation: 96 }, scene);
    this.turntable.rotation.x = Math.PI / 2;
    this.turntable.position.y = 0.012;
    this.turntable.material = ttMat;
    this.turntable.parent = this.root;
    this.turntable.isPickable = false;
    this.turntable.receiveShadows = true;

    // a thin light ring set into the floor around the turntable
    const ringMat = new BABYLON.PBRMaterial('showroomRing', scene);
    ringMat.albedoColor = new BABYLON.Color3(0.9, 0.94, 1.0);
    ringMat.emissiveColor = new BABYLON.Color3(0.75, 0.86, 1.0);
    ringMat.emissiveIntensity = 1.1;
    ringMat.metallic = 0;
    ringMat.roughness = 1;
    ringMat.disableLighting = true;
    ringMat.alpha = 0.55;
    ringMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
    this.ringMat = ringMat;
    const ring = BABYLON.MeshBuilder.CreateTorus('showroomRingMesh', {
      diameter: 7.12, thickness: 0.035, tessellation: 96,
    }, scene);
    ring.parent = this.root;
    ring.position.y = 0.02;
    ring.material = ringMat;
    ring.isPickable = false;

    /* ---- studio backdrop: a huge inward-facing cylinder with a
       painted vertical gradient so there is no hard horizon line ------- */
    const backdropTex = new BABYLON.DynamicTexture('showroomBackdrop', { width: 64, height: 512 }, scene, false);
    const bctx = backdropTex.getContext() as unknown as CanvasRenderingContext2D;
    const grad = bctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, '#cdd3dd');
    grad.addColorStop(0.55, '#9aa1ac');
    grad.addColorStop(1, '#565b64');
    bctx.fillStyle = grad;
    bctx.fillRect(0, 0, 64, 512);
    backdropTex.update();
    const theatreMat = new BABYLON.PBRMaterial('showroomTheatre', scene);
    theatreMat.albedoTexture = backdropTex;
    theatreMat.metallic = 0;
    theatreMat.roughness = 1;
    theatreMat.environmentIntensity = 0.35;
    theatreMat.backFaceCulling = false;
    theatreMat.emissiveTexture = backdropTex;
    theatreMat.emissiveIntensity = 1; // painted backdrop reads as a lit cyclorama
    theatreMat.emissiveColor = new BABYLON.Color3(0.85, 0.88, 0.95);
    this.theatre = BABYLON.MeshBuilder.CreateCylinder('showroomTheatre', {
      diameter: 64, height: 26, tessellation: 48, sideOrientation: BABYLON.Mesh.DOUBLESIDE,
    }, scene);
    this.theatre.position.y = 12;
    this.theatre.material = theatreMat;
    this.theatre.parent = this.root;
    this.theatre.isPickable = false;
    this.theatre.receiveShadows = false;

    /* ---- softbox light panels overhead ---------------------------- */
    this.panelMat = new BABYLON.PBRMaterial('showroomPanel', scene);
    this.panelMat.albedoColor = new BABYLON.Color3(1, 0.98, 0.95);
    this.panelMat.emissiveColor = new BABYLON.Color3(1, 0.98, 0.95);
    this.panelMat.emissiveIntensity = 2.2;
    this.panelMat.metallic = 0;
    this.panelMat.roughness = 1;
    this.panelMat.disableLighting = true;
    const strips: [number, number, number, number, number][] = [
      // x, y, z, width, depth
      [0, 6.4, 0, 9.0, 1.5],
      [-6.2, 4.2, 3.4, 1.1, 5.5],
      [6.2, 4.2, 3.4, 1.1, 5.5],
      [-6.2, 4.2, -3.4, 1.1, 5.5],
      [6.2, 4.2, -3.4, 1.1, 5.5],
    ];
    for (const [x, y, z, w, d] of strips) {
      const p = BABYLON.MeshBuilder.CreateBox('softbox', { width: w, height: 0.12, depth: d }, scene);
      p.position.set(x, y, z);
      p.material = this.panelMat;
      p.parent = this.root;
      p.isPickable = false;
      this.panels.push(p);
    }

    /* ---- showroom lights (disabled while racing) ------------------ */
    this.keyLight = new BABYLON.DirectionalLight('showKey', new BABYLON.Vector3(-0.35, -0.85, 0.4), scene);
    this.keyLight.intensity = 3.0;
    this.keyLight.parent = this.root;
    this.fillLight = new BABYLON.HemisphericLight('showFill', new BABYLON.Vector3(0, 1, 0), scene);
    this.fillLight.intensity = 1.1;
    this.rimLight = new BABYLON.PointLight('showRim', new BABYLON.Vector3(0, 3.2, -7), scene);
    this.rimLight.intensity = 1.4;
    this.rimLight.range = 30;
    this.rimLight.parent = this.root;

    this.root.setEnabled(false);
    this.setLighting(0);
  }

  get isActive(): boolean {
    return this.active;
  }

  /** move the showroom to a car position and switch it on */
  activate(centre: BABYLON.Vector3) {
    this.active = true;
    this.centre.copyFrom(centre);
    this.root.position.set(centre.x, 0, centre.z);
    this.root.setEnabled(true);
    this.keyLight.setEnabled(true);
    this.fillLight.setEnabled(true);
    this.rimLight.setEnabled(true);
    this.root.rotation.y = 0;
  }

  deactivate() {
    this.active = false;
    this.root.setEnabled(false);
    this.keyLight.setEnabled(false);
    this.fillLight.setEnabled(false);
    this.rimLight.setEnabled(false);
  }

  /** switch lighting preset (0..3) */
  setLighting(index: number) {
    this.presetIndex = ((index % SHOWROOM_PRESETS.length) + SHOWROOM_PRESETS.length) % SHOWROOM_PRESETS.length;
    const p = SHOWROOM_PRESETS[this.presetIndex];
    this.floorMat.albedoColor = new BABYLON.Color3(p.floor[0], p.floor[1], p.floor[2]);
    this.panelMat.emissiveColor = new BABYLON.Color3(p.panel[0], p.panel[1], p.panel[2]);
    this.ringMat.emissiveColor = new BABYLON.Color3(p.rimLight[0], p.rimLight[1], p.rimLight[2]);
    this.panelMat.albedoColor = new BABYLON.Color3(p.panel[0], p.panel[1], p.panel[2]);
    this.keyLight.diffuse = new BABYLON.Color3(p.keyLight[0], p.keyLight[1], p.keyLight[2]);
    this.keyLight.intensity = p.keyIntensity;
    this.fillLight.diffuse = new BABYLON.Color3(p.fillLight[0], p.fillLight[1], p.fillLight[2]);
    this.fillLight.groundColor = new BABYLON.Color3(p.floor[0] * 2, p.floor[1] * 2, p.floor[2] * 2);
    this.fillLight.intensity = p.fillIntensity;
    this.rimLight.diffuse = new BABYLON.Color3(p.rimLight[0], p.rimLight[1], p.rimLight[2]);
    this.rimLight.intensity = p.rimIntensity;
    // backdrop repaint
    const backdropTex = (this.theatre.material as BABYLON.PBRMaterial).albedoTexture as BABYLON.DynamicTexture;
    const bctx = backdropTex.getContext() as unknown as CanvasRenderingContext2D;
    // the cyclorama is a painted backdrop, not a light source: keep it low key
    const rgb = (c: number[]) => `rgb(${Math.round(c[0] * 176)},${Math.round(c[1] * 176)},${Math.round(c[2] * 176)})`;
    const grad = bctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, rgb(p.top));
    grad.addColorStop(0.56, rgb([(p.top[0] + p.bottom[0]) / 2, (p.top[1] + p.bottom[1]) / 2, (p.top[2] + p.bottom[2]) / 2]));
    grad.addColorStop(1, rgb(p.bottom));
    bctx.fillStyle = grad;
    bctx.fillRect(0, 0, 64, 512);
    backdropTex.update();
    return p;
  }

  get lighting(): LightingPreset {
    return SHOWROOM_PRESETS[this.presetIndex];
  }

  get lightingIndex(): number {
    return this.presetIndex;
  }

  /** slowly spin the turntable the car stands on */
  setSpinTarget(v: number) {
    this.spinTarget = v;
  }

  update(dt: number) {
    if (!this.active) return;
    this.spin += (this.spinTarget - this.spin) * Math.min(1, dt * 3);
    this.turntable.rotation.y += this.spin * dt;
  }
}
