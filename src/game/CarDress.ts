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
  /** the group every added lamp / aero mesh hangs off */
  lampGroup: BABYLON.TransformNode | null;
  /** measured body extents of THIS model (local space) */
  bounds: { halfWidth: number; noseZ: number; tailZ: number; topY: number; lowY: number; len: number };
  /** materials authored here, so a model swap can dispose them */
  materials: BABYLON.PBRMaterial[];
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

/** extents of a node's meshes in its own local space */
function measureRoot(root: BABYLON.TransformNode) {
  root.computeWorldMatrix(true);
  const inv = BABYLON.Matrix.Invert(root.getWorldMatrix());
  const min = new BABYLON.Vector3(Infinity, Infinity, Infinity);
  const max = new BABYLON.Vector3(-Infinity, -Infinity, -Infinity);
  for (const m of root.getChildMeshes()) {
    m.computeWorldMatrix(true);
    for (const c of m.getBoundingInfo().boundingBox.vectorsWorld) {
      const l = BABYLON.Vector3.TransformCoordinates(c, inv);
      min.x = Math.min(min.x, l.x); min.y = Math.min(min.y, l.y); min.z = Math.min(min.z, l.z);
      max.x = Math.max(max.x, l.x); max.y = Math.max(max.y, l.y); max.z = Math.max(max.z, l.z);
    }
  }
  if (!Number.isFinite(min.x)) return { min: new BABYLON.Vector3(-1, 0, -2), max: new BABYLON.Vector3(1, 1.2, 2),
    halfWidth: 1, size: new BABYLON.Vector3(2, 1.2, 4) };
  let halfWidth = Math.max(Math.abs(min.x), Math.abs(max.x));
  // ignore mirror stalks that stick out further than the body
  halfWidth = Math.min(halfWidth, (max.x - min.x) / 2);
  return { min, max, halfWidth, size: max.subtract(min) };
}

export function dressCarModel(
  scene: BABYLON.Scene,
  rootNode: BABYLON.TransformNode,
  paint: CarPaintName,
  tag: string,
  shadowGen: BABYLON.ShadowGenerator | null = null,
  paintMat: RegExp = /^material$/i,
): CarDressRefs {
  /** every material this call creates — disposed again by teardownModel() */
  const createdMats: BABYLON.PBRMaterial[] = [];
  const keep = <T extends BABYLON.PBRMaterial>(m: T): T => { createdMats.push(m); return m; };
  const refs: CarDressRefs = {
    paint: null, headLens: null, tail: null, brake: null, reverse: null,
    indicatorL: null, indicatorR: null, disc: null, drl: null, addedMeshes: [],
    parts: { sticker: null, skirts: [], diffuser: null, strakes: [], exhaust: [], wingG: null },
    lampGroup: null,
    bounds: { halfWidth: 1.09, noseZ: 2.26, tailZ: -2.24, topY: 1.26, lowY: 0.18, len: 4.5 },
    materials: createdMats,
  };

  /* ---- 1. re-author every material that came with the GLB ---- */
  for (const mesh of rootNode.getChildMeshes()) {
    const mat = mesh.material as BABYLON.PBRMaterial | null;
    if (!mat) continue;
    const n = mat.name;
    // the name we see is the *already dressed* one (material_player, carGlass_player_tint, ...)
    const base = n.endsWith('_player') ? n.slice(0, -7) : n;
    // match the catalogue regex against the glTF's own material name, not the
    // suffixed instance name
    if (paintMat.test(base) && base !== 'material_14') {
      // body paint slot for this model (differs between the four GLBs)
      applyPaintTo(mat, scene, paint);
      refs.paint = mat;
    } else if (!paintMat.test(base) && /^material(_\d+)?$/.test(base) && base !== 'material_14') {
      // A generic "material*" slot on a model whose paint material we already
      // named explicitly is NOT body paint (that is how the Corvette's slots
      // used to hijack the Bugatti's glass and interior). Only treat it as
      // paint when it really is a plain, painted surface.
      const looksLikePaint = (mat.metallic ?? 0) < 0.35 && (mat.roughness ?? 1) > 0.25
        && !/glass|glaz|window|interior|seat|leather|tire|tyre|wheel|rim|grille|chrome/i.test(n);
      if (looksLikePaint) {
        applyPaintTo(mat, scene, paint);
        refs.paint = refs.paint ?? mat;
      }
    } else if (base.includes('material_14')) {
      // this IS the visible wheel face in this GLB (a 0.28 m disc) — make it a
      // machined forged alloy rather than the flat black it shipped as, or the
      // whole car reads as riding on shadows
      const rim = keep(makeRim(scene, `${tag}_face`, 'forged'));
      rim.albedoColor = new BABYLON.Color3(0.50, 0.52, 0.56);
      rim.metallic = 0.32;
      rim.roughness = 0.36;
      mesh.material = rim;
    } else if (n.startsWith('Tire') || n.startsWith('Rubber')) {
      const r = keep(makeRubber(scene, `${tag}_${n}`));
      mesh.material = r;
    } else if (n.startsWith('RoughMirror')) {
      // the GLB reuses this name for two different things: the forged wheel
      // faces AND the matte-black body vents/underbody. Only the wheels are rims.
      if (mesh.name.includes('wheel')) mesh.material = keep(makeRim(scene, `${tag}_rim`, 'forged'));
      else mesh.material = keep(makeDarkTrim(scene, `${tag}_vent`));
    } else if (n.startsWith('Mirror')) {
      mesh.material = keep(makeChrome(scene, `${tag}_mirror`));
    } else if (n.startsWith('TintedGlass')) {
      mesh.material = keep(makeCarGlass(scene, `${tag}_tint`, [0.055, 0.065, 0.08], 0.82));
    } else if (n.startsWith('Glass_001')) {
      mesh.material = keep(makeCarGlass(scene, `${tag}_glass`, [0.55, 0.62, 0.68], 0.28));
    } else if (n.startsWith('Glass_Red')) {
      const lens = keep(makeLampLens(scene, `${tag}_tail`, [1.0, 0.07, 0.04], 0.55));
      mesh.material = lens;
      refs.tail = lens;
    } else if (n.startsWith('Light')) {
      const lens = keep(makeLampLens(scene, `${tag}_head`, [0.92, 0.96, 1.0], 0.35));
      mesh.material = lens;
      refs.headLens = lens;
    } else if (n.startsWith('Calipers')) {
      mesh.material = keep(makeCaliper(scene, `${tag}_caliper`));
    } else if (n.startsWith('Border') || n.startsWith('Shadow') || n.startsWith('RoughGlass')) {
      mesh.material = keep(makeDarkTrim(scene, `${tag}_trim`));
    }
    mesh.isPickable = false;
    mesh.receiveShadows = true;
  }

  /* ---- 2. measure this model, then fit its lamps + aero -------------------
   * Nothing below is allowed to hard-code a coordinate: every lamp, blade,
   * skirt and exhaust is placed from the bounds of the bodywork that actually
   * loaded. That is what stops a Corvette lamp bar ending up inside a Bugatti
   * (or floating behind it) when the car is swapped.
   */
  const fit = measureRoot(rootNode);
  // body extents in the root's local space
  const hw = fit.halfWidth;      // half width
  const noseZ = fit.max.z;       // front
  const tailZ = fit.min.z;       // rear
  const topY = fit.max.y;        // roof
  const lowY = fit.min.y;        // underside of the sills
  const len = noseZ - tailZ;

  const head = new BABYLON.TransformNode(`${tag}_lamps`, scene);
  head.parent = rootNode;
  refs.lampGroup = head;
  refs.bounds = { halfWidth: hw, noseZ, tailZ, topY, lowY, len };

  // --- DRL blades: sit just inside the front corners, at headlight height ---
  const drl = keep(makeLampLens(scene, `${tag}_drl`, [0.86, 0.94, 1.0], 1.6));
  refs.drl = drl;
  for (const side of [-1, 1]) {
    const blade = lampBar(scene, head, `${tag}_drlBlade${side}`,
      hw * 0.16, 0.024, 0.016,
      [side * hw * 0.66, topY * 0.44, noseZ - 0.11], drl, 0.0, side * -0.20);
    refs.addedMeshes.push(blade);
  }

  // --- full-width tail bar + inboard brake blocks ---------------------------
  const tail = keep(makeLampLens(scene, `${tag}_tailBar`, [1.0, 0.07, 0.035], 1.0));
  refs.tail = refs.tail ?? tail;
  const bar = lampBar(scene, head, `${tag}_tailBar`, hw * 1.32, 0.042, 0.02,
    [0, topY * 0.42, tailZ + 0.10], tail);
  refs.addedMeshes.push(bar);
  const brake = keep(makeLampLens(scene, `${tag}_brake`, [1.0, 0.10, 0.05], 0.55));
  refs.brake = brake;
  for (const side of [-1, 1]) {
    const b = lampBar(scene, head, `${tag}_brake${side}`, hw * 0.26, 0.062, 0.022,
      [side * hw * 0.58, topY * 0.42, tailZ + 0.10], brake);
    refs.addedMeshes.push(b);
  }

  // --- indicators (front corner + rear corner) ------------------------------
  const indL = keep(makeLampLens(scene, `${tag}_indL`, [1.0, 0.52, 0.06], 0.25));
  const indR = keep(makeLampLens(scene, `${tag}_indR`, [1.0, 0.52, 0.06], 0.25));
  refs.indicatorL = indL;
  refs.indicatorR = indR;
  for (const [side, mat] of [[-1, indL], [1, indR]] as const) {
    const f = lampBar(scene, head, `${tag}_indF${side}`, 0.07, 0.024, 0.016,
      [side * hw * 0.74, topY * 0.36, noseZ - 0.12], mat as BABYLON.PBRMaterial, 0.0, side * -0.2);
    const r = lampBar(scene, head, `${tag}_indR${side}`, 0.075, 0.045, 0.016,
      [side * hw * 0.76, topY * 0.36, tailZ + 0.12], mat as BABYLON.PBRMaterial);
    refs.addedMeshes.push(f, r);
  }

  // --- reverse lamps --------------------------------------------------------
  const rev = keep(makeLampLens(scene, `${tag}_reverse`, [1.0, 0.98, 0.92], 0.0));
  refs.reverse = rev;
  for (const side of [-1, 1]) {
    const r = lampBar(scene, head, `${tag}_rev${side}`, 0.13, 0.036, 0.02,
      [side * hw * 0.24, topY * 0.37, tailZ + 0.12], rev);
    refs.addedMeshes.push(r);
  }

  // --- carbon aero, fitted to the measured body -----------------------------
  const carbon = keep(makeCarbon(scene, `${tag}_carbon`));
  const splitter = foiledBox(scene, `${tag}_splitter`, hw * 1.62, 0.018, 0.18, 0.07);
  splitter.position.set(0, lowY + 0.07, noseZ - 0.20);
  const skirtL = foiledBox(scene, `${tag}_skirtL`, 0.05, 0.045, len * 0.36, 0.012);
  skirtL.position.set(-hw * 0.97, lowY + 0.17, 0.02);
  const skirtR = foiledBox(scene, `${tag}_skirtR`, 0.05, 0.045, len * 0.36, 0.012);
  skirtR.position.set(hw * 0.97, lowY + 0.17, 0.02);
  const diffuser = foiledBox(scene, `${tag}_diffuser`, hw * 1.34, 0.055, 0.20, 0.06);
  diffuser.position.set(0, lowY + 0.19, tailZ + 0.20);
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
    st.position.set(i * hw * 0.27, lowY + 0.19, tailZ + 0.21);
    st.material = carbon;
    st.parent = head;
    st.isPickable = false;
    refs.addedMeshes.push(st);
    refs.parts.strakes.push(st);
  }

  // --- exhaust tips in the diffuser -----------------------------------------
  const chrome = keep(makeChrome(scene, `${tag}_exhaust`));
  for (const side of [-1, 1]) {
    const tip = BABYLON.MeshBuilder.CreateCylinder(`${tag}_tip${side}`,
      { diameterTop: 0.095, diameterBottom: 0.088, height: 0.16, tessellation: 14 }, scene);
    tip.rotation.x = Math.PI / 2;
    tip.rotation.z = side * 0.06;
    tip.position.set(side * hw * 0.26, lowY + 0.30, tailZ + 0.06);
    tip.material = chrome;
    tip.parent = head;
    tip.isPickable = false;
    refs.addedMeshes.push(tip);
    refs.parts.exhaust.push(tip);
  }

  // --- brake discs: measured hub positions where the model has wheel nodes ---
  const discMat = keep(makeBrakeDisc(scene, tag));
  refs.disc = discMat;

  if (shadowGen) {
    for (const m of refs.addedMeshes) shadowGen.addShadowCaster(m, false);
  }
  return refs;
}
