import * as BABYLON from '@babylonjs/core';
import { TRACK, CAR, RACE } from './config';
import type { Track } from './Track';
import { dressCarModel, type CarDressRefs } from './CarDress';
import { CarLights } from './CarLights';
import type { CarPaintName } from './CarMaterials';

/*
 * AI grid cars: they follow the racing line on the circuit, brake for corners,
 * fight for position and can be crashed into. Simulation is kinematic (fast and
 * stable) while the visuals are instances of the same Corvette GLB.
 */

export interface Opponent {
  root: BABYLON.TransformNode;
  spin: BABYLON.TransformNode[];
  pos: BABYLON.Vector3;
  yaw: number;
  speed: number;
  /** distance along the lap (m), 0 = start/finish line (for the racing line) */
  s: number;
  /** cumulative race distance (m) — drives lap counting and the standings */
  dist: number;
  /** previous frame's lap count (for lap events) */
  lastLap: number;
  /** lateral offset from the centre line */
  off: number;
  /** per-lap progress + lap counter */
  laps: number;
  finished: boolean;
  finishTime: number;
  /** AI personality */
  skill: number;
  baseSkill: number;
  lineBias: number;
  /** crash state */
  crashSpin: number;
  crashVel: BABYLON.Vector3;
  crashTimer: number;
  wheelSpin: number;
  name: string;
}

export interface OpponentHit {
  hit: boolean;
  nx: number;
  nz: number;
  impact: number;
  opponent: Opponent | null;
}

const LIVERIES: [string, number, number, number, CarPaintName][] = [
  ['vale', 0.05, 0.35, 0.85, 'blue'],
  ['kestrel', 0.9, 0.7, 0.1, 'amber'],
  ['mako', 0.1, 0.75, 0.45, 'green'],
  ['borea', 0.85, 0.85, 0.9, 'white'],
  ['zephyr', 0.55, 0.15, 0.8, 'violet'],
];

export class Opponents {
  cars: Opponent[] = [];
  private scene: BABYLON.Scene;
  private track: Track;
  private shadowGen: BABYLON.ShadowGenerator | null = null;
  private lights: CarLights[] = [];
  private dresses: (CarDressRefs | null)[] = [];
  private playerRef: { pos: BABYLON.Vector3; vel: BABYLON.Vector3; yaw: number } | null = null;

  constructor(scene: BABYLON.Scene, track: Track, shadowGen: BABYLON.ShadowGenerator | null) {
    this.scene = scene;
    this.track = track;
    this.shadowGen = shadowGen;
    for (let i = 0; i < RACE.opponents; i++) this.cars.push(this.makeStub(i));
  }

  private makeStub(i: number): Opponent {
    const root = new BABYLON.TransformNode(`opponent${i}`, this.scene);
    // temporary coloured wedge until the GLB instances are ready
    const m = BABYLON.MeshBuilder.CreateBox(`oppCar${i}`, { width: 1.85, height: 0.85, depth: 4.4 }, this.scene);
    const mat = new BABYLON.StandardMaterial(`oppMat${i}`, this.scene);
    const l = LIVERIES[i % LIVERIES.length];
    mat.diffuseColor = new BABYLON.Color3(l[1], l[2], l[3]);
    mat.specularColor = new BABYLON.Color3(0.6, 0.6, 0.6);
    m.material = mat;
    m.position.y = 0.72;
    m.parent = root;
    m.isPickable = false;
    this.shadowGen?.addShadowCaster(m, false);

    return {
      root,
      spin: [],
      pos: new BABYLON.Vector3(),
      yaw: 0,
      speed: 0,
      s: 0,
      dist: 0,
      lastLap: 0,
      off: 0,
      laps: 0,
      finished: false,
      finishTime: 0,
      skill: 0.92 + (i % 3) * 0.035,
      baseSkill: 0.92 + (i % 3) * 0.035,
      lineBias: (i % 2 === 0 ? -1 : 1) * (2.2 + (i % 3) * 1.1),
      crashSpin: 0,
      crashVel: new BABYLON.Vector3(),
      crashTimer: 0,
      wheelSpin: 0,
      name: l[0].toUpperCase(),
    };
  }

  /** how many laps this event is — rivals must finish at the EVENT distance */
  private eventLaps = RACE.laps;
  setLaps(laps: number) {
    this.eventLaps = Math.max(1, Math.round(laps));
  }

  /** the race clock, so a finish records a real time instead of 0 */
  private raceClock = 0;
  setRaceClock(t: number) { this.raceClock = t; }

  /** event difficulty: scales every rival's pace multiplier */
  setSkill(mul: number) {
    for (const car of this.cars) car.skill = Math.max(0.6, Math.min(1.25, car.baseSkill * mul));
  }

  /** called by Game once the Corvette GLB is loaded */
  async loadModels(scene: BABYLON.Scene): Promise<void> {
    try {
      const { Vehicle } = await import('./Vehicle');
      const container = await Vehicle.loadCarContainer(scene);
      Vehicle.clampLights(scene);
      for (let i = 0; i < this.cars.length; i++) {
        const car = this.cars[i];
        const cloned = container.instantiateModelsToScene((name) => `${name}_opp${i}`, true, { doNotInstantiate: true });
        const realRoot = cloned.rootNodes[0] as BABYLON.TransformNode;
        if (!realRoot) continue;
        realRoot.parent = car.root;
        realRoot.position.set(0, 0, 0);
        realRoot.rotation.set(0, 0, 0);

        // Phase 3: same automotive material library as the player, in the
        // livery colour for this grid slot
        const l = LIVERIES[i % LIVERIES.length];
        const dress = dressCarModel(scene, realRoot, l[4], `opp${i}`, this.shadowGen);
        this.dresses[i] = dress;
        for (const m of realRoot.getChildMeshes()) {
          m.isPickable = false;
          m.receiveShadows = true;
          this.shadowGen?.addShadowCaster(m, false);
        }
        // one cheap light rig each (lenses + a spot, no beam volumes)
        this.lights[i] = new CarLights(scene, car.root, dress, false);
        // rig wheels
        const names: [string, boolean][] = [['wheel_FL', true], ['wheel_FR', true], ['wheel_BL', false], ['wheel_BR', false]];
        for (const [wn, front] of names) {
          let node: BABYLON.TransformNode | null = null;
          for (const tn of cloned.rootNodes) {
            const found = tn.getDescendants().find((d) => d.name.startsWith(wn)) as BABYLON.TransformNode | undefined;
            if (found) { node = found; break; }
          }
          if (!node) continue;
          const hub = node.position.clone();
          const spin = new BABYLON.TransformNode(`${wn}_spin${i}`, scene);
          spin.parent = car.root;
          spin.position.copyFrom(hub);
          node.parent = spin;
          node.position.set(0, 0, 0);
          car.spin.push(spin);
          (spin as unknown as { _front?: boolean })._front = front;
        }
        // remove the placeholder wedge
        for (const m of car.root.getChildMeshes()) {
          if (m.name.startsWith('oppCar')) { this.shadowGen?.removeShadowCaster(m); m.dispose(); }
        }
      }
    } catch (err) {
      console.error('[horizon-x] opponent models failed (keeping wedges):', err);
    }
  }

  /** place the whole grid on the start straight (0 = line, negative = behind it) */
  resetGrid(_startIndex: number): void {
    const step = TRACK.spacing;
    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      // Samples behind the player (player sits at sample -4). 7 samples = 14 m
      // between rows: at 8 m the 4.7 m cars interpenetrated, and the chase
      // camera (5.6 m behind the player) spawned INSIDE the car in the next row.
      const back = 11 + i * 7;
      const idx = this.track.index(-back);
      const p = this.track.samples[idx];
      const off = (i % 2 === 0 ? 1 : -1) * 3.4;
      car.pos.set(p.x + p.nx * off, 0, p.z + p.nz * off);
      car.yaw = Math.atan2(p.tx, p.tz);
      car.speed = 0;
      car.s = idx * step;
      car.dist = 0;
      car.lastLap = 0;
      car.off = off;
      car.laps = 0;
      car.finished = false;
      car.finishTime = 0;
      car.crashSpin = 0;
      car.crashTimer = 0;
      car.crashVel.set(0, 0, 0);
      car.root.position.copyFrom(car.pos);
      car.root.rotation.y = car.yaw;
    }
  }

  /**
   * Advance all opponents. `player` is used for wheel-to-wheel contact.
   * Returns the strongest hit on the player this frame.
   */
  update(
    dt: number,
    player: { pos: BABYLON.Vector3; vel: BABYLON.Vector3; yaw: number },
    onCrash?: (opp: Opponent, impact: number) => void,
  ): OpponentHit {
    this.playerRef = player;
    let best: OpponentHit = { hit: false, nx: 0, nz: 0, impact: 0, opponent: null };
    const track = this.track;
    const n = track.samples.length;

    for (let ci = 0; ci < this.cars.length; ci++) {
      const car = this.cars[ci];
      // crash recovery: spin, slide, settle
      if (car.crashTimer > 0) {
        car.crashTimer -= dt;
        car.pos.addInPlace(car.crashVel.scale(dt));
        car.crashVel.scaleInPlace(1 - Math.min(1, dt * 1.8));
        car.yaw += car.crashSpin * dt;
        car.crashSpin *= 1 - Math.min(1, dt * 1.2);
        car.speed *= 1 - Math.min(1, dt * 1.5);
        if (car.crashTimer <= 0) {
          // re-attach to the track on the racing line
          const nearest = track.nearest(car.pos.x, car.pos.z);
          car.off = Math.max(-4, Math.min(4, nearest.lateral));
          const back = track.pointAt(nearest.i, car.off);
          car.pos.x = back.x;
          car.pos.z = back.z;
          car.yaw = Math.atan2(nearest.tx, nearest.tz);
        }
      } else {
        // racing line target: hug the inside of the upcoming corner a little
        const speed = Math.abs(car.speed);
        const idx = track.nearest(car.pos.x, car.pos.z).i;
        const ahead = track.samples[track.index(idx + Math.round(Math.max(3, speed * 0.55) / TRACK.spacing))];
        // corner speed limit
        const curvature = Math.abs(ahead.k);
        const gripV = Math.sqrt(1 / Math.max(curvature, 1e-4) * 15.5); // lateral accel budget
        const targetSpeed = Math.min(CAR.maxSpeed * 0.98 * car.skill, Math.max(11, gripV));

        // steer toward a point further down the racing line
        const look = Math.round((5 + speed * 0.75) / TRACK.spacing);
        const tIdx = track.index(idx + look);
        const target = track.pointAt(tIdx, car.lineBias * 0.55);
        const dx = target.x - car.pos.x;
        const dz = target.z - car.pos.z;
        const wantYaw = Math.atan2(dx, dz);
        let dy = wantYaw - car.yaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        const maxYawRate = Math.max(0.6, 2.4 - speed * 0.02);
        car.yaw += Math.max(-maxYawRate * dt, Math.min(maxYawRate * dt, dy * dt * 3.6));

        // accelerate / brake toward the corner target speed
        if (speed < targetSpeed) car.speed += (targetSpeed - speed) * dt * 0.85;
        else car.speed -= (speed - targetSpeed) * dt * 2.2;

        // integrate along heading
        car.pos.x += Math.sin(car.yaw) * car.speed * dt;
        car.pos.z += Math.cos(car.yaw) * car.speed * dt;
        car.pos.y = 0;

        // race distance: accumulate along the racing line (monotonic, never wraps)
        const cur = track.samples[idx];
        const along = Math.sin(car.yaw) * cur.tx + Math.cos(car.yaw) * cur.tz;
        car.dist += along * car.speed * dt;
        const lapsNow = Math.floor(car.dist / track.length);
        if (lapsNow > car.laps) car.laps = lapsNow;
        car.s = cur.s;

        // barrier clamp
        const nearest = track.nearest(car.pos.x, car.pos.z);
        car.off = nearest.lateral;
        const limit = TRACK.width / 2 + TRACK.kerb + TRACK.runOff - 1.2;
        if (Math.abs(nearest.lateral) > limit) {
          const side = nearest.lateral > 0 ? 1 : -1;
          const push = Math.abs(nearest.lateral) - limit;
          car.pos.x -= nearest.nx * side * push;
          car.pos.z -= nearest.nz * side * push;
          car.speed *= 0.72;
          car.off = side * limit;
        }
        // NOTE: this used to compare against the global RACE.laps (3) so in the
        // 5-, 4- and 6-lap events every rival was already "finished" by lap 4.
        if (!car.finished && car.dist >= this.eventLaps * track.length) {
          car.finished = true;
          // record the real finish time from the race clock (was always 0)
          car.finishTime = this.raceClock;
        }
      }

      // player contact
      if (this.playerRef) {
        const dx = car.pos.x - player.pos.x;
        const dz = car.pos.z - player.pos.z;
        const d = Math.hypot(dx, dz);
        const minD = 2.35;
        if (d < minD && d > 1e-4) {
          const nx = dx / d;
          const nz = dz / d;
          const overlap = minD - d;
          // push both apart (opponent gets shoved, player reflected in Game)
          car.pos.x += nx * overlap * 0.7;
          car.pos.z += nz * overlap * 0.7;
          const relVx = player.vel.x - Math.sin(car.yaw) * car.speed;
          const relVz = player.vel.z - Math.cos(car.yaw) * car.speed;
          const vn = relVx * nx + relVz * nz;
          if (vn > 1) {
            // rigid-body-ish: opponent spins away and slides
            car.crashTimer = 1.1;
            car.crashSpin = (Math.random() - 0.5) * 4 * Math.min(1, vn / 14) + (Math.random() < 0.5 ? -1 : 1) * 1.5;
            car.crashVel.set(nx * vn * 0.55, 0, nz * vn * 0.55);
            car.speed = Math.max(0, car.speed * 0.55);
            if (vn > best.impact) best = { hit: true, nx: -nx, nz: -nz, impact: vn, opponent: car };
            onCrash?.(car, vn);
          }
        }
      }

      // visuals
      car.root.position.copyFrom(car.pos);
      car.root.rotation.y = car.yaw;
      const spin = (car.speed / CAR.wheelRadius) * dt;
      for (const w of car.spin) w.rotation.x += spin;
      if (this.lights[ci]) {
        this.lights[ci].lampsOn = true;
        this.lights[ci].update(dt, {
          speed: car.speed, throttle: 0.6, brake: car.crashTimer > 0 ? 1 : 0.0,
          handbrake: false, steer: 0, boosting: false, reversing: false,
        });
      }
    }
    return best;
  }

  /** rank of each car (player included) for the HUD */
  standings(player: { dist: number; finished: boolean }): { name: string; progress: number; isPlayer: boolean; finished: boolean }[] {
    const list = this.cars.map((c) => ({
      name: c.name,
      progress: c.dist,
      isPlayer: false,
      finished: c.finished,
    }));
    list.push({ name: 'YOU', progress: player.dist, isPlayer: true, finished: player.finished });
    list.sort((a, b) => b.progress - a.progress);
    return list;
  }
}
