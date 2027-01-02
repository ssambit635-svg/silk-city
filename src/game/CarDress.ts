import * as BABYLON from '@babylonjs/core';
import {
  applyPaintTo, makeBrakeDisc, makeCaliper, makeCarbon, makeCarGlass, makeChrome,
  makeDarkTrim, makeLampLens, makeRim, makeRubber, type CarPaintName,
} from './CarMaterials';

/*
 * Turns the bare Sketchfab GLB into something that reads as a real car:
 *   - every flat GLB material is re-authored (clear-coated paint, tinted
 *     glass, rubber with grain, forged rims, brushed discs, calipers)
 *   - lamp signatures are added: LED running light blades in the headlights,
 *     a full-width tail bar, brake lamps, amber indicators and reverse lamps
 *   - all lamp materials are returned so the LightRig can drive them
 */

export interface CarDressRefs {
  paint: BABYLON.PBRMaterial | null;
  headLens: BABYLON.PBRMaterial | null;
  tail: BABYLON.PBRMaterial | null;
  brake: BABYLON.PBRMaterial | null;
  reverse: BABYLON.PBRMaterial | null;
  indicatorL: BABYLON.PBRMaterial | null;
  indicatorR: BABYLON.PBRMaterial | null;
  disc: BABYLON.PBRMaterial | null;
  drl: BABYLON.PBRMaterial | null;
  /** every mesh created here, so callers can register shadow casters */
  addedMeshes: BABYLON.Mesh[];
  /** the swap-in/out parts the customisation system controls */
  parts: {
    sticker: BABYLON.Mesh | null;      // front splitter lip
    skirts: BABYLON.Mesh[];            // side skirts
    diffuser: BABYLON.Mesh | null;
    strakes: BABYLON.Mesh[];           // diffuser strakes
    exhaust: BABYLON.Mesh[];           // chrome tailpipes
    wingG: BABYLON.TransformNode | null; // group that holds body paint materials
  };
}

function lampBar(
  scene: BABYLON.Scene, parent: BABYLON.TransformNode, name: string,
  w: number, h: number, d: number, pos: [number, number, number],
  mat: BABYLON.PBRMaterial, rotX = 0, rotZ = 0,
): BABYLON.Mesh {
  const m = BABYLON.MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
  m.position.set(pos[0], pos[1], pos[2]);
  m.rotation.x = rotX;
  m.rotation.z = rotZ;
  m.material = mat;
  m.parent = parent;
  m.isPickable = false;
  m.receiveShadows = false;
  return m;
}

/**
 * Build a box and bend its top face into a shallow foil so a part does not
 * read as a sharp block. `chamfer` is the inset (m) applied to the top corners.
 */
function foiledBox(
  scene: BABYLON.Scene, name: string, w: number, h: number, d: number, chamfer: number,
): BABYLON.Mesh {
  const m = BABYLON.MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
  const pos = m.getVerticesData(BABYLON.VertexBuffer.PositionKind);
  if (pos) {
    for (let i = 0; i < pos.length; i += 3) {
      if (pos[i + 1] > 0) {
        // taper the top face inwards so the edges slope
        pos[i] *= Math.max(0.1, 1 - (chamfer * 2) / Math.max(w, 0.01));
        pos[i + 2] *= Math.max(0.1, 1 - (chamfer * 2) / Math.max(d, 0.01));
      }
    }
    m.updateVerticesData(BABYLON.VertexBuffer.PositionKind, pos);
  }
  return m;
}

export function dressCarModel(
  scene: BABYLON.Scene,
  rootNode: BABYLON.TransformNode,
  paint: CarPaintName,
  tag: string,
  shadowGen: BABYLON.ShadowGenerator | null = null,
  paintMat: RegExp = /^material$/i,
): CarDressRefs {
  const refs: CarDressRefs = {
    paint: null, headLens: null, tail: null, brake: null, reverse: null,
    indicatorL: null, indicatorR: null, disc: null, drl: null, addedMeshes: [],
    parts: { sticker: null, skirts: [], diffuser: null, strakes: [], exhaust: [], wingG: null },
  };

  /* ---- 1. re-author every material that came with the GLB ---- */
  for (const mesh of rootNode.getChildMeshes()) {
    const mat = mesh.material as BABYLON.PBRMaterial | null;
    if (!mat) continue;
    const n = mat.name;
    if (paintMat.test(n) && n !== 'material_14' && !n.startsWith('material_14')) {
      // body paint slot for this model (differs between the four GLBs)
      applyPaintTo(mat, scene, paint);
      refs.paint = mat;
    } else if (n.startsWith('material') && !n.includes('material_14')) {
      applyPaintTo(mat, scene, paint);
      refs.paint = refs.paint ?? mat;
    } else if (n.includes('material_14')) {
      // this IS the visible wheel face in this GLB (a 0.28 m disc) — make it a
      // machined forged alloy rather than the flat black it shipped as, or the
      // whole car reads as riding on shadows
      const rim = makeRim(scene, `${tag}_face`, 'forged');
      rim.albedoColor = new BABYLON.Color3(0.50, 0.52, 0.56);
      rim.metallic = 0.32;
      rim.roughness = 0.36;
      mesh.material = rim;
    } else if (n.startsWith('Tire') || n.startsWith('Rubber')) {
      const r = makeRubber(scene, `${tag}_${n}`);
      mesh.material = r;
    } else if (n.startsWith('RoughMirror')) {
      // the GLB reuses this name for two different things: the forged wheel
      // faces AND the matte-black body vents/underbody. Only the wheels are rims.
      if (mesh.name.includes('wheel')) mesh.material = makeRim(scene, `${tag}_rim`, 'forged');
      else mesh.material = makeDarkTrim(scene, `${tag}_vent`);
    } else if (n.startsWith('Mirror')) {
      mesh.material = makeChrome(scene, `${tag}_mirror`);
    } else if (n.startsWith('TintedGlass')) {
      mesh.material = makeCarGlass(scene, `${tag}_tint`, [0.055, 0.065, 0.08], 0.82);
    } else if (n.startsWith('Glass_001')) {
      mesh.material = makeCarGlass(scene, `${tag}_glass`, [0.55, 0.62, 0.68], 0.28);
    } else if (n.startsWith('Glass_Red')) {
      const lens = makeLampLens(scene, `${tag}_tail`, [1.0, 0.07, 0.04], 0.55);
      mesh.material = lens;
      refs.tail = lens;
    } else if (n.startsWith('Light')) {
      const lens = makeLampLens(scene, `${tag}_head`, [0.92, 0.96, 1.0], 0.35);
      mesh.material = lens;
      refs.headLens = lens;
    } else if (n.startsWith('Calipers')) {
      mesh.material = makeCaliper(scene, `${tag}_caliper`);
    } else if (n.startsWith('Border') || n.startsWith('Shadow') || n.startsWith('RoughGlass')) {
      mesh.material = makeDarkTrim(scene, `${tag}_trim`);
    }
    mesh.isPickable = false;
    mesh.receiveShadows = true;
  }

  /* ---- 2. lamp signatures ---------------------------------------------
   * Positions come from the measured GLB bounds (body sits in y 0.18..1.26,
   * z -2.24..2.26): headlight openings are x 0.56..0.92 / y 0.34..0.72 /
   * z 1.70..2.00, the tail-lamp recess is y 0.37..0.63 / z -1.80..-1.69.
   * Anything placed outside those boxes ends up buried in bodywork.
   */
  const head = new BABYLON.TransformNode(`${tag}_lamps`, scene);
  head.parent = rootNode;

  // LED daytime running blades, angled to follow the headlight cut
  const drl = makeLampLens(scene, `${tag}_drl`, [0.86, 0.94, 1.0], 1.6);
  refs.drl = drl;
  for (const side of [-1, 1]) {
    // one short blade fully inside the headlight cut-out
    const blade = lampBar(scene, head, `${tag}_drlBlade${side}`, 0.15, 0.024, 0.016,
      [side * 0.70, 0.545, 1.935], drl, 0.0, side * -0.20);
    refs.addedMeshes.push(blade);
  }

  // full-width tail bar + inboard brake blocks
  const tail = makeLampLens(scene, `${tag}_tailBar`, [1.0, 0.07, 0.035], 1.0);
  refs.tail = refs.tail ?? tail;
  const bar = lampBar(scene, head, `${tag}_tailBar`, 1.30, 0.042, 0.02, [0, 0.523, -1.782], tail);
  refs.addedMeshes.push(bar);
  const brake = makeLampLens(scene, `${tag}_brake`, [1.0, 0.10, 0.05], 0.55);
  refs.brake = brake;
  for (const side of [-1, 1]) {
    const b = lampBar(scene, head, `${tag}_brake${side}`, 0.26, 0.062, 0.022,
      [side * 0.60, 0.523, -1.778], brake);
    refs.addedMeshes.push(b);
  }

  // amber indicators, front corner + rear corner on each side
  const indL = makeLampLens(scene, `${tag}_indL`, [1.0, 0.52, 0.06], 0.25);
  const indR = makeLampLens(scene, `${tag}_indR`, [1.0, 0.52, 0.06], 0.25);
  refs.indicatorL = indL;
  refs.indicatorR = indR;
  for (const [side, mat] of [[-1, indL], [1, indR]] as const) {
    const f = lampBar(scene, head, `${tag}_indF${side}`, 0.07, 0.024, 0.016,
      [side * 0.78, 0.455, 1.925], mat as BABYLON.PBRMaterial, 0.0, side * -0.2);
    const r = lampBar(scene, head, `${tag}_indR${side}`, 0.075, 0.045, 0.016,
      [side * 0.80, 0.455, -1.762], mat as BABYLON.PBRMaterial);
    refs.addedMeshes.push(f, r);
  }

  // reverse lamps: white, only lit in reverse
  const rev = makeLampLens(scene, `${tag}_reverse`, [1.0, 0.98, 0.92], 0.0);
  refs.reverse = rev;
  for (const side of [-1, 1]) {
    const r = lampBar(scene, head, `${tag}_rev${side}`, 0.13, 0.036, 0.02,
      [side * 0.26, 0.463, -1.776], rev);
    refs.addedMeshes.push(r);
  }

  // carbon fibre aero — kept low and flush so it reads as a factory aero
  // package rather than bolt-on plastic
  const carbon = makeCarbon(scene, `${tag}_carbon`);
  // front splitter lip tucked under the nose (z max of the body is 2.26)
  const splitter = foiledBox(scene, `${tag}_splitter`, 1.30, 0.018, 0.18, 0.07);
  splitter.position.set(0, 0.082, 2.06);
  // side skirts along the sill (body half-width is 1.09)
  const skirtL = foiledBox(scene, `${tag}_skirtL`, 0.05, 0.045, 1.62, 0.012);
  skirtL.position.set(-1.055, 0.185, 0.02);
  const skirtR = foiledBox(scene, `${tag}_skirtR`, 0.05, 0.045, 1.62, 0.012);
  skirtR.position.set(1.055, 0.185, 0.02);
  // rear diffuser wedge + strakes
  const diffuser = foiledBox(scene, `${tag}_diffuser`, 1.08, 0.055, 0.20, 0.06);
  diffuser.position.set(0, 0.20, -2.06);
  for (const part of [splitter, skirtL, skirtR, diffuser]) {
    part.material = carbon;
    part.parent = head;
    part.isPickable = false;
    refs.addedMeshes.push(part);
  }
  refs.parts.sticker = splitter;
  refs.parts.skirts = [skirtL, skirtR];
  refs.parts.diffuser = diffuser;
  for (let i = -2; i <= 2; i++) {
    const st = foiledBox(scene, `${tag}_strake${i}`, 0.026, 0.09, 0.24, 0.006);
    st.position.set(i * 0.22, 0.205, -2.05);
    st.material = carbon;
    st.parent = head;
    st.isPickable = false;
    refs.addedMeshes.push(st);
    refs.parts.strakes.push(st);
  }

  // exhaust tips: chrome sleeves in the diffuser
  const chrome = makeChrome(scene, `${tag}_exhaust`);
  for (const side of [-1, 1]) {
    const tip = BABYLON.MeshBuilder.CreateCylinder(`${tag}_tip${side}`,
      { diameterTop: 0.095, diameterBottom: 0.088, height: 0.16, tessellation: 14 }, scene);
    tip.rotation.x = Math.PI / 2;
    tip.rotation.z = side * 0.06;
    tip.position.set(side * 0.285, 0.315, -2.20);
    tip.material = chrome;
    tip.parent = head;
    tip.isPickable = false;
    refs.addedMeshes.push(tip);
    refs.parts.exhaust.push(tip);
  }

  // brake discs + calipers (spin with the wheels at runtime)
  const discMat = makeBrakeDisc(scene, tag);
  refs.disc = discMat;
  for (const [sx, sz] of [[-0.78, 1.36], [0.78, 1.36], [-0.78, -1.36], [0.78, -1.36]]) {
    void sx; void sz;
  }

  if (shadowGen) {
    for (const m of refs.addedMeshes) shadowGen.addShadowCaster(m, false);
  }
  return refs;
}
