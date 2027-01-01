import * as BABYLON from '@babylonjs/core';
import { makeBrakeDisc, makeCaliper } from './CarMaterials';
import type { CarDressRefs } from './CarDress';

/*
 * Wheel hardware + suspension animation.
 *
 * The GLB ships wheels as four single nodes (tyre + rim together, nothing
 * behind them). We add a brake disc and a caliper per corner: the disc spins
 * with the wheel, the caliper stays put — which is both physically right and
 * the single most recognisable "real car" detail from a 3/4 view.
 *
 * On top of that this module owns the *visual* attitude of the car: body roll,
 * dive under braking, squat under power, per-wheel suspension travel and
 * steering. Physics is untouched — these are offsets on the visual hierarchy.
 */

export interface WheelHardware {
  disc: BABYLON.Mesh;
  caliper: BABYLON.Mesh;
  spin: BABYLON.TransformNode;
  front: boolean;
  side: number;
}

export class CarSuspension {
  private wheels: WheelHardware[] = [];
  private body: BABYLON.TransformNode | null;
  private roll = 0;
  private pitch = 0;
  private heave = 0;
  private prevSpeed = 0;
  private dumpers: number[] = [0, 0, 0, 0];
  private discMat: BABYLON.PBRMaterial | null;

  constructor(scene: BABYLON.Scene, body: BABYLON.TransformNode | null, refs: CarDressRefs, tag: string) {
    this.body = body;
    this.discMat = refs.disc;
    // hubs match the Corvette wheel nodes: ±0.78 lateral, ±1.36 wheelbase
    const hubs: [number, number, boolean, number][] = [
      [-0.78, 1.36, true, -1], [0.78, 1.36, true, 1],
      [-0.78, -1.36, false, -1], [0.78, -1.36, false, 1],
    ];
    for (let i = 0; i < hubs.length; i++) {
      const [x, z, front, side] = hubs[i];
      const spin = new BABYLON.TransformNode(`${tag}_discSpin${i}`, scene);
      spin.position.set(x, 0.36, z);

      // the rim barrel's inner radius is 0.28 m, so the rotor has to sit inside it
      const disc = BABYLON.MeshBuilder.CreateCylinder(`${tag}_disc${i}`, {
        diameter: 0.29, height: 0.030, tessellation: 24,
      }, scene);
      disc.rotation.z = Math.PI / 2;
      disc.material = makeBrakeDisc(scene, `${tag}_${i}`);
      disc.parent = spin;
      disc.isPickable = false;
      disc.receiveShadows = false;

      // caliper: a red block clamped over the top-rear of the disc, static
      const caliper = BABYLON.MeshBuilder.CreateBox(`${tag}_caliper${i}`, {
        width: 0.06, height: 0.10, depth: 0.15,
      }, scene);
      caliper.position.set(x + side * 0.028, 0.36 + 0.05, z - 0.045);
      caliper.rotation.x = front ? -0.25 : 0.25;
      caliper.material = makeCaliper(scene, `${tag}_${i}`);
      caliper.isPickable = false;
      caliper.receiveShadows = false;

      this.wheels.push({ disc, caliper, spin, front, side });
    }
  }

  /** attach the disc + caliper meshes to the car hierarchy */
  attach(body: BABYLON.TransformNode, shadowGen: BABYLON.ShadowGenerator | null) {
    for (const w of this.wheels) {
      w.spin.parent = body;
      w.caliper.parent = body;
      shadowGen?.addShadowCaster(w.caliper, false);
    }
  }

  /**
   * @param dt seconds
   * @param speed signed forward speed (m/s)
   * @param accel longitudinal acceleration (m/s^2)
   * @param steerAngle current front wheel steer (rad)
   * @param drift lateral slide (m/s) — drives extra roll + wheel jitter
   */
  update(dt: number, speed: number, accel: number, steerAngle: number, drift: number) {
    const speed01 = Math.min(1, Math.abs(speed) / 70);
    const k = Math.min(1, dt * 7);

    // body roll from cornering, dive from braking, squat from acceleration
    const targetRoll = -steerAngle * Math.min(1, Math.abs(speed) / 24) * 0.11;
    const targetPitch = -accel * 0.0072;
    this.roll = BABYLON.Scalar.Lerp(this.roll, targetRoll, k);
    this.pitch = BABYLON.Scalar.Lerp(this.pitch, targetPitch, Math.min(1, dt * 9));
    // suspension heave: the body settles a touch at speed over the surface
    const rough = Math.sin(performance.now() * 0.014) * 0.004 + Math.sin(performance.now() * 0.037) * 0.002;
    this.heave = BABYLON.Scalar.Lerp(this.heave, rough * speed01 * 3, Math.min(1, dt * 5));

    if (this.body) {
      this.body.rotation.z = this.roll;
      this.body.rotation.x = this.pitch;
      this.body.position.y = this.heave - Math.abs(this.pitch) * 0.15;
    }

    // per-wheel visual travel: outside wheels compress in a corner
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i];
      const corner = (w.side > 0 ? 1 : -1) * this.roll * 0.55;
      const travel = corner + this.pitch * (w.front ? -0.4 : 0.4) + rough * speed01;
      const rest = 0.36;
      const target = rest + travel * 0.35;
      this.dumpers[i] = BABYLON.Scalar.Lerp(this.dumpers[i] || target, target, Math.min(1, dt * 10));
      w.caliper.position.y = this.dumpers[i] + 0.06;
      w.spin.position.y = this.dumpers[i];
      if (w.front) {
        // steering visual on the disc/caliper pair (the GLB wheel node steers too)
        w.caliper.rotation.y = -steerAngle;
      }
    }
    void drift;
    void speed01;
    this.prevSpeed = speed;
  }

  /** brake heat glow, called when the player has been braking hard */
  setBrakeHeat(amount: number) {
    if (!this.discMat) return;
    const h = Math.max(0, Math.min(1, amount)) * 0.85;
    this.discMat.emissiveColor.set(h, h * 0.12, h * 0.02);
  }

  dispose() {
    for (const w of this.wheels) { w.disc.dispose(); w.caliper.dispose(); w.spin.dispose(); }
  }
}
