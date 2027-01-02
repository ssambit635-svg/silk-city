import * as BABYLON from '@babylonjs/core';
import type { Customisation } from './Save';
import { applyPaintTo, makeCarbon, makeChrome, makeRim, type CarPaintName } from './CarMaterials';

/*
 * Modular vehicle customisation.
 *
 * Every part here is real geometry (or a real material change) applied to the
 * live vehicle — bumpers/splitters, spoilers, wheels, exhausts, decals and
 * interior. Nothing is faked with a UI-only number:
 *
 *   - visual parts are meshes built from the GLB's own bounding box so they fit
 *     whatever model is loaded, and they are rebuilt when you change part
 *   - performance parts (exhaust, wheel, weight) push a *physics* multiplier
 *     that the Vehicle reads on every frame
 *
 * The catalogue is data-driven so the UI can list it directly.
 */

export interface PartOption {
  key: string;
  label: string;
  blurb: string;
  /** credits — 0 means it comes with the car */
  price: number;
  /** physics effect, all multipliers default to 1 */
  powerMul?: number;
  gripMul?: number;
  massMul?: number;
  dragMul?: number;
  /** visual hook */
  paint?: CarPaintName;
  /** rim finish */
  rim?: 'forged' | 'dark' | 'gold';
  /** paint-for-part */
  colour?: [number, number, number];
}

export type PartSlot = 'paint' | 'wheel' | 'wheelColour' | 'spoiler' | 'splitter' | 'exhaust' | 'decal' | 'interior';

export const SLOTS: { slot: PartSlot; label: string; icon: string; note: string }[] = [
  { slot: 'paint', label: 'PAINT', icon: '◐', note: 'Multi-layer metallic with clear coat' },
  { slot: 'wheel', label: 'WHEELS', icon: '◎', note: 'Forged alloys — weight & grip' },
  { slot: 'wheelColour', label: 'RIM FINISH', icon: '◍', note: 'Machined, dark or gold' },
  { slot: 'spoiler', label: 'SPOILER', icon: '⌒', note: 'Aero — rear downforce & drag' },
  { slot: 'splitter', label: 'SPLITTER', icon: '⌄', note: 'Dry carbon front aero' },
  { slot: 'exhaust', label: 'EXHAUST', icon: '≡', note: 'Flow — real power' },
  { slot: 'decal', label: 'DECALS', icon: '✦', note: 'Livery marks' },
  { slot: 'interior', label: 'INTERIOR', icon: '⌘', note: 'Cabin trim visible through glass' },
];

export const PARTS: Record<PartSlot, PartOption[]> = {
  paint: [
    { key: 'red', label: 'TORCH RED', blurb: 'Classic candy red metallic', price: 0, paint: 'red' },
    { key: 'blue', label: 'ULTRA BLUE', blurb: 'Deep metallic blue', price: 2500, paint: 'blue' },
    { key: 'green', label: 'RACING GREEN', blurb: 'British racing green', price: 3200, paint: 'green' },
    { key: 'amber', label: 'SOLAR AMBER', blurb: 'Gold-orange metallic', price: 4200, paint: 'amber' },
    { key: 'white', label: 'ARCTIC WHITE', blurb: 'Pearl white clear coat', price: 3600, paint: 'white' },
    { key: 'violet', label: 'NIGHT VIOLET', blurb: 'Purple flake metallic', price: 5000, paint: 'violet' },
    { key: 'silver', label: 'LIQUID SILVER', blurb: 'Machine silver', price: 4600, paint: 'silver' },
    { key: 'cyan', label: 'GLACIER CYAN', blurb: 'Electric cyan metallic', price: 5200, paint: 'cyan' },
  ],
  wheel: [
    { key: 'stock', label: 'FACTORY', blurb: 'Standard forged alloy', price: 0, massMul: 1, gripMul: 1 },
    { key: 'track', label: 'TRACK FORGED', blurb: 'Lightweight forged — better response', price: 6000, massMul: 0.96, gripMul: 1.06, rim: 'forged' },
    { key: 'carbon', label: 'CARBON RACE', blurb: 'Carbon barrel, very light', price: 11000, massMul: 0.92, gripMul: 1.1, rim: 'dark' },
    { key: 'gold', label: 'GOLD MONOBLOCK', blurb: 'Hard anodised gold', price: 8000, massMul: 0.96, gripMul: 1.06, rim: 'gold' },
  ],
  wheelColour: [
    { key: 'silver', label: 'MACHINED SILVER', blurb: 'Bright machined face', price: 0 },
    { key: 'dark', label: 'SATIN GRAPHITE', blurb: 'Dark satin finish', price: 1500 },
    { key: 'gold', label: 'GOLD', blurb: 'Anodised gold', price: 2500 },
    { key: 'chrome', label: 'CHROME', blurb: 'Mirror polished', price: 3000 },
  ],
  spoiler: [
    { key: 'stock', label: 'NO WING', blurb: 'Clean deck, least drag', price: 0, massMul: 1, dragMul: 1 },
    { key: 'lip', label: 'DECKLIP', blurb: 'Carbon lip spoiler', price: 3500, massMul: 1, dragMul: 1.01, gripMul: 1 },
    { key: 'wing', label: 'GT WING', blurb: 'Full carbon wing with end plates', price: 7500, massMul: 1.005, dragMul: 1.04, gripMul: 1.05 },
    { key: 'race', label: 'RACE WING', blurb: 'High downforce, high drag', price: 13000, massMul: 1.01, dragMul: 1.09, gripMul: 1.12 },
  ],
  splitter: [
    { key: 'stock', label: 'STANDARD', blurb: 'Body-colour splitter', price: 0, massMul: 1, dragMul: 1 },
    { key: 'carbon', label: 'DRY CARBON', blurb: 'Exposed weave carbon splitter', price: 4200, massMul: 0.995, dragMul: 0.98 },
    { key: 'track', label: 'TRACK CARBON', blurb: 'Full-depth carbon with end fences', price: 7800, massMul: 0.99, dragMul: 0.96, gripMul: 1.03 },
  ],
  exhaust: [
    { key: 'stock', label: 'FACTORY', blurb: 'Standard system', price: 0, powerMul: 1 },
    { key: 'sport', label: 'SPORT TITANIUM', blurb: 'Lighter, +3% power', price: 5500, powerMul: 1.03, massMul: 0.995 },
    { key: 'race', label: 'RACE STRAIGHT-THROUGH', blurb: 'Full titanium, +6% power', price: 12000, powerMul: 1.06, massMul: 0.985 },
    { key: 'quad', label: 'QUAD OUTLET', blurb: 'Four tailpipes, +4% power', price: 9000, powerMul: 1.04, massMul: 0.99 },
  ],
  decal: [
    { key: 'none', label: 'NONE', blurb: 'Clean livery', price: 0 },
    { key: 'stripe', label: 'TWIN STRIPE', blurb: 'Racing stripes over the bonnet', price: 1800 },
    { key: 'number', label: 'RACE NUMBER 01', blurb: 'Door number panels', price: 2400 },
    { key: 'livery', label: 'FACTORY LIVERY', blurb: 'Full sponsor livery', price: 5000 },
  ],
  interior: [
    { key: 'stock', label: 'STANDARD', blurb: 'Factory cabin', price: 0, massMul: 1 },
    { key: 'leather', label: 'PERFORATED LEATHER', blurb: 'Stitched leather dash + seats', price: 4000, massMul: 1 },
    { key: 'alcantara', label: 'ALCANTARA RACE', blurb: 'Suede dash, racing wheel', price: 7000, massMul: 0.995 },
    { key: 'stripped', label: 'STRIPPED', blurb: 'Roll cage, no trim — lighter', price: 5500, massMul: 0.96 },
  ],
};

export function partOption(slot: PartSlot, key: string): PartOption {
  const list = PARTS[slot];
  return list.find((p) => p.key === key) ?? list[0];
}

/** combined physics multipliers for a full customisation set */
export interface PhysicsMods {
  powerMul: number;
  gripMul: number;
  massMul: number;
  dragMul: number;
}

export function physicsMods(c: Customisation): PhysicsMods {
  const mods: PhysicsMods = { powerMul: 1, gripMul: 1, massMul: 1, dragMul: 1 };
  for (const slot of ['wheel', 'spoiler', 'splitter', 'exhaust', 'interior'] as PartSlot[]) {
    const o = partOption(slot, (c as unknown as Record<string, string>)[slot]);
    if (o.powerMul) mods.powerMul *= o.powerMul;
    if (o.gripMul) mods.gripMul *= o.gripMul;
    if (o.massMul) mods.massMul *= o.massMul;
    if (o.dragMul) mods.dragMul *= o.dragMul;
  }
  return mods;
}

/** total cost of a customisation set (used by "buy all" in the garage) */
export function customCost(c: Customisation): number {
  let total = 0;
  for (const s of SLOTS) {
    const key = (c as unknown as Record<string, string>)[s.slot];
    total += partOption(s.slot, key).price;
  }
  return total;
}

/* ------------------------------------------------------------------ */
/* live application                                                    */
/* ------------------------------------------------------------------ */

/**
 * Bounding box of the car **in the local space of `root`**. The car can be
 * anywhere in the world (the showroom parks it at -1250, -1250), so world-space
 * bounds would put every bolt-on part at the origin instead of on the car.
 */
function dims(
  meshes: BABYLON.AbstractMesh[],
  root: BABYLON.TransformNode,
): { min: BABYLON.Vector3; max: BABYLON.Vector3; size: BABYLON.Vector3 } | null {
  if (!meshes.length) return null;
  root.computeWorldMatrix(true);
  const inv = BABYLON.Matrix.Invert(root.getWorldMatrix());
  let min = new BABYLON.Vector3(Infinity, Infinity, Infinity);
  let max = new BABYLON.Vector3(-Infinity, -Infinity, -Infinity);
  for (const m of meshes) {
    m.computeWorldMatrix(true);
    const bb = m.getBoundingInfo().boundingBox;
    for (const corner of bb.vectorsWorld) {
      const local = BABYLON.Vector3.TransformCoordinates(corner, inv);
      min = BABYLON.Vector3.Minimize(min, local);
      max = BABYLON.Vector3.Maximize(max, local);
    }
  }
  return { min, max, size: max.subtract(min) };
}

export interface CustomisationRefs {
  /** meshes created by the customisation layer, so a re-apply can clear them */
  created: BABYLON.AbstractMesh[];
  /** materials created by the customisation layer (incl. decal textures) */
  materials: BABYLON.Material[];
}

/**
 * Apply a customisation set to the live car. Safe to call repeatedly — the
 * parts it created last time are disposed first.
 *
 * @param bodyRoot the node the GLB body lives under (bumpers/wings attach here)
 * @param wheelSpins the four wheel spin nodes (rim finish applies to them)
 */
export function applyCustomisation(
  scene: BABYLON.Scene,
  bodyRoot: BABYLON.TransformNode,
  custom: Customisation,
  paintMat: RegExp,
  paintMats: BABYLON.PBRMaterial[],
  wheelSpins: BABYLON.TransformNode[],
  refs: CustomisationRefs,
  fitMeshes: BABYLON.AbstractMesh[] = [],
): void {
  /* ---- tear down whatever the last apply built ---- */
  for (const m of refs.created) m.dispose();
  refs.created = [];
  for (const m of refs.materials) m.dispose();
  refs.materials = [];

  /** track a material this pass creates so the next pass can dispose it */
  const own = <T extends BABYLON.Material>(m: T): T => { refs.materials.push(m); return m; };

  /* ---- paint: recolour the body material in place ---- */
  const paint = partOption('paint', custom.paint);
  const paintName = (paint.paint ?? custom.paint) as CarPaintName;
  for (const mat of paintMats) applyPaintTo(mat, scene, paintName);

  /* ---- rim finish ---- */
  const finish = partOption('wheelColour', custom.wheelColour);
  const rimKind: 'forged' | 'dark' = finish.key === 'dark' || finish.key === 'gold' ? 'dark' : 'forged';
  for (const spin of wheelSpins) {
    for (const mesh of spin.getChildMeshes()) {
      const mat = mesh.material as BABYLON.PBRMaterial | null;
      if (!mat || !mat.name.startsWith('carRim')) continue;
      const rim = own(makeRim(scene, `custom_${finish.key}`, rimKind === 'dark' ? 'dark' : 'forged'));
      if (finish.key === 'gold') {
        rim.albedoColor = new BABYLON.Color3(0.78, 0.56, 0.16);
        rim.metallic = 0.9;
        rim.roughness = 0.24;
      } else if (finish.key === 'chrome') {
        rim.albedoColor = new BABYLON.Color3(0.86, 0.88, 0.92);
        rim.metallic = 0.55;
        rim.roughness = 0.1;
      } else if (finish.key === 'dark') {
        rim.albedoColor = new BABYLON.Color3(0.09, 0.09, 0.1);
        rim.metallic = 0.55;
        rim.roughness = 0.45;
      }
      mesh.material = rim;
    }
  }

  /* ---- geometry parts fit the actual model ---- */
  // fit to the GLB bodywork only (not the lamps/aero/wheels added on top), so
  // a long exhaust tip or a brake disc can never drag the bounding box around
  const fallback = bodyRoot.getChildMeshes().filter((m) => !refs.created.includes(m));
  const box = dims(fitMeshes.length ? fitMeshes : fallback, bodyRoot);
  if (!box) return;
  // local-space bounds (the GLB is centred on the origin, nose towards +Z)
  const halfWid = (box.max.x - box.min.x) / 2;
  const noseZ = box.max.z;
  const tailZ = box.min.z;
  const topY = box.max.y;
  const bottomY = box.min.y;
  const bodyLen = noseZ - tailZ;

  const carbon = own(makeCarbon(scene, 'custom_carbon'));
  const chrome = own(makeChrome(scene, 'custom_chrome'));
  const trimMat = own(new BABYLON.PBRMaterial('custom_trim', scene));
  trimMat.albedoColor = new BABYLON.Color3(0.035, 0.035, 0.04);
  trimMat.metallic = 0.4;
  trimMat.roughness = 0.55;

  /* ---- front splitter ---- */
  const split = partOption('splitter', custom.splitter);
  if (split.key !== 'stock') {
    const depth = split.key === 'track' ? 0.62 : 0.42;
    const sp = BABYLON.MeshBuilder.CreateBox('customSplitter', {
      width: halfWid * 2.02, height: 0.035, depth,
    }, scene);
    sp.position.set(0, bottomY + 0.10, noseZ - 0.34 + depth / 2);
    sp.material = carbon;
    sp.parent = bodyRoot;
    sp.isPickable = false;
    refs.created.push(sp);
    // end fences on the track version
    if (split.key === 'track') {
      for (const side of [-1, 1]) {
        const fence = BABYLON.MeshBuilder.CreateBox('customSplitterFence', {
          width: 0.03, height: 0.16, depth,
        }, scene);
        fence.position.set(side * halfWid * 0.90, bottomY + 0.17, noseZ - 0.34 + depth / 2);
        fence.material = carbon;
        fence.parent = bodyRoot;
        fence.isPickable = false;
        refs.created.push(fence);
      }
    }
  }

  /* ---- rear spoiler ---- */
  const wing = partOption('spoiler', custom.spoiler);
  if (wing.key !== 'stock') {
    const wide = wing.key === 'race' ? 1.62 : wing.key === 'wing' ? 1.46 : 1.1;
    const chord = wing.key === 'lip' ? 0.22 : wing.key === 'race' ? 0.42 : 0.34;
    const lift = wing.key === 'lip' ? 0.06 : wing.key === 'race' ? 0.2 : 0.14;
    const blade = BABYLON.MeshBuilder.CreateBox('customWing', {
      width: halfWid * wide, height: 0.045, depth: chord,
    }, scene);
    blade.position.set(0, topY - 0.24 + lift, tailZ + 0.30);
    blade.rotation.x = wing.key === 'lip' ? -0.06 : -0.14;
    blade.material = carbon;
    blade.parent = bodyRoot;
    blade.isPickable = false;
    refs.created.push(blade);
    if (wing.key !== 'lip') {
      // two swan-neck pylons + end plates
      const plateW = 0.04;
      for (const side of [-1, 1]) {
        const pyl = BABYLON.MeshBuilder.CreateBox('customWingPylon', {
          width: 0.05, height: lift + 0.1, depth: chord * 0.8,
        }, scene);
        pyl.position.set(side * halfWid * (wide * 0.42), topY - 0.26 + lift / 2, tailZ + 0.30);
        pyl.material = trimMat;
        pyl.parent = bodyRoot;
        pyl.isPickable = false;
        refs.created.push(pyl);

        const plate = BABYLON.MeshBuilder.CreateBox('customWingPlate', {
          width: plateW, height: wing.key === 'race' ? 0.34 : 0.2, depth: chord * 1.15,
        }, scene);
        plate.position.set(side * halfWid * wide * 0.5, topY - 0.24 + lift + 0.03, tailZ + 0.30);
        plate.material = carbon;
        plate.parent = bodyRoot;
        plate.isPickable = false;
        refs.created.push(plate);
      }
    }
  }

  /* ---- exhaust tips ---- */
  const ex = partOption('exhaust', custom.exhaust);
  if (ex.key !== 'stock') {
    const count = ex.key === 'quad' ? 4 : 2;
    const pipeR = ex.key === 'race' ? 0.055 : 0.048;
    const mat = ex.key === 'race' || ex.key === 'sport' ? chrome : trimMat;
    const spread = ex.key === 'quad' ? [0.62, 0.42, -0.42, -0.62] : [0.52, -0.52];
    for (let i = 0; i < count; i++) {
      const p = BABYLON.MeshBuilder.CreateCylinder('customExhaust', {
        diameter: pipeR * 2, height: 0.3, tessellation: 18,
      }, scene);
      p.rotation.x = Math.PI / 2;
      // sit flush in the diffuser instead of poking out past the bumper
      p.position.set(halfWid * spread[i] * 0.92, bottomY + 0.26, tailZ + 0.06);
      p.material = mat;
      p.parent = bodyRoot;
      p.isPickable = false;
      refs.created.push(p);
    }
  }

  /* ---- interior: dash + seat shells readable through the glass ---- */
  const inter = partOption('interior', custom.interior);
  if (inter.key !== 'stock') {
    const leather = own(new BABYLON.PBRMaterial('customLeather', scene));
    if (inter.key === 'leather') {
      leather.albedoColor = new BABYLON.Color3(0.16, 0.09, 0.06);
      leather.roughness = 0.62;
      leather.metallic = 0;
      leather.sheen.isEnabled = true;
      leather.sheen.intensity = 0.35;
      leather.sheen.roughness = 0.5;
    } else if (inter.key === 'alcantara') {
      leather.albedoColor = new BABYLON.Color3(0.09, 0.09, 0.10);
      leather.roughness = 0.88;
      leather.metallic = 0;
    } else {
      leather.albedoColor = new BABYLON.Color3(0.14, 0.14, 0.15);
      leather.roughness = 0.45;
      leather.metallic = 0.4;
    }
    const w = halfWid * 1.24;
    const dash = BABYLON.MeshBuilder.CreateBox('customDash', {
      width: w, height: 0.2, depth: 0.44,
    }, scene);
    dash.position.set(0, topY - 0.42, noseZ * 0.34);
    dash.material = leather;
    dash.parent = bodyRoot;
    dash.isPickable = false;
    refs.created.push(dash);

    for (const side of [-1, 1]) {
      const seat = BABYLON.MeshBuilder.CreateBox('customSeat', {
        width: w * 0.3, height: 0.46, depth: 0.24,
      }, scene);
      seat.position.set(side * w * 0.26, topY - 0.5, tailZ * 0.06);
      seat.rotation.x = -0.14;
      seat.material = leather;
      seat.parent = bodyRoot;
      seat.isPickable = false;
      refs.created.push(seat);
    }
    if (inter.key === 'stripped') {
      // roll cage bars
      for (const side of [-1, 1]) {
        const bar = BABYLON.MeshBuilder.CreateCylinder('customCage', {
          diameter: 0.05, height: topY - 0.3, tessellation: 10,
        }, scene);
        bar.position.set(side * w * 0.42, topY - 0.36, tailZ * 0.18);
        bar.material = trimMat;
        bar.parent = bodyRoot;
        bar.isPickable = false;
        refs.created.push(bar);
      }
    }
  }

  /* ---- decals: livery stripes / number panels / sponsor blocks ---- */
  const decal = partOption('decal', custom.decal);
  if (decal.key !== 'none') {
    const tex = decalTexture(scene, decal.key, paintName);
    const decalMat = own(new BABYLON.PBRMaterial('customDecal', scene));
    decalMat.albedoTexture = tex;
    decalMat.metallic = 0.2;
    decalMat.roughness = 0.32;
    decalMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
    decalMat.useAlphaFromAlbedoTexture = true;
    decalMat.backFaceCulling = false;
    decalMat.clearCoat.isEnabled = true;
    decalMat.clearCoat.intensity = 0.8;
    decalMat.clearCoat.roughness = 0.06;

    const y = topY - 0.035;
    if (decal.key === 'stripe') {
      for (const off of [-0.16, 0.16]) {
        const s = BABYLON.MeshBuilder.CreatePlane('customStripe', {
          width: halfWid * 0.22, height: bodyLen * 0.82,
        }, scene);
        s.rotation.x = Math.PI / 2;
        s.position.set(off * halfWid, y + 0.012, (noseZ + tailZ) / 2);
        s.material = decalMat;
        s.parent = bodyRoot;
        s.isPickable = false;
        refs.created.push(s);
      }
    } else {
      // door panels on both flanks
      for (const side of [-1, 1]) {
        const s = BABYLON.MeshBuilder.CreatePlane('customNumber', {
          width: bodyLen * 0.34, height: halfWid * 0.30,
        }, scene);
        s.rotation.y = side * Math.PI / 2;
        s.position.set(side * (halfWid + 0.006), topY - 0.56, (noseZ + tailZ) / 2 + 0.16);
        s.material = decalMat;
        s.parent = bodyRoot;
        s.isPickable = false;
        refs.created.push(s);
      }
    }
  }
}

function decalTexture(scene: BABYLON.Scene, kind: string, paint: CarPaintName): BABYLON.DynamicTexture {
  const tex = new BABYLON.DynamicTexture(`decal_${kind}_${paint}`, { width: 512, height: 512 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 512, 512);
  if (kind === 'stripe') {
    ctx.fillStyle = 'rgba(245,247,250,0.94)';
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = 'rgba(8,9,13,0.9)';
    ctx.fillRect(214, 0, 40, 512);
    ctx.fillRect(258, 0, 40, 512);
  } else if (kind === 'number') {
    ctx.fillStyle = 'rgba(245,247,250,0.95)';
    ctx.beginPath();
    ctx.roundRect(96, 96, 320, 320, 26);
    ctx.fill();
    ctx.fillStyle = '#08090D';
    ctx.font = 'bold 250px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('01', 256, 262);
  } else {
    // factory livery: blocks of colour + a wordmark band
    ctx.fillStyle = 'rgba(204,255,0,0.92)';
    ctx.fillRect(0, 150, 512, 60);
    ctx.fillStyle = 'rgba(8,9,13,0.94)';
    ctx.fillRect(0, 210, 512, 22);
    ctx.fillStyle = 'rgba(204,255,0,0.92)';
    ctx.font = 'bold 470px system-ui, sans-serif';
    ctx.fillText('01', 256, 380);
    ctx.fillStyle = 'rgba(245,247,250,0.9)';
    ctx.font = 'bold 92px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('HORIZON', 256, 96);
  }
  tex.hasAlpha = true;
  tex.update();
  return tex;
}
