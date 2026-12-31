import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CONFIG, clamp, damp, lerp } from '../config';
import type { FootRig } from './player';

/*
 * External Mixamo character rig (Phase 1.19).
 *
 * Loads `assets/mixamo/character-compressed.glb` (GLTFLoader) plus the
 * in-place FBX clips (FBXLoader) listed in assets/mixamo/README.md, binds
 * every clip to one AnimationMixer by bone name, and plays a speed-driven
 * state machine (idle / walk / run / sprint / turn / jump) with 0.2 s
 * crossfades and per-state playback-rate scaling so stride matches speed.
 *
 * Movement itself stays in Player (game code owns position); clips are
 * in-place only and carry no root motion. Foot planting/IK is done by the
 * Player after the mixer updates (world-locked targets + two-bone IK +
 * hip lowering), which is what stops the feet sliding.
 *
 * EVERY failure is soft: missing/corrupt files log a warning and load()
 * resolves false — the procedural samurai fallback stays on screen.
 *
 * Blink method: if the GLB carries a blink/eyelid morph target it is
 * driven directly; otherwise small skin-coloured eyelid meshes are added
 * over the eyes (positions derived from the head bone) and scaled between
 * open/closed. Eye gaze toward the camera is a slight head turn (the GLB
 * eyes are textured, not separate eyeballs).
 */

type AnimState = 'idle' | 'walk' | 'run' | 'sprint' | 'turnL' | 'turnR' | 'jump';

export interface MixamoFrameInfo {
  speed: number; // smoothed horizontal speed m/s
  grounded: boolean;
  sprintHeld: boolean;
  wishYawDiff: number; // signed angle: wish direction vs facing (rad)
  wishLen: number;
}

interface BlinkMorph {
  mesh: THREE.Mesh;
  index: number;
}

interface Eyelid {
  mesh: THREE.Mesh;
  baseScaleY: number;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();

function normName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function baseOf(path: string): string {
  return decodeURIComponent(path.split('/').pop() ?? path).toLowerCase();
}

/** Keep only the tail of a clip (e.g. the standing part of FightIdle->Stand). */
function trimClipStart(clip: THREE.AnimationClip, frac: number): THREE.AnimationClip {
  const start = clip.duration * frac;
  if (start <= 0 || start >= clip.duration) return clip;
  const tracks = clip.tracks.map((track) => {
    const times = track.times as Float32Array;
    const values = track.values as Float32Array;
    const stride = times.length ? values.length / times.length : 1;
    const keepTimes: number[] = [];
    const keepValues: number[] = [];
    for (let i = 0; i < times.length; i++) {
      if (times[i] >= start) {
        keepTimes.push(times[i] - start);
        for (let k = 0; k < stride; k++) keepValues.push(values[i * stride + k]);
      }
    }
    if (!keepTimes.length) {
      keepTimes.push(0);
      for (let k = 0; k < stride; k++) keepValues.push(values[k] ?? 0);
    }
    // KeyframeTrack ctor is (name, times, values) — passing (times, values)
    // leaves values undefined and breaks the mixer/normalisation.
    const Ctor = track.constructor as new (name: string, times: number[], values: number[]) => THREE.KeyframeTrack;
    const nt = new Ctor(track.name, keepTimes, keepValues);
    nt.setInterpolation(track.getInterpolation());
    return nt;
  });
  const trimmed = new THREE.AnimationClip(clip.name + '_trim', clip.duration - start, tracks);
  trimmed.blendMode = clip.blendMode;
  return trimmed;
}

export class MixamoCharacter {
  /** Aligned (+z forward) and height-scaled wrapper added to the player body. */
  root: THREE.Group | null = null;
  feet: [FootRig, FootRig] = [] as unknown as [FootRig, FootRig];
  legLen1 = 0;
  legLen2 = 0;
  hipsBone: THREE.Bone | null = null;
  stateLabel = 'idle';
  lookTarget: THREE.Vector3 | null = null;
  /** Wrapper scale: world metres per wrapper-space unit (leg lengths live there). */
  worldScale = 1;
  /** Ankle-bone height above the sole in world metres (measured at bind). */
  ankleHeight = 0.12;
  /** Measured in-place clip speeds in m/s at playback rate 1 (fallback: CONFIG). */
  clipSpeeds = new Map<AnimState, number>();

  private model: THREE.Group | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private actions = new Map<AnimState, THREE.AnimationAction>();
  private current: AnimState | null = null;
  private bones = new Map<string, THREE.Bone>();
  private blinkMorphs: BlinkMorph[] = [];
  private eyelids: Eyelid[] = [];
  private blinkTimer = 3;
  private blinkT = -1;
  private headWorldPrev = new THREE.Vector3();

  private headBone: THREE.Bone | null = null;

  /** Find a Mixamo bone by keyword fragments on the normalised name. */
  private findBone(...keys: string[]): THREE.Bone | undefined {
    for (const key of keys) {
      const exact = this.bones.get(key);
      if (exact) return exact;
    }
    for (const key of keys) {
      for (const [norm, bone] of this.bones) {
        if (norm.includes(key)) return bone;
      }
    }
    return undefined;
  }

  async load(): Promise<boolean> {
    try {
      return await this.loadInner();
    } catch (err) {
      console.warn('[mixamo] character load failed, procedural fallback stays:', err);
      return false;
    }
  }

  private async loadInner(): Promise<boolean> {
    const globFn = (import.meta as unknown as { glob?: unknown }).glob;
    if (typeof globFn !== 'function') {
      console.warn('[mixamo] import.meta.glob unavailable (non-Vite runtime) — fallback only');
      return false;
    }
    const files = (import.meta.glob as (p: string, o: object) => Record<string, string>)(
      '/assets/mixamo/*.{glb,fbx}',
      { query: '?url', import: 'default', eager: true },
    );
    const entries = Object.entries(files).map(([path, url]) => ({ base: baseOf(path), url: url as string }));
    const modelEntry = entries.find((e) => e.base.includes('character') && e.base.endsWith('.glb'))
      ?? entries.find((e) => e.base.endsWith('.glb'));
    if (!modelEntry) {
      console.warn('[mixamo] no character .glb in assets/mixamo/ — fallback only. Files seen:', entries.map((e) => e.base).join(', ') || '(none)');
      return false;
    }

    const gltfLoader = new GLTFLoader();
    gltfLoader.setMeshoptDecoder(MeshoptDecoder); // character-compressed.glb is meshopt-compressed
    const gltf = await gltfLoader.loadAsync(modelEntry.url);
    const model = gltf.scene;
    this.model = model;

    // bone map by normalised name
    model.traverse((o) => {
      if (o instanceof THREE.Bone) this.bones.set(normName(o.name), o);
    });
    const pick = (...frags: string[]): THREE.Bone | undefined => {
      for (const [norm, bone] of this.bones) {
        if (frags.every((f) => norm.includes(f))) return bone;
      }
      return undefined;
    };
    const hips = pick('hips');
    const head = [...this.bones.entries()].find(([n]) => n.endsWith('head'))?.[1] ?? pick('head');
    this.headBone = head ?? null;
    const legL = pick('leftupleg') ?? pick('left', 'upleg');
    const shinL = pick('leftleg') ?? pick('left', 'leg');
    const footL = pick('leftfoot');
    const legR = pick('rightupleg') ?? pick('right', 'upleg');
    const shinR = pick('rightleg') ?? pick('right', 'leg');
    const footR = pick('rightfoot');
    const toeL = pick('lefttoe');
    const toeR = pick('righttoe');
    if (!hips || !legL || !shinL || !footL || !legR || !shinR || !footR) {
      console.warn('[mixamo] character skeleton missing core leg/hip bones — fallback only');
      return false;
    }
    this.hipsBone = hips;
    // Bind hip height in the hips bone's PARENT space (this GLB's skeleton
    // is in cm under an 0.01-scaled FBX_Root). FBX hip position tracks live
    // in that same parent space, so clip normalisation must use this value
    // — wrapper/world-space metres here put the character 100x underground.
    const hipsBindPos = hips.position.clone();

    // alignment: face the toe direction toward +z, scale to modelHeight
    model.updateMatrixWorld(true);
    const fwd = new THREE.Vector3(0, 0, 1);
    const toeBone = toeL ?? toeR;
    const footBoneForFwd = toeL ? footL : footR;
    if (toeBone && footBoneForFwd) {
      toeBone.getWorldPosition(_v1);
      footBoneForFwd.getWorldPosition(_v2);
      _v1.sub(_v2);
      _v1.y = 0;
      if (_v1.lengthSq() > 1e-8) fwd.copy(_v1.normalize());
    }
    const box = new THREE.Box3().setFromObject(model);
    const modelHeight = Math.max(box.max.y - box.min.y, 0.01);
    const scale = CONFIG.mixamo.modelHeight / modelHeight;
    this.worldScale = scale;

    const inner = new THREE.Group();
    inner.rotation.y = -Math.atan2(fwd.x, fwd.z);
    inner.scale.setScalar(scale);
    inner.add(model);
    this.root = inner;

    // shadows on
    model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false;
      }
    });

    // Measure rest geometry in wrapper ("inner") space. Bone .position
    // values are cm (skeleton-internal), wrapper-space coords are metres —
    // leg lengths / ankle height / foot rest orientations are taken here so
    // the IK in player.ts works in one consistent space.
    const dummy = new THREE.Group();
    dummy.add(inner);
    dummy.updateMatrixWorld(true);
    this.ankleHeight = footL.getWorldPosition(new THREE.Vector3()).y;
    const toInner = (b: THREE.Bone) => inner.worldToLocal(b.getWorldPosition(new THREE.Vector3()));
    this.legLen1 = toInner(legL).distanceTo(toInner(shinL));
    this.legLen2 = toInner(shinL).distanceTo(toInner(footL));
    const innerQ = inner.getWorldQuaternion(new THREE.Quaternion()).invert();
    const restQL = innerQ.clone().multiply(footL.getWorldQuaternion(new THREE.Quaternion()));
    const restQR = innerQ.clone().multiply(footR.getWorldQuaternion(new THREE.Quaternion()));

    // blink morphs?
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const dict = (mesh as THREE.Mesh & { morphTargetDictionary?: Record<string, number> }).morphTargetDictionary;
      if (!dict) return;
      for (const [name, index] of Object.entries(dict)) {
        if (/blink|eyelid|eye.?clos/i.test(name)) this.blinkMorphs.push({ mesh, index });
      }
    });
    if (!this.blinkMorphs.length && head) {
      this.addEyelids(head, inner, modelHeight, fwd);
    }
    dummy.remove(inner);
    if (head) head.getWorldPosition(this.headWorldPrev);

    // foot rigs (shared with the procedural IK in player.ts)
    const mkFoot = (
      side: 1 | -1,
      leg: THREE.Bone, shin: THREE.Bone, foot: THREE.Bone,
      restQ: THREE.Quaternion,
    ): FootRig => ({
      side, leg, shin, foot,
      thighDir: shin.position.clone().normalize(),
      shinDir: foot.position.clone().normalize(),
      offset: side === 1 ? 0 : Math.PI,
      prevU: side === 1 ? 0 : 0.5,
      plant: new THREE.Vector3(), plantYaw: Math.PI,
      from: new THREE.Vector3(), to: new THREE.Vector3(), toYaw: Math.PI,
      swinging: side === -1,
      pendingCapture: false, hasPlantActual: false,
      plantActual: new THREE.Vector3(),
      targetWorld: new THREE.Vector3(),
      gaitTarget: new THREE.Vector3(),
      actualWorld: new THREE.Vector3(),
      pitch: 0, roll: 0, yawOff: 0, isStance: true,
      preLegQ: new THREE.Quaternion(), preShinQ: new THREE.Quaternion(), preFootQ: new THREE.Quaternion(),
      prevFootPos: foot.getWorldPosition(new THREE.Vector3()),
      hasPrev: false,
      stanceLock: false,
      clearMin: Infinity,
      footRestQ: restQ,
    });
    this.feet = [mkFoot(1, legL, shinL, footL, restQL), mkFoot(-1, legR, shinR, footR, restQR)];

    const mixer = new THREE.AnimationMixer(model);
    this.mixer = mixer;

    // animation clips (each failure only skips that state)
    const findFile = (pred: (b: string) => boolean) => entries.find((e) => pred(e.base) && e.base.endsWith('.fbx'));
    const clipSpecs: { state: AnimState; pred: (b: string) => boolean; trim?: number; loop?: THREE.AnimationActionLoopStyles }[] = [
      { state: 'idle', pred: (b) => b.includes('fight idle'), trim: CONFIG.mixamo.idleTrimStart },
      { state: 'idle', pred: (b) => b.includes('idle') },
      { state: 'walk', pred: (b) => b.includes('crouched walking') },
      { state: 'walk', pred: (b) => b.includes('walking') && !b.includes('turn') },
      { state: 'sprint', pred: (b) => b === 'sprint.fbx' },
      { state: 'run', pred: (b) => (b.includes('sprint') && !b.includes('roll') && !b.includes('turn')) || b.includes('running') && !b.includes('turn') && !b.includes('jump') },
      { state: 'turnL', pred: (b) => b.includes('left turn'), loop: THREE.LoopPingPong },
      { state: 'turnR', pred: (b) => b.includes('right turn'), loop: THREE.LoopPingPong },
      { state: 'jump', pred: (b) => b.includes('jump'), loop: THREE.LoopOnce },
    ];
    const fbx = new FBXLoader();
    const loadedClips: { state: AnimState; clip: THREE.AnimationClip; loop?: THREE.AnimationActionLoopStyles; base: string }[] = [];
    for (const spec of clipSpecs) {
      if (loadedClips.some((c) => c.state === spec.state)) continue;
      const entry = findFile(spec.pred);
      if (!entry) continue;
      try {
        const group = await fbx.loadAsync(entry.url);
        const rawClip = group.animations?.[0];
        if (!rawClip) {
          console.warn(`[mixamo] ${entry.base}: no animation clip found, skipped`);
          continue;
        }
        loadedClips.push({ state: spec.state, clip: rawClip, loop: spec.loop, base: entry.base });
      } catch (err) {
        console.warn(`[mixamo] failed to load ${entry.base} (state '${spec.state}' skipped):`, err);
      }
    }
    // FBX track names ("mixamorigHips") differ from GLB node names
    // ("mixamorig_Hips"): rename model nodes to the track naming so
    // AnimationMixer's PropertyBinding finds every bone.
    {
      const trackNodeNames = new Set<string>();
      for (const { clip } of loadedClips) {
        for (const track of clip.tracks) {
          trackNodeNames.add(track.name.slice(0, track.name.lastIndexOf('.')));
        }
      }
      const byNorm = new Map<string, string>();
      for (const n of trackNodeNames) byNorm.set(normName(n), n);
      let renamed = 0;
      model.traverse((o) => {
        const target = byNorm.get(normName(o.name));
        if (target && o.name !== target) {
          o.name = target;
          renamed++;
        }
      });
      if (renamed) console.log(`[mixamo] renamed ${renamed} model nodes to match FBX track names`);
    }
    for (const { state, clip: rawClip, loop, base } of loadedClips) {
      const clip = this.normalizeClip(state === 'idle' ? trimClipStart(rawClip, CONFIG.mixamo.idleTrimStart) : rawClip, hipsBindPos);
      const action = mixer.clipAction(clip);
      if (loop) action.setLoop(loop, Infinity);
      action.clampWhenFinished = state === 'jump';
      this.actions.set(state, action);
      console.log(`[mixamo] clip '${state}' <- ${base} (${clip.duration.toFixed(2)}s)`);
    }
    if (!this.actions.size) {
      console.warn('[mixamo] no animation clips loaded — fallback only');
      return false;
    }
    // run falls back to the sprint clip slowed down if no dedicated run clip
    if (!this.actions.has('run') && this.actions.has('sprint')) {
      this.actions.set('run', mixer.clipAction(this.actions.get('sprint')!.getClip()));
    }
    // Measure true in-place speeds of the locomotion clips for stride-matched
    // playback rates (CONFIG nominals remain the fallback).
    for (const st of ['walk', 'run', 'sprint'] as AnimState[]) {
      const measured = this.measureClipSpeed(st, footL, footR);
      if (measured !== null) this.clipSpeeds.set(st, measured);
    }
    if (this.clipSpeeds.size) {
      console.log(`[mixamo] measured clip speeds (m/s): ${[...this.clipSpeeds.entries()].map(([k, v]) => `${k}=${v.toFixed(2)}`).join(', ')}`);
    }
    this.setState(this.actions.has('idle') ? 'idle' : [...this.actions.keys()][0], 0);
    console.log(
      `[mixamo] character ready: height ${(modelHeight * scale).toFixed(2)}m, states: ${[...this.actions.keys()].join(', ')}, ` +
      `blink: ${this.blinkMorphs.length ? 'morph target' : 'eyelid meshes'}`,
    );
    return true;
  }

  /**
   * Normalise the hips position track for THIS skeleton:
   *  - Units: track values and the bind hips position share hips-parent
   *    space (cm here — FBX_Root carries the 0.01 m scale). Rescale ONLY on
   *    a gross (~4x+) median-height mismatch (metres-vs-cm exporter diff);
   *    pose differences (crouch, jump arc) must pass through untouched,
   *    otherwise feet float or bury.
   *  - Root travel: these FBX clips carry forward travel in hips XZ
   *    (foot zRange 1.3-2.9 m per loop — NOT truly in-place). Movement is
   *    owned by game code, so pin XZ to the bind spot; Y (bob / crouch /
   *    jump arc) is authored and kept.
   */
  private normalizeClip(clip: THREE.AnimationClip, hipsBindPos: THREE.Vector3): THREE.AnimationClip {
    for (const track of clip.tracks) {
      if (!track.name.endsWith('.position')) continue;
      if (!normName(track.name).includes('hips')) continue;
      const values = track.values as Float32Array;
      if (values.length < 3) continue;
      let ratio = 1;
      if (hipsBindPos.y > 0.01) {
        const ys: number[] = [];
        for (let i = 1; i < values.length; i += 3) ys.push(values[i]);
        if (ys.length) {
          ys.sort((a, b) => a - b);
          const medY = ys[Math.floor(ys.length / 2)];
          if (medY > 0 && (medY < hipsBindPos.y * 0.25 || medY > hipsBindPos.y * 4)) {
            ratio = clamp(hipsBindPos.y / medY, 0.001, 1000);
          }
        }
      }
      if (Math.abs(ratio - 1) > 0.005) {
        for (let i = 0; i < values.length; i++) values[i] *= ratio;
      }
      for (let i = 0; i + 2 < values.length; i += 3) {
        values[i] = hipsBindPos.x;
        values[i + 2] = hipsBindPos.z;
      }
    }
    return clip;
  }

  /**
   * Measure a locomotion clip's true in-place speed: median backward foot
   * speed (m/s, scaled wrapper space, facing +z) over frames where that
   * foot is at ground level. Playback-rate scaling divides body speed by
   * this, so stride length matches movement and stance feet stay put.
   */
  private measureClipSpeed(state: AnimState, footL: THREE.Bone, footR: THREE.Bone): number | null {
    const mixer = this.mixer;
    const model = this.model;
    const action = this.actions.get(state);
    if (!mixer || !model || !action) return null;
    const clip = action.getClip();
    const dtStep = 1 / 120;
    const steps = Math.max(2, Math.ceil(clip.duration / dtStep));
    const tracks: THREE.Vector3[][] = [[], []];
    action.reset().setEffectiveWeight(1).play();
    for (let i = 0; i <= steps; i++) {
      mixer.update(dtStep);
      model.updateMatrixWorld(true);
      tracks[0].push(footL.getWorldPosition(new THREE.Vector3()));
      tracks[1].push(footR.getWorldPosition(new THREE.Vector3()));
    }
    action.stop();
    const speeds: number[] = [];
    for (const pts of tracks) {
      let minY = Infinity;
      for (const p of pts) minY = Math.min(minY, p.y);
      for (let i = 1; i < pts.length; i++) {
        if (pts[i].y > minY + 0.05) continue; // swing phase
        const dz = pts[i].z - pts[i - 1].z;
        if (Math.abs(dz) > 0.5) continue; // loop-wrap teleport artifact
        const vz = dz / dtStep; // facing +z: stance travels -z
        if (vz < -0.05) speeds.push(-vz);
      }
    }
    if (speeds.length < 4) return null;
    speeds.sort((a, b) => a - b);
    const med = speeds[Math.floor(speeds.length / 2)];
    return med > 0.2 && med < 12 ? clamp(med, 0.3, 9) : null;
  }

  /** Small skin-coloured eyelid ellipsoids over the eyes, scaled to blink. */
  private addEyelids(head: THREE.Bone, inner: THREE.Group, modelHeight: number, fwd: THREE.Vector3) {
    // head mesh colour for a matching skin tone
    let skinColor = new THREE.Color('#b98a63');
    this.model!.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        const m = mesh.material as THREE.MeshStandardMaterial;
        if (m?.color && skinColor.getHex() === 0xb98a63) skinColor = m.color.clone();
      }
    });
    const mat = new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.65 });
    const headLocal = inner.worldToLocal(head.getWorldPosition(new THREE.Vector3()));
    const lat = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize(); // sideways in wrapper space
    head.getWorldQuaternion(_q1);
    const invHeadQ = _q1.clone().invert();
    for (const s of [1, -1] as const) {
      const eyeInner = new THREE.Vector3(
        headLocal.x + lat.x * s * 0.018 * modelHeight + fwd.x * 0.052 * modelHeight,
        headLocal.y + 0.045 * modelHeight,
        headLocal.z + lat.z * s * 0.018 * modelHeight + fwd.z * 0.052 * modelHeight,
      );
      const eyeWorld = inner.localToWorld(eyeInner.clone());
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 7), mat);
      const r = modelHeight / 1.8;
      mesh.scale.set(0.021 * r, 0.017 * r, 0.011 * r);
      mesh.position.copy(head.worldToLocal(eyeWorld));
      mesh.quaternion.copy(invHeadQ); // face forward in the head's rest frame
      mesh.castShadow = false;
      head.add(mesh);
      this.eyelids.push({ mesh, baseScaleY: mesh.scale.y });
    }
  }

  private setState(next: AnimState, fade: number) {
    if (this.current === next) return;
    const prev = this.current ? this.actions.get(this.current) : undefined;
    const act = this.actions.get(next);
    this.current = next;
    if (!act) return;
    if (prev && prev !== act) {
      prev.fadeOut(fade);
      if (fade === 0) prev.stop();
    }
    act.reset().setEffectiveWeight(1).fadeIn(fade).play();
    this.stateLabel = {
      idle: 'idle', walk: 'walking', run: 'running', sprint: 'sprinting',
      turnL: 'turning', turnR: 'turning', jump: 'jumping',
    }[next];
  }

  private desiredState(info: MixamoFrameInfo): AnimState {
    const cfg = CONFIG.mixamo;
    if (!info.grounded && this.actions.has('jump')) return 'jump';
    if (info.speed < cfg.idleMaxSpeed) {
      const turning = info.wishLen > 0.2 && Math.abs(info.wishYawDiff) > cfg.turnYawThreshold;
      if (turning) {
        const side: AnimState = info.wishYawDiff > 0 ? 'turnL' : 'turnR';
        if (this.actions.has(side)) return side;
        if (this.actions.has('turnR')) return 'turnR';
        if (this.actions.has('turnL')) return 'turnL';
      }
      return 'idle';
    }
    if (info.speed < cfg.walkMaxSpeed) return this.actions.has('walk') ? 'walk' : 'run';
    if (info.speed < cfg.runMaxSpeed || !info.sprintHeld) return this.actions.has('run') ? 'run' : 'sprint';
    return this.actions.has('sprint') ? 'sprint' : 'run';
  }

  /** Advance the mixer one frame (call BEFORE foot IK in player.ts). */
  updateMixer(dt: number, info: MixamoFrameInfo): string {
    if (!this.mixer) return this.stateLabel;
    const cfg = CONFIG.mixamo;
    const desired = this.desiredState(info);
    this.setState(desired, cfg.crossfade);

    // playback-rate scaling so stride length matches movement speed
    const act = this.current ? this.actions.get(this.current) : undefined;
    if (act) {
      // stride-matched playback: measured clip speed when available
      const nominal = (fallback: number) => (this.current ? (this.clipSpeeds.get(this.current) ?? fallback) : fallback);
      let targetRate = 1;
      if (this.current === 'walk') targetRate = clamp(info.speed / nominal(cfg.clipSpeedWalk), cfg.playbackRateMin, cfg.playbackRateMax);
      else if (this.current === 'run') targetRate = clamp(info.speed / nominal(cfg.clipSpeedRun), cfg.playbackRateMin, cfg.playbackRateMax);
      else if (this.current === 'sprint') targetRate = clamp(info.speed / nominal(cfg.clipSpeedSprint), cfg.playbackRateMin, cfg.playbackRateMax);
      act.timeScale = damp(act.timeScale, targetRate, 6, dt);
    }

    this.mixer.update(dt);
    this.updateBlink(dt);

    // slight head turn toward the camera inside eyeCameraRange
    const head = this.headBone ?? undefined;
    if (head && this.lookTarget) {
      head.getWorldPosition(_v1);
      this.headWorldPrev.copy(_v1);
      const dist = _v1.distanceTo(this.lookTarget);
      if (dist < CONFIG.playerAnim.eyeCameraRange && dist > 0.01) {
        head.getWorldQuaternion(_q1).invert();
        _v2.subVectors(this.lookTarget, _v1).applyQuaternion(_q1).normalize();
        const yaw = clamp(Math.atan2(_v2.x, _v2.z), -0.5, 0.5) * 0.35;
        const pitch = clamp(Math.atan2(-_v2.y, Math.hypot(_v2.x, _v2.z)), -0.3, 0.3) * 0.35;
        _q1.setFromEuler(new THREE.Euler(pitch, yaw, 0));
        head.quaternion.multiply(_q1);
      }
    }
    return this.stateLabel;
  }

  private updateBlink(dt: number) {
    const cfg = CONFIG.playerAnim;
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0 && this.blinkT < 0) {
      this.blinkT = 0;
      this.blinkTimer = lerp(cfg.blinkMin, cfg.blinkMax, Math.random());
    }
    let closed = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const k = this.blinkT / cfg.blinkDuration;
      if (k >= 1) this.blinkT = -1;
      else closed = Math.sin(Math.PI * k);
    }
    for (const m of this.blinkMorphs) {
      const mesh = m.mesh as THREE.Mesh & { morphTargetInfluences?: number[] };
      if (mesh.morphTargetInfluences) mesh.morphTargetInfluences[m.index] = closed;
    }
    for (const lid of this.eyelids) {
      lid.mesh.scale.y = lid.baseScaleY * (0.14 + 0.95 * closed);
    }
  }

  /** Riding: idle clip plays, then legs/arms are posed onto the horse. */
  setRidingPose(dt: number) {
    if (!this.mixer) return;
    this.setState(this.actions.has('idle') ? 'idle' : this.current ?? 'idle', CONFIG.mixamo.crossfade);
    this.mixer.update(dt);
    this.updateBlink(dt);
    const pose = (key: string, x: number, y: number, z: number) => {
      const b = this.findBone(key);
      if (b) b.rotation.set(x, y, z);
    };
    pose('leftupleg', -1.02, 0.1, 0.38);
    pose('rightupleg', -1.02, -0.1, -0.38);
    pose('leftleg', 0.98, 0, 0.05);
    pose('rightleg', 0.98, 0, -0.05);
    pose('leftarm', -0.52, -0.05, 0.22);
    pose('rightarm', -0.52, 0.05, -0.22);
    pose('leftforearm', -0.62, 0, 0.03);
    pose('rightforearm', -0.62, 0, -0.03);
    this.stateLabel = 'riding';
  }
}
