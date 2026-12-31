import * as THREE from 'three';
import { CONFIG, clamp, damp, dampAngle, lerp, smoothstep, wrapPi } from '../config';
import type { Heightfield } from '../world/heightfield';
import { resolveColliders } from '../world/collision';
import type { CircleObstacle } from '../world/props';
import { person, type KitPersonBones } from '../render/kit/person.js';
import { MixamoCharacter } from './mixamo';

/*
 * The samurai protagonist (Phase 1.17): a real animated character replacing
 * the old capsule placeholder. Built from the vendored kit `person()` sculpt
 * (1.8 m skinned human, named bones) dressed to the reference sheet:
 * topknot + temple strands, stubble beard, brows and blinking eyes, navy
 * wrapped top, lamellar shoulder/forearm/shin guards with blue cord, rope
 * belt with swinging ends, wide trousers, straw sandals, a katana on the
 * back and a short sword at the left hip.
 *
 * Movement physics is UNCHANGED (camera-relative WASD, walk/sprint, gravity,
 * slope speed, obstacle push-out — see update()). Only presentation changed:
 * a procedural locomotion rig drives the bones. Legs use two-bone IK with
 * world-locked foot plants (a planted foot's target never moves in world
 * space, so feet cannot skate), the gait phase advances by centimetres
 * actually travelled (plus turning), and hips/shoulders counter-rotate.
 * All animation numbers live in CONFIG.playerAnim.
 *
 * If the kit sculpt ever fails to build, a capsule fallback (the old
 * placeholder silhouette) is used so the game never breaks.
 */

const FALLBACK_MAT = {
  robe: new THREE.MeshStandardMaterial({ color: '#3a4a6b', roughness: 0.85 }),
  robeDark: new THREE.MeshStandardMaterial({ color: '#2c3850', roughness: 0.9 }),
  sash: new THREE.MeshStandardMaterial({ color: '#a33327', roughness: 0.8 }),
  skin: new THREE.MeshStandardMaterial({ color: '#e8c39a', roughness: 0.7 }),
  straw: new THREE.MeshStandardMaterial({ color: '#c9a86a', roughness: 1 }),
  steel: new THREE.MeshStandardMaterial({ color: '#cfd6dd', roughness: 0.35, metalness: 0.85 }),
  scabbard: new THREE.MeshStandardMaterial({ color: '#5a2320', roughness: 0.6 }),
};

/* ------------------------- procedural canvas textures ------------------------- */

function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, repeat = 1): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null; // headless harness: plain materials only
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;
  draw(g, size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Skin: warm base, pores, slight redness blotches (multiplied by material colour). */
function skinTexture() {
  return canvasTexture(256, (g, s) => {
    const rnd = makeRng(101);
    g.fillStyle = '#e8cdb0';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(150,105,75,${0.05 + rnd() * 0.12})`;
      g.beginPath();
      g.arc(rnd() * s, rnd() * s, 0.6 + rnd() * 1.8, 0, 7);
      g.fill();
    }
    for (let i = 0; i < 46; i++) {
      g.fillStyle = `rgba(185,110,90,${0.05 + rnd() * 0.09})`;
      g.beginPath();
      g.ellipse(rnd() * s, rnd() * s, 6 + rnd() * 18, 4 + rnd() * 12, rnd() * 3, 0, 7);
      g.fill();
    }
  }, 4);
}

/** Cloth: light base with vertical fold streaks + weave speckle (tinted by material). */
function clothTexture(seed = 202) {
  return canvasTexture(256, (g, s) => {
    const rnd = makeRng(seed);
    g.fillStyle = '#c9ced6';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 70; i++) {
      const x = rnd() * s;
      const w = 2 + rnd() * 9;
      const grad = g.createLinearGradient(x, 0, x + w, 0);
      const dark = rnd() > 0.42;
      grad.addColorStop(0, 'rgba(70,76,90,0)');
      grad.addColorStop(0.5, dark ? `rgba(70,76,90,${0.16 + rnd() * 0.22})` : `rgba(240,244,250,${0.12 + rnd() * 0.15})`);
      grad.addColorStop(1, 'rgba(70,76,90,0)');
      g.fillStyle = grad;
      g.fillRect(x, 0, w, s);
    }
    for (let i = 0; i < 1600; i++) {
      g.fillStyle = `rgba(60,66,78,${0.05 + rnd() * 0.1})`;
      g.fillRect(rnd() * s, rnd() * s, 1.4, 1.4);
    }
  }, 3);
}

/** Worn leather: scuffs and scratches. */
function leatherTexture() {
  return canvasTexture(256, (g, s) => {
    const rnd = makeRng(303);
    g.fillStyle = '#c4a98d';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 120; i++) {
      g.strokeStyle = `rgba(88,62,42,${0.12 + rnd() * 0.25})`;
      g.lineWidth = 0.7 + rnd() * 1.4;
      g.beginPath();
      const x = rnd() * s, y = rnd() * s;
      g.moveTo(x, y);
      g.lineTo(x + (rnd() - 0.5) * 44, y + (rnd() - 0.5) * 44);
      g.stroke();
    }
    for (let i = 0; i < 700; i++) {
      g.fillStyle = `rgba(70,48,32,${0.06 + rnd() * 0.12})`;
      g.fillRect(rnd() * s, rnd() * s, 1.6, 1.6);
    }
  }, 2);
}

/** Lamellar plates: horizontal lacing bands + rivet rows. */
function lamellarTexture() {
  return canvasTexture(256, (g, s) => {
    const rnd = makeRng(404);
    g.fillStyle = '#a8adb4';
    g.fillRect(0, 0, s, s);
    const rows = 6;
    for (let r = 0; r < rows; r++) {
      const y = (r * s) / rows;
      const grad = g.createLinearGradient(0, y, 0, y + s / rows);
      grad.addColorStop(0, 'rgba(40,44,52,0.55)');
      grad.addColorStop(0.18, 'rgba(40,44,52,0)');
      grad.addColorStop(0.85, 'rgba(235,240,246,0.10)');
      grad.addColorStop(1, 'rgba(40,44,52,0.35)');
      g.fillStyle = grad;
      g.fillRect(0, y, s, s / rows);
      for (let x = 8; x < s; x += 18) {
        g.fillStyle = 'rgba(30,32,38,0.8)';
        g.beginPath();
        g.arc(x, y + s / rows - 3, 1.7, 0, 7);
        g.fill();
        g.fillStyle = 'rgba(240,244,248,0.5)';
        g.beginPath();
        g.arc(x - 0.4, y + s / rows - 3.6, 0.7, 0, 7);
        g.fill();
      }
    }
    for (let i = 0; i < 500; i++) {
      g.fillStyle = `rgba(50,54,62,${0.05 + rnd() * 0.12})`;
      g.fillRect(rnd() * s, rnd() * s, 1.5, 1.5);
    }
  }, 2);
}

/** Hair: combed vertical streaks. */
function hairTexture() {
  return canvasTexture(128, (g, s) => {
    const rnd = makeRng(505);
    g.fillStyle = '#8d847c';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 220; i++) {
      g.strokeStyle = `rgba(28,22,18,${0.15 + rnd() * 0.3})`;
      g.lineWidth = 0.8 + rnd();
      const x = rnd() * s;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + (rnd() - 0.5) * 5, s);
      g.stroke();
    }
  }, 2);
}

/** Beard alpha: sparse white speckle on black (alphaMap). */
function beardAlphaTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  if (!g) return null;
  const rnd = makeRng(606);
  g.fillStyle = '#000';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 3800; i++) {
    g.fillStyle = `rgba(255,255,255,${0.5 + rnd() * 0.5})`;
    g.fillRect(rnd() * 128, rnd() * 128, 1.6, 2.6);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/* ------------------------------- mesh helpers ------------------------------- */

function addMesh(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  pos?: [number, number, number],
  rot?: [number, number, number],
  scale?: [number, number, number],
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  if (pos) m.position.set(pos[0], pos[1], pos[2]);
  if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
  if (scale) m.scale.set(scale[0], scale[1], scale[2]);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** Tapered cylinder stretched between two bone-local points (a -> b). */
function limbMesh(
  parent: THREE.Object3D,
  a: THREE.Vector3,
  b: THREE.Vector3,
  rA: number,
  rB: number,
  mat: THREE.Material,
  opts: { open?: boolean; seg?: number } = {},
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(rB, rA, len, opts.seg ?? 12, 1, opts.open ?? false);
  const m = new THREE.Mesh(geo, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/* --------------------------------- rig types --------------------------------- */

export interface FootRig {
  side: 1 | -1; // +1 = character left (model +x), -1 = right
  leg: THREE.Bone;
  shin: THREE.Bone;
  foot: THREE.Bone;
  thighDir: THREE.Vector3; // rest direction hip->knee, in leg-bone space
  shinDir: THREE.Vector3; // rest direction knee->ankle, in shin-bone space
  offset: number; // gait phase offset (0 for L, PI for R)
  prevU: number; // previous cycle position 0..1
  // world-space foot targets
  plant: THREE.Vector3; // locked stance spot (ground point)
  plantYaw: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  toYaw: number;
  swinging: boolean;
  pendingCapture: boolean;
  hasPlantActual: boolean;
  plantActual: THREE.Vector3; // actual foot-bone world pos at touchdown
  targetWorld: THREE.Vector3; // ankle target this frame (world)
  gaitTarget: THREE.Vector3;
  actualWorld: THREE.Vector3; // ankle (foot bone) world pos after IK
  pitch: number; // desired foot pitch (model space, rad)
  roll: number;
  yawOff: number; // desired foot yaw relative to body yaw
  isStance: boolean;
  preLegQ: THREE.Quaternion;
  preShinQ: THREE.Quaternion;
  preFootQ: THREE.Quaternion;
  // --- external (Mixamo) clip-driven planting; unused by the samurai rig ---
  prevFootPos?: THREE.Vector3; // clip ankle world pos last frame
  hasPrev?: boolean;
  stanceLock?: boolean; // true while this foot is world-locked in stance
  clearMin?: number; // rolling minimum ankle clearance (this foot's stance level)
  footRestQ?: THREE.Quaternion | null; // rest orientation in ikRoot space
}

interface EyeRig {
  group: THREE.Group; // scaled on Y to blink
  iris: THREE.Group;
  baseZ: number;
}

interface BeltEnd {
  j1: THREE.Group;
  j2: THREE.Group;
  j3: THREE.Group;
  side: 1 | -1;
}

interface ClothSway {
  obj: THREE.Object3D;
  base: THREE.Euler;
  ampX: number;
  ampZ: number;
  freq: number;
  phase: number;
}

interface SamuraiRig {
  root: THREE.Group;
  bones: KitPersonBones;
  feet: [FootRig, FootRig]; // [L, R]
  eyes: [EyeRig, EyeRig];
  beltEnds: BeltEnd[];
  sways: ClothSway[];
  legLen1: number;
  legLen2: number;
  backSword: THREE.Group;
  hipsRestY: number;
}

/* ---------------------------------- temps ---------------------------------- */

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _qRoot = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const DOWN = new THREE.Vector3(0, -1, 0);
const TWO_PI = Math.PI * 2;

/* ---------------------------------- Player ---------------------------------- */

export class Player {
  readonly group = new THREE.Group();
  private body = new THREE.Group();
  /** Feet position (or saddle point while mounted). */
  readonly pos = new THREE.Vector3(CONFIG.spawn.x, 0, CONFIG.spawn.z);
  yaw = Math.PI;
  speed = 0; // current horizontal speed (debug readout)
  grounded = true;
  mounted = false;
  // Phase 1.21 collision diagnostics (debug overlay).
  collisionHits = 0; // colliders pushed against last frame
  falls = 0; // fall-through respawns this session
  boundsHit = false; // last frame clamped by the world bound
  /** Animation state label for the debug overlay (idle/walking/...). */
  animLabel = 'idle';
  /** Total drawn triangles of the character (budget check, dev readout). */
  triangleCount = 0;

  private vel = new THREE.Vector3();
  private vy = 0;
  private lastValid = new THREE.Vector3(); // last grounded spot (fall respawn)
  private lastValidY = 0;
  private fallGrace = 0; // frames since spawn/land where a fall is ignored
  private time = 0;
  private prevPos = new THREE.Vector3();
  private prevYaw = Math.PI;
  private prevVel = new THREE.Vector3();
  private lastNow = 0;

  // fallback capsule presentation (only if the sculpt fails to build)
  private bobPhase = 0;
  private capLean = 0;

  private rig: SamuraiRig | null = null;

  // --- external Mixamo character (Phase 1.19, async; samurai is fallback) ---
  private ext: MixamoCharacter | null = null;
  private extActive = false;
  private activeFeet: FootRig[] = [];
  private ikRoot: THREE.Object3D | null = null;
  private curLegLen1 = 0;
  private curLegLen2 = 0;
  private extWorldScale = 1; // ext wrapper scale (ikRoot units -> world metres)

  // --- samurai animation state ---
  private gaitPhase = 0;
  private gaitAmp = 0; // 0 idle .. 1 full gait (blended ~blendTime)
  private strideCur: number = CONFIG.playerAnim.walkStride;
  private dutyCur: number = CONFIG.playerAnim.dutyWalk;
  private sprintT = 0;
  private speedSm = 0;
  private yawRateSm = 0;
  private accelFwdSm = 0;
  private airBlend = 0;
  private landTimer = 0;
  private idleBlend = 1;
  private wasGrounded = true;
  private stepYawCur = Math.PI;
  private lookTarget: THREE.Vector3 | null = null;
  private headWorldPrev = new THREE.Vector3(0, 1.6, 0);
  private headQuatPrev = new THREE.Quaternion();
  private blinkTimer = 3;
  private blinkT = -1;
  private gazeTimer = 1;
  private gazeYaw = 0;
  private gazePitch = 0;
  private gazeYawT = 0;
  private gazePitchT = 0;
  private beltX = 0;
  private beltZ = 0;

  constructor(heights: Heightfield) {
    this.group.add(this.body);
    this.lastNow = performance.now() / 1000;
    try {
      this.rig = this.buildSamurai();
      this.body.add(this.rig.root);
    } catch (err) {
      console.warn('[player] samurai sculpt failed, capsule fallback:', err);
      this.rig = null;
      this.buildFallback();
    }
    if (this.rig) {
      this.activeFeet = this.rig.feet;
      this.ikRoot = this.rig.root;
      this.curLegLen1 = this.rig.legLen1;
      this.curLegLen2 = this.rig.legLen2;
    }
    this.pos.y = heights.heightAt(this.pos.x, this.pos.z);
    this.resetFeet(heights);
    this.group.position.copy(this.pos);
    this.group.rotation.set(0, this.yaw, 0);
    this.prevPos.copy(this.pos);
    this.prevYaw = this.yaw;
    this.body.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.SkinnedMesh) {
        const g = o.geometry;
        this.triangleCount += Math.round((g.index ? g.index.count : g.getAttribute('position').count) / 3);
      }
    });

    // External Mixamo character (assets/mixamo/): loads async in the
    // background; the samurai (or capsule fallback) stays visible until
    // the GLB + clips are ready, then swaps in seamlessly.
    this.ext = new MixamoCharacter();
    const extHeights = heights;
    this.ext.load().then((ok) => {
      if (!ok || !this.ext || !this.ext.root) return;
      this.extActive = true;
      this.body.add(this.ext.root);
      this.body.children.forEach((c) => {
        if (c !== this.ext!.root) c.visible = false;
      });
      this.activeFeet = this.ext.feet;
      this.ikRoot = this.ext.root;
      this.curLegLen1 = this.ext.legLen1;
      this.curLegLen2 = this.ext.legLen2;
      this.extWorldScale = this.ext.worldScale;
      this.resetFeet(extHeights);
      this.triangleCount = 0;
      this.ext.root.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.SkinnedMesh) {
          const g = o.geometry;
          this.triangleCount += Math.round((g.index ? g.index.count : g.getAttribute('position').count) / 3);
        }
      });
    }).catch((err) => console.warn('[player] mixamo activation failed, fallback stays:', err));
  }

  /* ------------------------------ samurai build ------------------------------ */

  private buildSamurai(): SamuraiRig {
    const cfg = CONFIG.playerAnim;
    const skinTex = skinTexture();
    const coatTex = clothTexture(202);
    const trouserTex = clothTexture(707);
    const hairTex = hairTexture();
    const leatherTex = leatherTexture();
    const lamellarTex = lamellarTexture();
    const sashTex = clothTexture(909);
    const beardAlpha = beardAlphaTexture();
    const skinMat = new THREE.MeshStandardMaterial({
      color: '#c48b5f', ...(skinTex ? { map: skinTex, bumpMap: skinTex, bumpScale: 0.25 } : {}), roughness: 0.5, metalness: 0, envMapIntensity: 0.65, side: THREE.DoubleSide,
    });
    const coatMat = new THREE.MeshPhysicalMaterial({
      color: '#1b2436', ...(coatTex ? { map: coatTex, bumpMap: coatTex, bumpScale: 0.4 } : {}), roughness: 0.88, envMapIntensity: 0.55,
      sheen: 0.55, sheenRoughness: 0.5, sheenColor: new THREE.Color('#7d8fb5'),
    });
    const trouserMat = new THREE.MeshPhysicalMaterial({
      color: '#15171d', ...(trouserTex ? { map: trouserTex, bumpMap: trouserTex, bumpScale: 0.4 } : {}), roughness: 0.92, envMapIntensity: 0.5,
      sheen: 0.45, sheenRoughness: 0.55, sheenColor: new THREE.Color('#6d7ea6'), side: THREE.DoubleSide,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: '#241c17', ...(hairTex ? { map: hairTex, bumpMap: hairTex, bumpScale: 0.3 } : {}), roughness: 0.55, envMapIntensity: 0.7,
    });
    const bootsMat = new THREE.MeshStandardMaterial({ color: '#321f14', roughness: 0.8 });
    const solesMat = new THREE.MeshStandardMaterial({ color: '#191512', roughness: 0.95 });
    const leatherMat = new THREE.MeshStandardMaterial({
      color: '#54382a', ...(leatherTex ? { map: leatherTex, bumpMap: leatherTex, bumpScale: 0.6 } : {}), roughness: 0.68, envMapIntensity: 0.5,
    });
    const lamellarMat = new THREE.MeshStandardMaterial({
      color: '#363c44', ...(lamellarTex ? { map: lamellarTex, bumpMap: lamellarTex, bumpScale: 0.5 } : {}), roughness: 0.42, metalness: 0.65,
      envMapIntensity: 1.15, side: THREE.DoubleSide,
    });
    const steelMat = new THREE.MeshStandardMaterial({ color: '#9aa1a8', roughness: 0.3, metalness: 0.85, envMapIntensity: 1.1 });
    const darkSteelMat = new THREE.MeshStandardMaterial({ color: '#4c5258', roughness: 0.45, metalness: 0.7, envMapIntensity: 0.7 });
    const cordMat = new THREE.MeshStandardMaterial({ color: '#3a5a94', roughness: 0.8 });
    const ropeMat = new THREE.MeshStandardMaterial({ color: '#ac8a52', roughness: 1 });
    const ropeDarkMat = new THREE.MeshStandardMaterial({ color: '#77603e', roughness: 1 });
    const strawMat = new THREE.MeshStandardMaterial({ color: '#bb9858', roughness: 1 });
    const sashMat = new THREE.MeshPhysicalMaterial({ color: '#161d2c', ...(sashTex ? { map: sashTex, bumpMap: sashTex, bumpScale: 0.35 } : {}), roughness: 0.92, envMapIntensity: 0.5, sheen: 0.4, sheenRoughness: 0.55, sheenColor: new THREE.Color('#6d7ea6'), side: THREE.DoubleSide });
    const scabbardMat = new THREE.MeshStandardMaterial({ color: '#241a17', roughness: 0.4, metalness: 0.15, envMapIntensity: 0.85 });
    const dustyMat = new THREE.MeshStandardMaterial({ color: '#57503f', ...(trouserTex ? { map: trouserTex, bumpMap: trouserTex, bumpScale: 0.4 } : {}), roughness: 1, side: THREE.DoubleSide });
    const beardMat = new THREE.MeshStandardMaterial({
      color: '#2a2019', roughness: 1, ...(beardAlpha ? { alphaMap: beardAlpha } : {}),
      transparent: !!beardAlpha, alphaTest: beardAlpha ? 0.28 : 0,
    });

    const { root, bones } = person(
      { skin: skinMat, coat: coatMat, trousers: trouserMat, hair: hairMat, boots: bootsMat, soles: solesMat },
      { detail: cfg.detail, seed: 7, thin: false },
    );

    // Trim: remove boots/soles (replaced by sandals + bare feet) and the
    // duplicated hair shells (keep the slicked-back base cap: samurai hair).
    let hairGeo: THREE.BufferGeometry | null = null;
    root.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh && (o.material as THREE.Material) === hairMat) hairGeo = o.geometry;
    });
    const remove: THREE.Object3D[] = [];
    root.traverse((o) => {
      if (!(o instanceof THREE.SkinnedMesh)) return;
      const m = o.material as THREE.Material;
      if (m === bootsMat || m === solesMat) remove.push(o);
      else if (hairGeo && o.geometry === hairGeo && m !== hairMat) remove.push(o);
    });
    for (const o of remove) {
      o.parent?.remove(o);
      if (o instanceof THREE.SkinnedMesh) {
        const m = o.material as THREE.Material;
        if (m === bootsMat || m === solesMat) o.geometry.dispose();
        (Array.isArray(m) ? m : [m]).forEach((mm) => mm.dispose());
      }
    }

    const sways: ClothSway[] = [];
    const beltEnds: BeltEnd[] = [];

    /* ---- head: topknot, temple strands, beard, brows, eyes ---- */
    const head = bones.head;
    // topknot bun leaning back + tie + hairpin
    {
      const knot = new THREE.Group();
      knot.position.set(0, 0.205, -0.04);
      knot.rotation.x = -0.55;
      head.add(knot);
      addMesh(knot, new THREE.SphereGeometry(0.04, 9, 7), hairMat, [0, 0, 0], undefined, [1, 0.85, 1.3]);
      addMesh(knot, new THREE.SphereGeometry(0.026, 8, 6), hairMat, [0, 0.022, -0.024], undefined, [1, 0.9, 1.1]);
      addMesh(knot, new THREE.TorusGeometry(0.034, 0.0085, 6, 12), cordMat, [0, -0.006, 0.004], [Math.PI / 2 - 0.4, 0, 0]);
      const pin = addMesh(knot, new THREE.CylinderGeometry(0.0035, 0.0035, 0.11, 6), steelMat, [0, 0.012, -0.012], [0.5, 0, Math.PI / 2 - 0.25]);
      pin.castShadow = false;
    }
    // loose temple strands
    for (const s of [1, -1] as const) {
      limbMesh(head, V3(s * 0.066, 0.075, 0.042), V3(s * 0.08, 0.02, 0.032), 0.007, 0.002, hairMat, { seg: 6 });
      limbMesh(head, V3(s * 0.058, 0.09, 0.052), V3(s * 0.072, 0.015, 0.048), 0.0075, 0.002, hairMat, { seg: 6 });
    }
    // stubble beard: patchy shell over jaw + moustache wisps
    {
      const beardGeo = new THREE.SphereGeometry(0.064, 12, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5);
      const beard = addMesh(head, beardGeo, beardMat, [0, 0.042, 0.014], [-0.12, 0, 0], [1.02, 0.74, 1.04]);
      beard.castShadow = false;
      for (const s of [1, -1] as const) {
        limbMesh(head, V3(s * 0.003, 0.032, 0.089), V3(s * 0.026, 0.021, 0.084), 0.006, 0.0028, beardMat, { seg: 6 });
      }
    }
    // stern brows (inner ends lowered) + straight mouth line
    const browMat = new THREE.MeshStandardMaterial({ color: '#1d1611', roughness: 0.9 });
    for (const s of [1, -1] as const) {
      const brow = addMesh(head, new THREE.BoxGeometry(0.044, 0.011, 0.008), browMat, [s * 0.033, 0.107, 0.088], [0.15, s * -0.25, s * -0.45]);
      brow.castShadow = false;
      const mouth = addMesh(head, new THREE.BoxGeometry(0.032, 0.0045, 0.004), browMat, [0, 0.024, 0.078], [0.35, 0, 0]);
      mouth.castShadow = false;
    }
    // eyes: white + iris/pupil groups (blink scales the group on Y)
    const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: '#e9e3d5', roughness: 0.3, envMapIntensity: 0.5 });
    const irisMat = new THREE.MeshStandardMaterial({ color: '#3a2413', roughness: 0.25 });
    const pupilMat = new THREE.MeshStandardMaterial({ color: '#0d0b09', roughness: 0.25 });
    const eyes: [EyeRig, EyeRig] = [] as unknown as [EyeRig, EyeRig];
    for (const s of [1, -1] as const) {
      const g = new THREE.Group();
      g.position.set(s * 0.031, 0.086, 0.09);
      head.add(g);
      const white = new THREE.Mesh(new THREE.SphereGeometry(0.013, 10, 7), eyeWhiteMat);
      white.scale.set(1.2, 0.68, 0.45);
      g.add(white);
      const iris = new THREE.Group();
      iris.position.set(0, 0, 0.0042);
      g.add(iris);
      const irisM = new THREE.Mesh(new THREE.SphereGeometry(0.0082, 8, 6), irisMat);
      irisM.scale.set(1, 1, 0.45);
      iris.add(irisM);
      const pupilM = new THREE.Mesh(new THREE.SphereGeometry(0.0038, 7, 5), pupilMat);
      pupilM.scale.set(1, 1, 0.4);
      pupilM.position.z = 0.0032;
      iris.add(pupilM);
      eyes[s === 1 ? 0 : 1] = { group: g, iris, baseZ: 0.0042 };
    }

    /* ---- chest: cuirass (open front), baldric strap, back katana ---- */
    const chest = bones.chest;
    {
      const plateGeo = new THREE.CylinderGeometry(0.205, 0.22, 0.37, 20, 1, true, 0.62, Math.PI * 2 - 1.24);
      const plate = addMesh(chest, plateGeo, lamellarMat, [0, -0.015, -0.004], undefined, [1, 1, 0.76]);
      plate.receiveShadow = true;
      // diagonal chest strap (the wrap's edge / baldric)
      addMesh(chest, new THREE.BoxGeometry(0.085, 0.44, 0.02), leatherMat, [0.045, -0.02, 0.155], [0.1, 0, 0.62]);
      // shoulder straps over the plate
      for (const s of [1, -1] as const) {
        addMesh(chest, new THREE.BoxGeometry(0.055, 0.2, 0.016), leatherMat, [s * 0.115, 0.13, 0.055], [0.5, 0, s * -0.35]);
      }
    }
    // bare muscular chest over the coat front (sheet: wrap open at chest)
    addMesh(chest, new THREE.SphereGeometry(1, 14, 10), skinMat, [0, 0.06, 0.105], [-0.1, 0, 0], [0.175, 0.12, 0.045]);
    const backSword = new THREE.Group();
    backSword.position.set(0.02, -0.14, -0.19);
    // handle up-left across the back, tip down to the opposite hip
    backSword.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-0.72, 0.58, -0.14).normalize());
    chest.add(backSword);
    {
      const scab = addMesh(backSword, new THREE.CylinderGeometry(0.022, 0.015, 0.85, 10), scabbardMat, [0, -0.12, 0]);
      scab.scale.z = 0.55;
      addMesh(backSword, new THREE.CylinderGeometry(0.047, 0.047, 0.013, 14), steelMat, [0, 0.315, 0], [Math.PI / 2, 0, 0]);
      addMesh(backSword, new THREE.CylinderGeometry(0.016, 0.017, 0.16, 10), leatherMat, [0, 0.40, 0]);
      addMesh(backSword, new THREE.SphereGeometry(0.021, 8, 6), steelMat, [0, 0.49, 0]);
      addMesh(backSword, new THREE.CylinderGeometry(0.004, 0.016, 0.07, 8), steelMat, [0, -0.575, 0]);
    }
    sways.push({ obj: backSword, base: backSword.rotation.clone(), ampX: 0.035, ampZ: 0.045, freq: 2.0, phase: 1.3 });

    /* ---- arms: lamellar shoulder guards + forearm guards with blue cord ---- */
    for (const s of [1, -1] as const) {
      const k: 'L' | 'R' = s === 1 ? 'L' : 'R';
      const arm = bones['arm' + k];
      const fore = bones['fore' + k];
      // shoulder guard: 3 stepped lamellar tiers wrapping the outer shoulder
      const centre = (s * Math.PI) / 2;
      const tiers: [number, number][] = [[0.114, -0.03], [0.129, -0.095], [0.144, -0.16]];
      for (const [r, y] of tiers) {
        const tierGeo = new THREE.CylinderGeometry(r, r + 0.009, 0.06, 14, 1, true, centre - 1.05, 2.1);
        addMesh(arm, tierGeo, lamellarMat, [s * 0.006, y, -0.002]);
      }
      addMesh(arm, new THREE.SphereGeometry(1, 11, 6), lamellarMat, [s * 0.018, 0.012, -0.002], undefined, [0.118, 0.046, 0.118]);
      // bare muscular upper arm + forearm bridge (short-sleeve read)
      limbMesh(arm, V3(s * 0.01, -0.025, 0.001), V3(s * 0.048, -0.175, -0.002), 0.082, 0.062, skinMat, { open: true, seg: 12 });
      limbMesh(fore, V3(s * 0.004, -0.005, 0), V3(s * 0.014, -0.04, 0.002), 0.062, 0.069, skinMat, { open: true, seg: 12 });
      // forearm guard wrist-to-elbow + blue cord bands
      const fa = V3(s * 0.012, -0.03, 0.002);
      const fb = V3(s * 0.047, -0.225, 0.028);
      limbMesh(fore, fa, fb, 0.07, 0.055, lamellarMat, { open: true, seg: 14 });
      for (const t of [0.16, 0.86]) {
        const a = fa.clone().lerp(fb, t - 0.07);
        const b = fa.clone().lerp(fb, t + 0.07);
        const rA = lerp(0.07, 0.055, t - 0.07) + 0.004;
        const rB = lerp(0.07, 0.055, t + 0.07) + 0.004;
        limbMesh(fore, a, b, rA, rB, cordMat, { open: true, seg: 14 });
      }
    }

    /* ---- hips: sash band, rope belt with animated ends, short sword ---- */
    const hips = bones.hips;
    {
      const sashGeo = new THREE.CylinderGeometry(0.196, 0.204, 0.115, 22, 1, true);
      addMesh(hips, sashGeo, sashMat, [0, 0.002, 0], undefined, [1.08, 1, 0.82]);
      addMesh(hips, new THREE.TorusGeometry(0.19, 0.023, 7, 20), ropeMat, [0, 0.048, 0], [Math.PI / 2, 0, 0], [1.12, 0.86, 1]);
      addMesh(hips, new THREE.TorusGeometry(0.196, 0.013, 6, 20), ropeDarkMat, [0, 0.012, 0], [Math.PI / 2, 0, 0], [1.12, 0.86, 1]);
      addMesh(hips, new THREE.SphereGeometry(1, 10, 7), ropeMat, [0, 0.032, 0.168], undefined, [0.058, 0.04, 0.034]);
      // lamellar hip flaps below the belt (sheet front skirt armour)
      for (const s of [1, -1] as const) {
        addMesh(hips, new THREE.BoxGeometry(0.17, 0.21, 0.018), lamellarMat, [s * 0.14, -0.14, 0.085], [0.1, s * 0.35, s * -0.08]);
      }
      // belt ends: 3 chained segments per side, spring-lagged in update()
      for (const s of [1, -1] as const) {
        const j1 = new THREE.Group();
        j1.position.set(s * 0.042, 0.018, 0.172);
        j1.rotation.z = s * 0.1;
        hips.add(j1);
        addMesh(j1, new THREE.BoxGeometry(0.027, 0.135, 0.009), ropeMat, [0, -0.064, 0.004]);
        const j2 = new THREE.Group();
        j2.position.set(0, -0.128, 0);
        j2.rotation.z = s * 0.14;
        j1.add(j2);
        addMesh(j2, new THREE.BoxGeometry(0.025, 0.12, 0.008), ropeMat, [0, -0.057, 0.004]);
        const j3 = new THREE.Group();
        j3.position.set(0, -0.117, 0);
        j3.rotation.z = s * 0.1;
        j2.add(j3);
        addMesh(j3, new THREE.BoxGeometry(0.022, 0.1, 0.007), ropeDarkMat, [0, -0.047, 0.003]);
        addMesh(j3, new THREE.ConeGeometry(0.016, 0.045, 8), ropeDarkMat, [0, -0.118, 0.003], [Math.PI, 0, 0]);
        beltEnds.push({ j1, j2, j3, side: s });
      }
    }
    // short sword (wakizashi) thrust through the belt at the left hip
    const shortSword = new THREE.Group();
    shortSword.position.set(0.20, 0.02, 0.05);
    // grip forward at the left hand, scabbard trailing back along the hip
    shortSword.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0.22, 0.3, 0.93).normalize());
    hips.add(shortSword);
    {
      const scab = addMesh(shortSword, new THREE.CylinderGeometry(0.018, 0.013, 0.42, 9), scabbardMat, [0, -0.1, 0]);
      scab.scale.z = 0.55;
      addMesh(shortSword, new THREE.CylinderGeometry(0.04, 0.04, 0.011, 12), steelMat, [0, 0.16, 0], [Math.PI / 2, 0, 0]);
      addMesh(shortSword, new THREE.CylinderGeometry(0.014, 0.015, 0.115, 9), leatherMat, [0, 0.225, 0]);
      addMesh(shortSword, new THREE.SphereGeometry(0.018, 8, 6), steelMat, [0, 0.29, 0]);
    }
    sways.push({ obj: shortSword, base: shortSword.rotation.clone(), ampX: 0.03, ampZ: 0.04, freq: 2.3, phase: 2.6 });

    /* ---- legs: knee guards, shin guards + blue cord, trouser hems, feet ---- */
    const feet: [FootRig, FootRig] = [] as unknown as [FootRig, FootRig];
    for (const s of [1, -1] as const) {
      const k: 'L' | 'R' = s === 1 ? 'L' : 'R';
      const leg = bones['leg' + k];
      const shin = bones['shin' + k];
      const foot = bones['foot' + k];
      // wide gathered thigh volume tapering to the knee (hakama-like)
      limbMesh(leg, V3(0, -0.03, 0), V3(s * 0.006, -0.24, 0.006), 0.132, 0.114, trouserMat, { open: true, seg: 12 });
      limbMesh(leg, V3(s * 0.006, -0.24, 0.006), V3(s * 0.009, -0.4, 0.009), 0.114, 0.084, trouserMat, { open: true, seg: 12 });
      limbMesh(leg, V3(s * 0.009, -0.395, 0.009), V3(s * 0.01, -0.44, 0.01), 0.088, 0.08, dustyMat, { open: true, seg: 12 });
      // knee guard shell on the front of the shin joint
      addMesh(shin, new THREE.SphereGeometry(0.07, 10, 7), lamellarMat, [s * 0.004, 0.012, 0.045], [0.25, 0, 0], [1.05, 0.85, 0.66]);
      // shin guard + cord bands
      const ga = V3(s * 0.002, -0.05, 0.033);
      const gb = V3(s * 0.004, -0.35, 0.008);
      limbMesh(shin, ga, gb, 0.082, 0.064, lamellarMat, { open: true, seg: 14 });
      for (const t of [0.16, 0.86]) {
        const a = ga.clone().lerp(gb, t - 0.06);
        const b = ga.clone().lerp(gb, t + 0.06);
        limbMesh(shin, a, b, lerp(0.082, 0.064, t - 0.06) + 0.004, lerp(0.082, 0.064, t + 0.06) + 0.004, cordMat, { open: true, seg: 14 });
      }
      // gathered dusty trouser hem (lags with motion via sways)
      const hem = new THREE.Group();
      hem.position.set(s * 0.004, -0.315, -0.012);
      shin.add(hem);
      limbMesh(hem, V3(0, 0.012, 0), V3(s * 0.001, -0.055, -0.012), 0.07, 0.062, dustyMat, { open: true, seg: 14 });
      sways.push({ obj: hem, base: hem.rotation.clone(), ampX: 0.05, ampZ: 0.04, freq: 2.6, phase: s * 1.7 });
      // bare foot + toes + straw sandal with straps (boots removed above)
      const footGeo = new THREE.SphereGeometry(1, 11, 8);
      footGeo.scale(0.048, 0.03, 0.105);
      footGeo.translate(0, -0.05, 0.048);
      addMesh(foot, footGeo, skinMat);
      const toeData: [number, number, number, number][] = [
        [-0.03, -0.066, 0.128, 0.0165],
        [-0.01, -0.07, 0.142, 0.015],
        [0.011, -0.068, 0.138, 0.0135],
      ];
      for (const [tx, ty, tz, tr] of toeData) {
        addMesh(foot, new THREE.SphereGeometry(tr, 7, 5), skinMat, [tx, ty, tz], undefined, [1, 0.8, 1.15]);
      }
      const sandalGeo = new THREE.SphereGeometry(1, 11, 5);
      sandalGeo.scale(0.054, 0.009, 0.14);
      sandalGeo.translate(0, -0.081, 0.052);
      addMesh(foot, sandalGeo, strawMat);
      for (const ss of [1, -1] as const) {
        addMesh(foot, new THREE.BoxGeometry(0.016, 0.006, 0.085), leatherMat, [ss * 0.021, -0.03, 0.072], [0.35, ss * -0.55, 0]);
      }
      limbMesh(foot, V3(0, -0.075, 0.125), V3(0, -0.028, 0.075), 0.005, 0.004, leatherMat, { seg: 6 });

      feet[s === 1 ? 0 : 1] = {
        side: s, leg, shin, foot,
        thighDir: shin.position.clone().normalize(),
        shinDir: foot.position.clone().normalize(),
        offset: s === 1 ? 0 : Math.PI,
        prevU: s === 1 ? 0 : 0.5,
        plant: new THREE.Vector3(), plantYaw: Math.PI,
        from: new THREE.Vector3(), to: new THREE.Vector3(), toYaw: Math.PI,
        swinging: s === -1,
        pendingCapture: false, hasPlantActual: false,
        plantActual: new THREE.Vector3(),
        targetWorld: new THREE.Vector3(),
        gaitTarget: new THREE.Vector3(),
        actualWorld: new THREE.Vector3(),
        pitch: 0, roll: 0, yawOff: 0, isStance: true,
        preLegQ: new THREE.Quaternion(), preShinQ: new THREE.Quaternion(), preFootQ: new THREE.Quaternion(),
      };
    }

    root.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.SkinnedMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    // Phase 1.18 proportion fix: broaden shoulders/body ~16% (sheet jacked
    // build) while keeping height at 1.8 m. IK solves in model space, so
    // world-locked foot plants are unaffected by the root scale.
    root.scale.set(1.16, 1, 1.08);
    return {
      root, bones, feet, eyes, beltEnds, sways,
      legLen1: bones.shinL.position.length(),
      legLen2: bones.footL.position.length(),
      backSword,
      hipsRestY: bones.hips.position.y,
    };
  }

  /** Old capsule placeholder — only used if the samurai sculpt fails. */
  private buildFallback() {
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.85, 4, 10), FALLBACK_MAT.robe);
    torso.position.y = 1.02;
    this.body.add(torso);
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.52, 0.55, 12), FALLBACK_MAT.robeDark);
    skirt.position.y = 0.48;
    this.body.add(skirt);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 12, 10), FALLBACK_MAT.skin);
    head.position.y = 1.68;
    this.body.add(head);
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.24, 14), FALLBACK_MAT.straw);
    hat.position.y = 1.82;
    this.body.add(hat);
    const sash = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.39, 0.2, 12), FALLBACK_MAT.sash);
    sash.position.y = 0.98;
    this.body.add(sash);
    this.body.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = true;
    });
  }

  /* ------------------------------- feet state ------------------------------- */

  private resetFeet(heights: Heightfield) {
    this.gaitPhase = 0;
    this.idleBlend = 1;
    this.airBlend = 0;
    this.landTimer = 0;
    const feet = this.extActive && this.ext ? this.ext.feet : this.rig?.feet;
    if (!feet) return;
    const lx = Math.cos(this.yaw), lz = -Math.sin(this.yaw);
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    for (const foot of feet) {
      const s = foot.side;
      foot.plant.set(
        this.pos.x + lx * s * CONFIG.playerAnim.stanceWidth + fx * 0.02, 0,
        this.pos.z + lz * s * CONFIG.playerAnim.stanceWidth + fz * 0.02,
      );
      foot.plant.y = heights.heightAt(foot.plant.x, foot.plant.z);
      foot.plantYaw = this.yaw;
      foot.from.copy(foot.plant);
      foot.to.copy(foot.plant);
      foot.to.x += fx * 0.3;
      foot.to.z += fz * 0.3;
      foot.to.y = heights.heightAt(foot.to.x, foot.to.z);
      foot.toYaw = this.yaw;
      foot.prevU = ((foot.offset / TWO_PI) % 1 + 1) % 1;
      foot.swinging = foot.prevU >= this.dutyCur;
      foot.pendingCapture = true;
      foot.hasPlantActual = false;
      foot.targetWorld.copy(foot.plant);
      foot.targetWorld.y += CONFIG.playerAnim.ankleHeight;
      foot.actualWorld.copy(foot.targetWorld);
      foot.isStance = !foot.swinging;
      foot.stanceLock = false; // external rig: plants re-lock from the clip
      foot.hasPrev = false;
      foot.clearMin = Infinity;
    }
  }

  /** Camera position for eye-look (the Game feeds it every frame). */
  setLookTarget(v: THREE.Vector3 | null) {
    if (!v) {
      this.lookTarget = null;
      return;
    }
    if (!this.lookTarget) this.lookTarget = new THREE.Vector3();
    this.lookTarget.copy(v);
  }

  /** Actual ankle (foot-bone) world position for the named foot. */
  getFootActual(side: 1 | -1, out: THREE.Vector3): THREE.Vector3 {
    const foot = this.activeFeet[side === 1 ? 0 : 1];
    if (!foot) return out.copy(this.pos);
    return out.copy(foot.actualWorld);
  }

  /** Two debug lines: foot world positions + planted drift in cm. */
  footDebugText(): string {
    if (!this.activeFeet.length || this.mounted) return '';
    const lines: string[] = [];
    for (const foot of this.activeFeet) {
      const a = foot.actualWorld;
      let state = 'swing';
      if (!this.grounded) state = 'air';
      else if (foot.isStance) {
        state = foot.hasPlantActual
          ? `planted ${(Math.hypot(a.x - foot.plantActual.x, a.z - foot.plantActual.z) * 100).toFixed(1)}cm drift`
          : 'planted';
      }
      lines.push(`FOOT ${foot.side === 1 ? 'L' : 'R'} ${a.x.toFixed(2)}, ${a.y.toFixed(2)}, ${a.z.toFixed(2)} · ${state}`);
    }
    return lines.join('\n');
  }

  /* --------------------------------- update --------------------------------- */

  /**
   * @param wish   desired move direction * magnitude (0..1), world XZ (y ignored)
   * @param sprint held
   * @param jump   consume-once jump press
   */
  update(
    dt: number,
    wish: THREE.Vector3,
    sprint: boolean,
    jump: boolean,
    heights: Heightfield,
    obstacles: CircleObstacle[],
  ) {
    this.time += dt;
    const cfg = CONFIG.player;

    if (jump && this.grounded) {
      this.vy = cfg.jumpVelocity;
      this.grounded = false;
    }
    this.vy += cfg.gravity * dt;

    const wishLen = Math.hypot(wish.x, wish.z);
    let speed = sprint ? cfg.sprintSpeed : cfg.walkSpeed;
    if (wishLen > 0.01) {
      // Slope-aware: climbing steep ground slows you to a scramble.
      const dx = wish.x / wishLen;
      const dz = wish.z / wishLen;
      const rise = heights.heightAt(this.pos.x + dx * 1.6, this.pos.z + dz * 1.6) - this.pos.y;
      const slopeAlong = rise / 1.6;
      speed *= clamp(1 - Math.max(0, slopeAlong) * 1.5, 0.28, 1.12);
    }
    const tx = (wishLen > 0.01 ? wish.x : 0) * speed * Math.min(1, wishLen);
    const tz = (wishLen > 0.01 ? wish.z : 0) * speed * Math.min(1, wishLen);
    const maxDelta = cfg.acceleration * dt;
    this.vel.x += clamp(tx - this.vel.x, -maxDelta, maxDelta);
    this.vel.z += clamp(tz - this.vel.z, -maxDelta, maxDelta);

    // Phase 1.21: sweep the XZ move in substeps so a sprinting frame can
    // never tunnel through a thin fence; each substep pushes out of the
    // colliders and checks that the ground is still climbable (step-up
    // 0.35 m, max slope 45 deg) — steeper ground slides sideways.
    const R = cfg.radius ?? 0.35;
    const STEP = cfg.stepUp ?? 0.35;
    this.collisionHits = 0;
    this.boundsHit = false;
    const wasG = this.grounded;
    const mx = this.vel.x * dt;
    const mz = this.vel.z * dt;
    const dist = Math.hypot(mx, mz);
    const steps = Math.max(1, Math.ceil(dist / 0.15));
    const sx = dist > 0 ? mx / steps : 0;
    const sz = dist > 0 ? mz / steps : 0;
    for (let i = 0; i < steps; i++) {
      const px = this.pos.x;
      const pz = this.pos.z;
      this.pos.x += sx;
      this.pos.z += sz;
      if (wasG && this.vy <= 0.5) {
        const rise = heights.heightAt(this.pos.x, this.pos.z) - this.pos.y;
        if (rise > STEP + 0.2) {
          const run = Math.max(0.01, Math.hypot(sx, sz));
          const nx = sx / run;
          const nz = sz / run;
          const gFwd = heights.heightAt(this.pos.x + nx * 0.5, this.pos.z + nz * 0.5) - this.pos.y;
          const gBack = heights.heightAt(this.pos.x - nx * 0.5, this.pos.z - nz * 0.5) - this.pos.y;
          const alongSlope = (gFwd - gBack) / 1.0; // rise over 1 m along move dir
          if (Math.abs(alongSlope) > 0.15) {
            // Steep face: slide sideways (downhill-ish) instead of climbing.
            this.pos.x = px + -nz * STEP * 0.3;
            this.pos.z = pz + nx * STEP * 0.3;
          } else {
            this.pos.x = px;
            this.pos.z = pz;
          }
          this.collisionHits++;
          continue;
        }
      }
      this.collisionHits += resolveColliders(this.pos, R, this.pos.y);
    }
    void obstacles; // legacy props obstacles replaced by collision.ts (Phase 1.21)

    // Soft world bound (hard clamp + debug flag).
    const bd = Math.hypot(this.pos.x, this.pos.z);
    if (bd > CONFIG.world.bound) {
      const s = CONFIG.world.bound / bd;
      this.pos.x *= s;
      this.pos.z *= s;
      this.boundsHit = true;
    }

    // Vertical: fall-through guard FIRST (feet far below the surface =
    // glitch/teleport, not a landing), then fall/land/snap.
    const wasGrounded = this.grounded;
    this.pos.y += this.vy * dt;
    const gy = heights.heightAt(this.pos.x, this.pos.z);
    if (this.fallGrace <= 0 && this.pos.y < gy - (cfg.fallDrop ?? 2)) {
      console.warn(
        `[player] fall-through at (${this.pos.x.toFixed(1)}, ${this.pos.y.toFixed(1)}, ${this.pos.z.toFixed(1)}), ground=${gy.toFixed(1)} — respawn at (${this.lastValid.x.toFixed(1)}, ${this.lastValidY.toFixed(1)}, ${this.lastValid.z.toFixed(1)})`,
      );
      this.falls++;
      this.pos.set(this.lastValid.x, heights.heightAt(this.lastValid.x, this.lastValid.z), this.lastValid.z);
      this.vel.set(0, 0, 0);
      this.vy = 0;
      this.grounded = true;
      this.fallGrace = 90;
    } else if (this.pos.y <= gy) {
      this.pos.y = gy;
      this.vy = 0;
      this.grounded = true;
    } else if (wasGrounded && this.vy <= 0 && this.pos.y - gy < 0.8) {
      this.pos.y = gy;
      this.grounded = true;
    } else {
      this.grounded = false;
    }

    // Phase 1.21: pin the last valid grounded spot while walking (the
    // fall-through respawn target); grace period after spawn/land/respawn.
    if (this.fallGrace > 0) this.fallGrace--;
    if (this.grounded) {
      this.lastValid.copy(this.pos);
      this.lastValidY = heights.heightAt(this.pos.x, this.pos.z);
      this.fallGrace = Math.max(this.fallGrace, 90);
    }

    this.speed = Math.hypot(this.vel.x, this.vel.z);
    if (this.speed > 0.5) {
      const targetYaw = Math.atan2(this.vel.x, this.vel.z);
      this.yaw = dampAngle(this.yaw, targetYaw, cfg.turnRate, dt);
    }

    const movedDist = Math.hypot(this.pos.x - this.prevPos.x, this.pos.z - this.prevPos.z);
    const yawDelta = wrapPi(this.yaw - this.prevYaw);

    this.group.position.set(this.pos.x, this.pos.y, this.pos.z);
    this.group.rotation.set(0, this.yaw, 0);

    if (this.extActive && this.ext) {
      this.animateExternal(dt, wish, wishLen, sprint, heights, movedDist, yawDelta);
    } else if (this.rig) {
      this.animateSamurai(dt, wish, wishLen, heights, movedDist, yawDelta);
    } else {
      // capsule fallback presentation (legacy bob/lean)
      this.bobPhase += this.speed * dt * 1.65;
      const bob = this.grounded && this.speed > 0.6 ? Math.abs(Math.sin(this.bobPhase)) * 0.07 : 0;
      const leanTarget = this.speed > 5.5 ? 0.17 : this.speed > 0.6 ? 0.06 : 0;
      this.capLean = damp(this.capLean, leanTarget, 8, dt);
      this.body.position.y = bob;
      this.body.rotation.x = this.capLean;
      const breathe = this.speed < 0.4 ? 1 + Math.sin(this.time * 1.6) * 0.012 : 1;
      this.body.scale.set(1, breathe, 1);
      this.animLabel = this.grounded ? (this.speed > 5 ? 'sprinting' : this.speed > 0.6 ? 'walking' : 'idle') : 'jumping';
    }

    this.prevPos.copy(this.pos);
    this.prevYaw = this.yaw;
    this.prevVel.copy(this.vel);
    this.lastNow = performance.now() / 1000;
  }

  /* ---------------------------- samurai animation ---------------------------- */

  private animateSamurai(
    dt: number,
    wish: THREE.Vector3,
    wishLen: number,
    heights: Heightfield,
    movedDist: number,
    yawDelta: number,
  ) {
    const rig = this.rig!;
    const b = rig.bones;
    const cfg = CONFIG.playerAnim;
    const now = performance.now() / 1000;
    const dtSafe = Math.max(dt, 0.0001);

    this.updateGaitCommon(dt, wish, wishLen, movedDist, yawDelta, heights);


    this.computeFootTargets(dt, heights, wishLen);
    this.poseTorso(dt, wishLen, yawDelta);
    this.group.updateMatrixWorld(true);
    this.applyReachAssist();
    this.body.updateMatrixWorld(true);

    for (const foot of rig.feet) {
      foot.preLegQ.copy(foot.leg.quaternion);
      foot.preShinQ.copy(foot.shin.quaternion);
      foot.preFootQ.copy(foot.foot.quaternion);
    }
    for (const foot of rig.feet) this.solveLegIK(foot);
    if (this.airBlend > 0.001) {
      for (const foot of rig.feet) this.applyAirPose(foot, this.airBlend);
    }

    this.body.updateMatrixWorld(true);
    this.updateEyes(dt, true);
    this.updateCloth(dt);

    // actual foot positions + touchdown capture (drives the foot debug readout)
    this.body.updateMatrixWorld(true);
    for (const foot of rig.feet) {
      foot.foot.getWorldPosition(foot.actualWorld);
      if (foot.pendingCapture && this.grounded && foot.isStance) {
        foot.plantActual.copy(foot.actualWorld);
        foot.pendingCapture = false;
        foot.hasPlantActual = true;
      }
    }
    b.head.getWorldPosition(this.headWorldPrev);
    b.head.getWorldQuaternion(this.headQuatPrev);
    this.lastNow = now;

    // state label
    if (!this.grounded) this.animLabel = 'jumping';
    else if (this.landTimer > 0) this.animLabel = 'landing';
    else if (this.speedSm < 0.35 && Math.abs(this.yawRateSm) > 0.3) this.animLabel = 'turning';
    else if (this.speedSm < 0.35) this.animLabel = 'idle';
    else if (this.sprintT > 0.55) this.animLabel = 'sprinting';
    else this.animLabel = 'walking';
  }

  /** Shared gait state (speed smoothing, phase by distance, land edge). */
  private updateGaitCommon(dt: number, wish: THREE.Vector3, wishLen: number, movedDist: number, yawDelta: number, heights: Heightfield) {
    const cfg = CONFIG.playerAnim;
    const dtSafe = Math.max(dt, 0.0001);
    // --- state smoothing ---
    this.speedSm = damp(this.speedSm, this.speed, 10, dt);
    const yawRate = yawDelta / dtSafe;
    this.yawRateSm = damp(this.yawRateSm, yawRate, 8, dt);
    const fwdX = Math.sin(this.yaw), fwdZ = Math.cos(this.yaw);
    const accelF = ((this.vel.x - this.prevVel.x) * fwdX + (this.vel.z - this.prevVel.z) * fwdZ) / dtSafe;
    this.accelFwdSm = damp(this.accelFwdSm, accelF, 6, dt);

    // landing edge
    if (this.grounded && !this.wasGrounded) {
      this.resetFeet(heights);
      this.landTimer = cfg.landTime;
    }
    if (!this.grounded) this.landTimer = 0;
    else this.landTimer = Math.max(0, this.landTimer - dt);
    this.wasGrounded = this.grounded;
    this.airBlend = damp(this.airBlend, this.grounded ? 0 : 1, 12, dt);

    // gait parameters from speed (walk blend 0 -> sprint blend 1)
    this.sprintT = smoothstep(CONFIG.player.walkSpeed * 0.75, CONFIG.player.sprintSpeed * 0.92, this.speedSm);
    this.strideCur = lerp(cfg.walkStride, cfg.sprintStride, this.sprintT);
    this.dutyCur = lerp(cfg.dutyWalk, cfg.dutySprint, this.sprintT);
    const gaitAmpTarget = this.grounded ? smoothstep(0.15, 1.1, this.speedSm) : 0;
    const blendLambda = 3 / Math.max(cfg.blendTime, 0.01);
    this.gaitAmp = damp(this.gaitAmp, gaitAmpTarget, blendLambda, dt);

    // --- gait phase: driven by distance actually travelled (+ turning) ---
    if (this.grounded) {
      let equiv = movedDist + Math.abs(yawDelta) * cfg.turnStepRadius;
      const anySwing = this.activeFeet.some((f) => f.prevU >= this.dutyCur);
      if (this.speedSm < 0.8 && anySwing && wishLen < 0.1) equiv += dt * cfg.settlePhaseSpeed;
      if (this.speedSm > 0.05 || Math.abs(yawDelta) > 0.0005 || equiv > 0) {
        this.gaitPhase += (equiv / this.strideCur) * TWO_PI;
      }
    }
    const idleTarget = this.grounded && this.speedSm < 0.3 && Math.abs(this.yawRateSm) < 0.25 ? 1 : 0;
    this.idleBlend = damp(this.idleBlend, idleTarget, 7, dt);

    // predicted stepping yaw (anticipates the wish direction while turning)
    const wishYaw = wishLen > 0.05 ? Math.atan2(wish.x, wish.z) : this.yaw;
    this.stepYawCur = this.yaw + clamp(wrapPi(wishYaw - this.yaw), -0.9, 0.9) * 0.75;
  }

  /** External Mixamo character frame: mixer poses the body, IK locks feet. */
  private animateExternal(
    dt: number,
    wish: THREE.Vector3,
    wishLen: number,
    sprint: boolean,
    heights: Heightfield,
    movedDist: number,
    yawDelta: number,
  ) {
    const ext = this.ext!;
    this.updateGaitCommon(dt, wish, wishLen, movedDist, yawDelta, heights);
    const wishYawDiff = wishLen > 0.05 ? wrapPi(Math.atan2(wish.x, wish.z) - this.yaw) : 0;
    ext.lookTarget = this.lookTarget;
    ext.updateMixer(dt, {
      speed: this.speedSm, grounded: this.grounded, sprintHeld: sprint, wishYawDiff, wishLen,
    });
    this.group.updateMatrixWorld(true);
    // Clip-driven planting for the external rig (the samurai gait targets
    // in computeFootTargets must NOT drive Mixamo legs — different gait):
    // a foot locks to a world plant while its clip pose has it at ground
    // level, and only locked feet are IK'd. Swing feet keep the clip pose.
    this.updateExternalFeet(dt, heights);
    this.body.updateMatrixWorld(true);
    for (const foot of this.activeFeet) {
      foot.foot.getWorldPosition(foot.actualWorld);
      if (foot.pendingCapture && this.grounded && foot.isStance) {
        foot.plantActual.copy(foot.actualWorld);
        foot.pendingCapture = false;
        foot.hasPlantActual = true;
      }
    }
    this.lastNow = performance.now() / 1000;
    if (!this.grounded) this.animLabel = ext.stateLabel;
    else if (this.landTimer > 0) this.animLabel = 'landing';
    else this.animLabel = ext.stateLabel;
  }

  /** Foot targets in world space: locked plants in stance, eased swings. */
  private computeFootTargets(_dt: number, heights: Heightfield, wishLen: number) {
    const feet = this.activeFeet;
    const cfg = CONFIG.playerAnim;
    const duty = this.dutyCur;
    const stride = this.strideCur;
    const stepH = lerp(cfg.stepHeightWalk, cfg.stepHeightSprint, this.sprintT);
    const stepYaw = this.stepYawCur;
    const lx = Math.cos(stepYaw), lz = -Math.sin(stepYaw); // local +x in world
    const fx = Math.sin(stepYaw), fz = Math.cos(stepYaw); // local +z in world
    const bodyLx = Math.cos(this.yaw), bodyLz = -Math.sin(this.yaw);
    const bodyFx = Math.sin(this.yaw), bodyFz = Math.cos(this.yaw);
    const velDirX = this.speed > 0.15 ? this.vel.x / this.speed : bodyFx;
    const velDirZ = this.speed > 0.15 ? this.vel.z / this.speed : bodyFz;

    for (const foot of feet) {
      const s = foot.side;
      const u = (((this.gaitPhase + foot.offset) / TWO_PI) % 1 + 1) % 1;
      const stance = u < duty;

      // swing start: foot crossed the duty boundary
      if (this.grounded && !foot.swinging && foot.prevU < duty && u >= duty) {
        foot.from.copy(foot.plant);
        const remDist = Math.max(0, 1 - u) * stride * (wishLen > 0.05 ? 1 : 0.35);
        const ahead = duty * stride * 0.5 * (wishLen > 0.05 ? 1 : 0.55);
        foot.to.set(
          this.pos.x + velDirX * remDist + lx * s * cfg.stanceWidth + fx * ahead,
          0,
          this.pos.z + velDirZ * remDist + lz * s * cfg.stanceWidth + fz * ahead,
        );
        foot.to.y = heights.heightAt(foot.to.x, foot.to.z);
        foot.toYaw = stepYaw;
        foot.swinging = true;
        foot.hasPlantActual = false;
      }
      // touchdown: swing foot entered stance (or wrapped around)
      if (this.grounded && foot.swinging && (u < duty || u < foot.prevU)) {
        foot.plant.copy(foot.to);
        foot.plantYaw = foot.toYaw;
        foot.swinging = false;
        foot.pendingCapture = true;
      }
      foot.isStance = this.grounded && stance && !foot.swinging;

      if (!this.grounded) {
        // airborne reference target (FK pose overrides the IK result)
        foot.gaitTarget.set(
          this.pos.x + bodyLx * s * 0.13 + bodyFx * (this.vy > 0 ? 0.16 : -0.04),
          this.pos.y + 0.32,
          this.pos.z + bodyLz * s * 0.13 + bodyFz * (this.vy > 0 ? 0.16 : -0.04),
        );
        foot.pitch = 0.35;
        foot.roll = 0;
        foot.yawOff = 0;
      } else if (stance && !foot.swinging) {
        foot.gaitTarget.copy(foot.plant);
        // ankle rises at toe-off as the foot rolls forward
        const tStance = duty > 0 ? u / duty : 0;
        foot.gaitTarget.y += cfg.ankleHeight + smoothstep(0.72, 1, tStance) * 0.07;
        foot.pitch = 0;
        foot.yawOff = wrapPi(foot.plantYaw - this.yaw);
        // slope alignment from the ground normal at the plant
        heights.normalAt(foot.plant.x, foot.plant.z, _v1);
        _v1.applyAxisAngle(_v2.set(0, 1, 0), -this.yaw); // normal to model space
        foot.pitch = clamp(Math.atan2(_v1.z, _v1.y), -0.5, 0.5) + smoothstep(0.72, 1, tStance) * 0.45;
        foot.roll = clamp(Math.atan2(-_v1.x, _v1.y), -0.4, 0.4);
      } else {
        const tt = duty < 1 ? clamp((u - duty) / (1 - duty), 0, 1) : 0;
        const e = smoothstep(0, 1, tt);
        foot.gaitTarget.x = lerp(foot.from.x, foot.to.x, e);
        foot.gaitTarget.z = lerp(foot.from.z, foot.to.z, e);
        const groundY = lerp(foot.from.y, foot.to.y, tt);
        foot.gaitTarget.y = groundY + cfg.ankleHeight + Math.pow(Math.sin(Math.PI * tt), 0.85) * stepH;
        // toe-off (toe down) -> mid-swing flat -> heel strike (toe up)
        foot.pitch = tt < 0.18
          ? lerp(0.6, 0.12, tt / 0.18)
          : tt < 0.75
            ? lerp(0.12, -0.08, (tt - 0.18) / 0.57)
            : lerp(-0.08, -0.32, (tt - 0.75) / 0.25);
        foot.roll = 0;
        foot.yawOff = wrapPi(lerp(wrapPi(foot.plantYaw), wrapPi(foot.toYaw), e) - this.yaw);
      }

      // idle settle: blend both feet under the body when standing still
      if (this.idleBlend > 0.001 && this.grounded) {
        const ix = this.pos.x + bodyLx * s * cfg.stanceWidth + bodyFx * 0.02;
        const iz = this.pos.z + bodyLz * s * cfg.stanceWidth + bodyFz * 0.02;
        _v3.set(ix, heights.heightAt(ix, iz) + cfg.ankleHeight, iz);
        foot.targetWorld.lerpVectors(foot.gaitTarget, _v3, this.idleBlend);
        if (this.idleBlend > 0.5) {
          heights.normalAt(ix, iz, _v4);
          _v4.applyAxisAngle(_v2.set(0, 1, 0), -this.yaw);
          foot.pitch = lerp(foot.pitch, clamp(Math.atan2(_v4.z, _v4.y), -0.5, 0.5), this.idleBlend);
          foot.roll = lerp(foot.roll, clamp(Math.atan2(-_v4.x, _v4.y), -0.4, 0.4), this.idleBlend);
          foot.yawOff = lerp(foot.yawOff, 0, this.idleBlend);
        }
      } else {
        foot.targetWorld.copy(foot.gaitTarget);
      }
      foot.prevU = u;
    }
  }

  /** Hips/spine/chest/head/arms pose (legs are IK-solved afterwards). */
  private poseTorso(dt: number, _wishLen: number, _yawDelta: number) {
    const rig = this.rig!;
    const b = rig.bones;
    const cfg = CONFIG.playerAnim;
    const t = this.time;
    const amp = this.gaitAmp;
    const sprintT = this.sprintT;
    const phase = this.gaitPhase;

    // forward lean: speed-based + acceleration flare + air attitude
    const accelLean = clamp(this.accelFwdSm * 0.006, -0.05, 0.07);
    let lean = lerp(cfg.leanWalk, cfg.leanSprint, sprintT) * amp + accelLean * amp;
    if (this.airBlend > 0.01) lean = lerp(lean, this.vy > 0 ? 0.1 : 0.03, this.airBlend);

    const landK = this.landTimer > 0 ? Math.sin((1 - this.landTimer / cfg.landTime) * Math.PI) : 0;
    const breathe = Math.sin((t * TWO_PI) / cfg.breathPeriod);
    const breathAmp = 1 - amp * 0.65;

    // hips: drop over the stance leg, sway toward it, land dip, breath rise
    const hipDrop = lerp(cfg.hipDropWalk, cfg.hipDropSprint, sprintT) * amp;
    const hipBob = (0.5 + 0.5 * Math.cos(2 * phase)) * lerp(0.02, 0.045, sprintT) * amp;
    const idleShift = Math.sin(t * 0.5) * 0.018 * this.idleBlend;
    const gaitSway = Math.sin(phase) * 0.035 * amp;
    b.hips.position.set(
      gaitSway + idleShift,
      rig.hipsRestY - hipDrop - hipBob - cfg.landDip * landK + breathe * cfg.breathRise * 0.35 * breathAmp * this.idleBlend,
      0,
    );

    // counter-rotation: shoulders against hips (~6° total)
    const twist = Math.sin(phase) * cfg.counterRotate * amp;
    const roll = Math.sin(phase) * 0.035 * amp + Math.sin(t * 0.5) * 0.02 * this.idleBlend;
    const bank = clamp(-this.yawRateSm * this.speedSm * 0.006, -0.1, 0.1) * amp;
    b.hips.rotation.set(lean * 0.25, twist * 0.35, roll);
    b.spine.rotation.set(lean * 0.3, -twist * 0.35, -roll * 0.5);
    b.chest.rotation.set(lean * 0.45 - breathe * 0.006 * breathAmp, -twist * 0.65, -roll * 0.7 + bank);
    // breathing chest expansion
    const br = breathe * (0.006 + 0.02 * breathAmp);
    b.chest.scale.set(1, 1, 1).multiply(_v1.set(1 + br * 0.8, 1 + br * 0.3, 1 + br * 1.4));

    // head: keep gaze level against the lean, small idle turns, gait bob
    const idleHeadYaw = Math.sin(t * 0.31) * 0.07 * this.idleBlend + Math.sin(t * 0.47 + 1.7) * 0.03 * this.idleBlend;
    b.neck.rotation.set(-lean * 0.4, this.gazeYaw * 0.35 + idleHeadYaw, roll * 0.3);
    b.head.rotation.set(
      -lean * 0.28 - this.gazePitch * 0.35 + Math.sin(2 * phase) * 0.012 * amp,
      this.gazeYaw * 0.55 + idleHeadYaw * 0.6 - twist * 0.25,
      -roll * 0.5,
    );

    // arms: counter-swing against the legs with a phase lag; elbows bend to
    // ~90° at sprint; left hand rests toward the short-sword grip at idle.
    const airK = this.airBlend;
    const armAmp = lerp(cfg.armSwingWalk, cfg.armSwingSprint, sprintT) * amp;
    const lagCos = Math.cos(phase - cfg.armLag);
    const abd = 0.13 + sprintT * 0.05 + landK * 0.28 + airK * 0.3;
    b.armL.rotation.set(-0.04 + lagCos * armAmp - landK * 0.1 - airK * 0.35, -0.06, abd);
    b.armR.rotation.set(-0.04 - lagCos * armAmp - landK * 0.1 - airK * 0.35, 0.06, -abd);
    const elbowLWalk = lerp(-0.55, cfg.elbowWalk, amp) + amp * (-0.1 - 0.14 * lagCos);
    const elbowRWalk = lerp(-0.18, cfg.elbowWalk, amp) + amp * (-0.1 + 0.14 * lagCos);
    const elbowL = lerp(elbowLWalk, cfg.elbowSprint - 0.1 - 0.08 * lagCos, sprintT) - landK * 0.25 - airK * 0.2;
    const elbowR = lerp(elbowRWalk, cfg.elbowSprint - 0.1 + 0.08 * lagCos, sprintT) - landK * 0.25 - airK * 0.2;
    b.foreL.rotation.set(elbowL, -0.05, 0.04);
    b.foreR.rotation.set(elbowR, 0.05, -0.04);
    b.handL.rotation.set(-0.3 + elbowL * 0.12, 0, 0);
    b.handR.rotation.set(-0.3 + elbowR * 0.12, 0, 0);
    void dt;
  }

  /**
   * External-rig foot planting (spec step 4): after the mixer poses the
   * body, each foot whose CLIP ankle is near ground level locks its world
   * xz as a plant; two-bone IK then holds the ankle over that plant (plus
   * terrain height + ankle offset, slope-aware) until the clip lifts the
   * foot. Swing feet are never touched — the clip owns them. Hips are
   * lowered by applyReachAssist when a plant is out of leg reach.
   */
  private updateExternalFeet(dt: number, heights: Heightfield) {
    const ext = this.ext!;
    const cfg = CONFIG.mixamo;
    const ankleH = ext.ankleHeight;
    const dtSafe = Math.max(dt, 0.0001);
    for (const foot of this.activeFeet) {
      foot.foot.getWorldPosition(_v1); // clip ankle, world
      if (!foot.prevFootPos) foot.prevFootPos = new THREE.Vector3();
      const velY = foot.hasPrev ? (_v1.y - foot.prevFootPos.y) / dtSafe : 0;
      // Foot velocity relative to the body along facing: ~0 during stance
      // (playback rate is stride-matched), strongly positive while the foot
      // swings forward — the robust swing-phase signal even for the low
      // shuffle steps of the crouched-walk clip.
      const relFwd = foot.hasPrev
        ? ((_v1.x - foot.prevFootPos.x) / dtSafe - this.vel.x) * Math.sin(this.yaw)
          + ((_v1.z - foot.prevFootPos.z) / dtSafe - this.vel.z) * Math.cos(this.yaw)
        : 0;
      foot.prevFootPos.copy(_v1);
      foot.hasPrev = true;
      if (!this.grounded) {
        foot.stanceLock = false;
        foot.isStance = false;
        foot.targetWorld.copy(_v1);
        continue;
      }
      const clearance = _v1.y - heights.heightAt(_v1.x, _v1.z);
      // rolling stance level: tracks down instantly, rises slowly. Release
      // is relative to THIS (crouched-walk steps lift the ankle only ~14 cm,
      // well under any absolute threshold).
      if (foot.clearMin === undefined || !Number.isFinite(foot.clearMin)) foot.clearMin = clearance;
      if (clearance < foot.clearMin) foot.clearMin = clearance;
      else foot.clearMin += dtSafe * 0.02;
      if (!foot.stanceLock) {
        if (clearance < ankleH + cfg.footPlantEnter && velY < 0.8 && relFwd < 0.55) {
          foot.plant.set(_v1.x, heights.heightAt(_v1.x, _v1.z), _v1.z);
          foot.plantYaw = this.yaw;
          foot.stanceLock = true;
          foot.pendingCapture = true;
          foot.hasPlantActual = false;
        }
      } else if (
        clearance > foot.clearMin + cfg.footLiftRelease ||
        clearance > ankleH + cfg.footPlantExit ||
        (velY > 1.1 && clearance > foot.clearMin + 0.05) ||
        (relFwd > 0.55 && clearance > foot.clearMin + 0.03)
      ) {
        foot.stanceLock = false;
      }
      if (foot.stanceLock) {
        foot.isStance = true;
        foot.plant.y = heights.heightAt(foot.plant.x, foot.plant.z);
        foot.targetWorld.set(foot.plant.x, foot.plant.y + ankleH, foot.plant.z);
        foot.yawOff = wrapPi(foot.plantYaw - this.yaw);
        heights.normalAt(foot.plant.x, foot.plant.z, _v2);
        _v2.applyAxisAngle(_v3.set(0, 1, 0), -this.yaw); // normal to model space
        foot.pitch = clamp(Math.atan2(_v2.z, _v2.y), -0.5, 0.5);
        foot.roll = clamp(Math.atan2(-_v2.x, _v2.y), -0.4, 0.4);
      } else {
        foot.isStance = false;
        foot.targetWorld.copy(_v1);
      }
    }
    this.applyReachAssist(); // external branch lowers the mixer hips bone
    this.body.updateMatrixWorld(true);
    if (this.grounded) {
      for (const foot of this.activeFeet) {
        if (!foot.stanceLock) continue;
        foot.preLegQ.copy(foot.leg.quaternion);
        foot.preShinQ.copy(foot.shin.quaternion);
        foot.preFootQ.copy(foot.foot.quaternion);
        this.solveLegIK(foot);
      }
    }
  }

  /** Lower the hips just enough that planted feet stay reachable (slope steps). */
  private applyReachAssist() {
    if (!this.grounded) return;
    // curLegLen* are in ikRoot units; world distances need the wrapper scale
    const unitScale = this.extActive ? this.extWorldScale : 1;
    const maxReach = (this.curLegLen1 + this.curLegLen2) * unitScale - 0.015;
    let extra = 0;
    for (const foot of this.activeFeet) {
      const planted = foot.isStance || this.idleBlend > 0.4;
      if (!planted) continue;
      foot.leg.getWorldPosition(_v1);
      const d = _v1.distanceTo(foot.targetWorld);
      if (d > maxReach) extra = Math.max(extra, d - maxReach);
    }
    if (extra <= 0) return;
    const drop = Math.min(extra * 0.9, 0.14);
    if (this.extActive && this.ext?.hipsBone) {
      // external skeleton: push the (mixer-driven) hips bone down in its
      // parent space along world-down; the mixer re-poses it next frame
      // and this re-applies, so the dip persists without accumulating.
      const hips = this.ext.hipsBone;
      hips.parent?.getWorldQuaternion(_q1);
      _q1.invert();
      _v1.set(0, -1, 0).applyQuaternion(_q1).normalize();
      hips.position.addScaledVector(_v1, drop);
    } else if (this.rig) {
      this.rig.bones.hips.position.y -= drop;
    }
  }

  /** Convert a world-space quaternion into the model root's local space. */
  private toModelQuat(worldQ: THREE.Quaternion, out: THREE.Quaternion): THREE.Quaternion {
    const root = this.ikRoot;
    if (!root) return out.copy(worldQ);
    root.getWorldQuaternion(_qRoot);
    out.copy(_qRoot).invert().multiply(worldQ);
    return out;
  }

  /** Aim a bone so its rest direction (bone-local) points along dirModel. */
  private aimBone(bone: THREE.Bone, restDir: THREE.Vector3, dirModel: THREE.Vector3) {
    bone.parent?.getWorldQuaternion(_q1);
    this.toModelQuat(_q1, _q2); // parent orientation in model space
    _q2.invert();
    _v1.copy(dirModel).applyQuaternion(_q2).normalize();
    bone.quaternion.setFromUnitVectors(restDir, _v1);
  }

  /** Set a bone's orientation from a desired model-space Euler (YXZ). */
  private orientBone(bone: THREE.Bone, pitch: number, yaw: number, roll: number) {
    _q1.setFromEuler(_euler.set(pitch, yaw, roll));
    bone.parent?.getWorldQuaternion(_q2);
    this.toModelQuat(_q2, _q3);
    _q3.invert().multiply(_q1);
    bone.quaternion.copy(_q3);
  }

  /** Set a bone's orientation from a desired model-space quaternion. */
  private orientBoneQ(bone: THREE.Bone, desiredModelQ: THREE.Quaternion) {
    bone.parent?.getWorldQuaternion(_q2);
    this.toModelQuat(_q2, _q3);
    _q3.invert().multiply(desiredModelQ);
    bone.quaternion.copy(_q3);
  }

  /** Two-bone IK: hip->knee aim, knee->ankle aim, then foot orientation. */
  private solveLegIK(foot: FootRig) {
    const root = this.ikRoot!;
    const l1 = this.curLegLen1;
    const l2 = this.curLegLen2;

    foot.leg.getWorldPosition(_v1);
    const hipModel = root.worldToLocal(_v1.clone());
    const targetModel = root.worldToLocal(foot.targetWorld.clone());

    _v2.subVectors(targetModel, hipModel); // hip -> ankle (model space)
    let dist = _v2.length();
    const maxDist = (l1 + l2) * 0.999;
    const minDist = Math.abs(l1 - l2) + 0.05;
    dist = clamp(dist, minDist, maxDist);
    _v2.normalize(); // ankle direction
    const ankleModel = _v3.copy(hipModel).addScaledVector(_v2, dist);

    // knee pole: forward + slightly out/down (model space)
    _v4.set(foot.side * 0.22, -0.12, 1).normalize();
    _v4.addScaledVector(_v2, -_v4.dot(_v2)); // perpendicular component
    if (_v4.lengthSq() < 1e-6) _v4.set(0, 0.2, 1);
    _v4.normalize();

    const a1 = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(l1 * l1 - a1 * a1, 0));
    const kneeModel = new THREE.Vector3().copy(hipModel).addScaledVector(_v2, a1).addScaledVector(_v4, h);

    // thigh: aim leg bone at the knee
    _v1.subVectors(kneeModel, hipModel).normalize();
    this.aimBone(foot.leg, foot.thighDir, _v1);
    foot.leg.updateWorldMatrix(true, true);

    // shin: aim from the (actual) knee to the clamped ankle
    foot.shin.getWorldPosition(_v1);
    const kneeActual = root.worldToLocal(_v1.clone());
    _v1.subVectors(ankleModel, kneeActual).normalize();
    this.aimBone(foot.shin, foot.shinDir, _v1);
    foot.shin.updateWorldMatrix(true, true);

    // foot: slope/pitch/yaw orientation in model space. External rigs carry
    // a rest-orientation offset (Mixamo foot bones are far from identity),
    // so the slope euler composes with the rig's rest pose instead.
    if (foot.footRestQ) {
      _q1.setFromEuler(_euler.set(foot.pitch, foot.yawOff, foot.roll)).multiply(foot.footRestQ);
      this.orientBoneQ(foot.foot, _q1);
    } else {
      this.orientBone(foot.foot, foot.pitch, foot.yawOff, foot.roll);
    }
  }

  /** FK air pose (tuck rising, reach falling), slerped over the IK result. */
  private applyAirPose(foot: FootRig, k: number) {
    const rise = clamp((this.vy + 2) / 6, 0, 1); // 1 when jumping up
    const legX = lerp(-0.35, -0.78, rise);
    const shinX = lerp(0.5, 1.08, rise);
    const footX = lerp(0.18, 0.48, rise);
    _q1.setFromEuler(_euler.set(legX, foot.side * 0.06, foot.side * 0.1));
    foot.leg.quaternion.slerpQuaternions(foot.preLegQ, _q1, k);
    _q1.setFromEuler(_euler.set(shinX, 0, foot.side * 0.03));
    foot.shin.quaternion.slerpQuaternions(foot.preShinQ, _q1, k);
    _q1.setFromEuler(_euler.set(footX, 0, 0));
    foot.foot.quaternion.slerpQuaternions(foot.preFootQ, _q1, k);
  }

  /** Blinks (2-6 s, 120 ms), saccadic gaze, look-toward-camera within 5 m. */
  private updateEyes(dt: number, allowCameraLook: boolean) {
    const rig = this.rig!;
    const cfg = CONFIG.playerAnim;

    // blink cycle
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0 && this.blinkT < 0) {
      this.blinkT = 0;
      this.blinkTimer = lerp(cfg.blinkMin, cfg.blinkMax, Math.random());
    }
    let lidY = 1;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const k = this.blinkT / cfg.blinkDuration;
      if (k >= 1) {
        this.blinkT = -1;
      } else {
        lidY = 1 - 0.92 * Math.sin(Math.PI * k);
      }
    }
    // fast saccade targets, updated in small jumps
    this.gazeTimer -= dt;
    if (this.gazeTimer <= 0) {
      this.gazeYawT = (Math.random() * 2 - 1) * 0.16;
      this.gazePitchT = (Math.random() * 2 - 1) * 0.09;
      this.gazeTimer = 0.7 + Math.random() * 1.7;
    }
    let targetYaw = this.gazeYawT;
    let targetPitch = this.gazePitchT;
    let lambda = 16;
    if (allowCameraLook && this.lookTarget && !this.mounted) {
      const dist = this.headWorldPrev.distanceTo(this.lookTarget);
      if (dist < cfg.eyeCameraRange) {
        // direction to camera in the head's previous-frame local space
        _q1.copy(this.headQuatPrev).invert();
        _v1.subVectors(this.lookTarget, this.headWorldPrev).applyQuaternion(_q1).normalize();
        targetYaw = clamp(Math.atan2(_v1.x, _v1.z), -0.5, 0.5);
        targetPitch = clamp(Math.atan2(_v1.y, Math.hypot(_v1.x, _v1.z)), -0.3, 0.3);
        lambda = 9; // drift toward the camera, drift back when it leaves range
      }
    }
    this.gazeYaw = damp(this.gazeYaw, targetYaw, lambda, dt);
    this.gazePitch = damp(this.gazePitch, targetPitch, lambda, dt);
    for (const eye of rig.eyes) {
      eye.group.scale.set(1, Math.max(lidY, 0.06), 1);
      eye.iris.position.set(this.gazeYaw * 0.0055, this.gazePitch * 0.0045, eye.baseZ);
    }
  }

  /** Belt ends (spring lag + settle), sword/hem secondary sway. */
  private updateCloth(dt: number) {
    const rig = this.rig!;
    const cfg = CONFIG.playerAnim;
    const excite = clamp(this.speedSm / 5 + Math.abs(this.accelFwdSm) * 0.04 + this.airBlend * 0.5, 0, 1.4);
    const targetX = clamp(-this.accelFwdSm * 0.035 - this.speedSm * 0.03, -0.65, 0.4)
      + Math.sin(2 * this.gaitPhase) * 0.05 * this.gaitAmp
      - this.vy * 0.015 * this.airBlend;
    const targetZ = clamp(-this.yawRateSm * 0.3, -0.45, 0.45) + Math.sin(this.gaitPhase) * 0.07 * this.gaitAmp;
    this.beltX = damp(this.beltX, targetX, 5, dt);
    this.beltZ = damp(this.beltZ, targetZ, 5, dt);
    for (const end of rig.beltEnds) {
      const ph = end.side * 1.3;
      end.j1.rotation.x = this.beltX;
      end.j1.rotation.z = end.side * 0.1 + this.beltZ + Math.sin(this.time * 2.7 + ph) * 0.045 * excite;
      end.j2.rotation.x = this.beltX * 0.55 + Math.sin(this.time * 3.4 + ph - 0.6) * 0.09 * excite;
      end.j2.rotation.z = end.side * 0.14 + this.beltZ * 0.7;
      end.j3.rotation.x = this.beltX * 0.4 + Math.sin(this.time * 3.4 + ph - 1.3) * 0.11 * excite;
      end.j3.rotation.z = end.side * 0.1;
    }
    const swayAmp = 0.25 + excite;
    for (const sway of rig.sways) {
      sway.obj.rotation.x = sway.base.x + Math.sin(this.time * sway.freq * 2.1 + sway.phase) * sway.ampX * swayAmp * (0.4 + this.gaitAmp);
      sway.obj.rotation.z = sway.base.z + Math.cos(this.time * sway.freq * 1.7 + sway.phase) * sway.ampZ * swayAmp * (0.4 + this.gaitAmp);
    }
    void cfg;
  }

  /* --------------------------------- riding --------------------------------- */

  /** While mounted the Game drives this from the horse saddle each frame. */
  setRiding(saddleWorld: THREE.Vector3, horseYaw: number) {
    this.mounted = true;
    this.pos.copy(saddleWorld);
    this.yaw = horseYaw;
    this.vel.set(0, 0, 0);
    this.vy = 0;
    const now = performance.now() / 1000;
    const dt = clamp(now - this.lastNow, 0.001, 0.05);
    this.lastNow = now;
    this.time += dt;

    if (this.extActive && this.ext) {
      this.ext.lookTarget = this.lookTarget;
      this.ext.setRidingPose(dt);
      this.body.updateMatrixWorld(true);
      for (const foot of this.ext.feet) {
        foot.foot.getWorldPosition(foot.actualWorld);
        foot.isStance = false;
      }
      this.animLabel = 'riding';
    } else if (this.rig) {
      const b = this.rig.bones;
      const breathe = Math.sin((this.time * TWO_PI) / CONFIG.playerAnim.breathPeriod);
      b.hips.position.set(0, this.rig.hipsRestY - 0.03, 0);
      b.hips.rotation.set(0.1, 0, 0);
      b.spine.rotation.set(0.08, 0, 0);
      b.chest.rotation.set(0.1 - breathe * 0.006, 0, 0);
      b.chest.scale.set(1 + breathe * 0.012, 1, 1 + breathe * 0.02);
      b.neck.rotation.set(-0.08, this.gazeYaw * 0.3, 0);
      b.head.rotation.set(-0.04 - this.gazePitch * 0.2, this.gazeYaw * 0.5, 0);
      // legs straddle the horse: thighs forward/out, shins down its sides
      for (const foot of this.rig.feet) {
        const s = foot.side;
        foot.leg.rotation.set(-1.02, s * 0.1, s * 0.38);
        foot.shin.rotation.set(0.98, 0, s * 0.05);
        foot.foot.rotation.set(0.25, 0, 0);
        foot.isStance = false;
      }
      // arms forward to the reins, elbows soft
      b.armL.rotation.set(-0.52, -0.05, 0.22);
      b.armR.rotation.set(-0.52, 0.05, -0.22);
      b.foreL.rotation.set(-0.62, 0, 0.03);
      b.foreR.rotation.set(-0.62, 0, -0.03);
      b.handL.rotation.set(-0.4, 0, 0);
      b.handR.rotation.set(-0.4, 0, 0);
      // cloth settles (slow sway), eyes blink and wander
      this.beltX = damp(this.beltX, 0.06, 3, dt);
      this.beltZ = damp(this.beltZ, 0, 3, dt);
      this.updateCloth(dt);
      this.updateEyes(dt, false);
      this.body.updateMatrixWorld(true);
      for (const foot of this.rig.feet) foot.foot.getWorldPosition(foot.actualWorld);
      b.head.getWorldPosition(this.headWorldPrev);
      b.head.getWorldQuaternion(this.headQuatPrev);
      this.animLabel = 'riding';
    } else {
      this.body.position.y = 0;
      this.body.rotation.x = 0.05;
    }
    this.group.position.copy(this.pos);
    this.group.rotation.set(0, this.yaw, 0);
    this.prevPos.copy(this.pos);
    this.prevYaw = this.yaw;
    this.prevVel.set(0, 0, 0);
  }

  /** Put the player back on foot at a ground position (dismount). */
  placeOnGround(x: number, z: number, heights: Heightfield, yaw: number) {
    this.mounted = false;
    this.pos.set(x, heights.heightAt(x, z), z);
    this.yaw = yaw;
    this.vel.set(0, 0, 0);
    this.vy = 0;
    this.grounded = true;
    this.speed = 0;
    this.speedSm = 0;
    this.gaitAmp = 0;
    this.resetFeet(heights);
    this.group.position.copy(this.pos);
    this.group.rotation.set(0, this.yaw, 0);
    this.prevPos.copy(this.pos);
    this.prevYaw = yaw;
    this.prevVel.set(0, 0, 0);
    if (!this.rig) {
      this.body.position.y = 0;
      this.body.rotation.x = 0;
    }
  }
}