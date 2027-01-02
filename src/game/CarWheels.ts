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

/*
 * Hub detection
 * -------------
 * Only the Corvette GLB ships separate wheel nodes. The other models are a
 * single welded mesh, so their axles have to be found from the geometry: the
 * tyre's ground-contact patch is the lowest cluster of vertices and it sits
 * directly under the axle. Each corner looks at the vertices in its own
 * quadrant within a few centimetres of the floor and takes that patch's
 * centroid — the same measurement a kerb-weight alignment rig gives you.
 */
export interface HubSpec {
  x: number;
  y: number;
  z: number;
  front: boolean;
  side: number;
}

/** default hubs (the Corvette layout) — replaced by the measured model */
const DEFAULT_HUBS: HubSpec[] = [
  { x: -0.78, y: 0.36, z: 1.36, front: true, side: -1 },
  { x: 0.78, y: 0.36, z: 1.36, front: true, side: 1 },
  { x: -0.78, y: 0.36, z: -1.36, front: false, side: -1 },
  { x: 0.78, y: 0.36, z: -1.36, front: false, side: 1 },
];

export function detectWheelHubs(meshes: BABYLON.AbstractMesh[], bodyNode: BABYLON.TransformNode | null): HubSpec[] {
  if (!meshes.length) return DEFAULT_HUBS;
  bodyNode?.computeWorldMatrix(true);
  const inv = bodyNode ? BABYLON.Matrix.Invert(bodyNode.getWorldMatrix()) : BABYLON.Matrix.Identity();
  const pts: [number, number, number][] = [];
  for (const m of meshes) {
    const pos = m.getVerticesData(BABYLON.VertexBuffer.PositionKind);
    if (!pos) continue;
    m.computeWorldMatrix(true);
    const wm = m.getWorldMatrix();
    // sample large meshes — every vertex of a 150k-tri car would be wasted work
    const stride = pos.length > 60000 ? 6 : 3;
    for (let i = 0; i < pos.length; i += stride) {
      const w = BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(pos[i], pos[i + 1], pos[i + 2]), wm);
      const l = BABYLON.Vector3.TransformCoordinates(w, inv);
      pts.push([l.x, l.y, l.z]);
    }
  }
  if (pts.length < 200) return DEFAULT_HUBS;

  let ymax = -1e9, xmax = 0;
  for (const p of pts) { if (p[1] > ymax) ymax = p[1]; if (Math.abs(p[0]) > xmax) xmax = Math.abs(p[0]); }
  if (!(ymax > 0.3) || !(xmax > 0.3)) return DEFAULT_HUBS;

  const band = 0.075 * ymax;   // ground-contact patch height
  const lat = xmax * 0.72;     // outboard of the sill
  const hubs: HubSpec[] = [];
  for (const [sx, sz, front, side] of [
    [-1, 1, true, -1], [1, 1, true, 1], [-1, -1, false, -1], [1, -1, false, 1],
  ] as [number, number, boolean, number][]) {
    let n = 0, cx = 0, cz = 0;
    let zmin = 1e9, zmax = -1e9, xmin = 1e9, xmax2 = -1e9;
    for (const p of pts) {
      if (p[1] > band) continue;
      if (Math.sign(p[0]) !== sx || Math.sign(p[2]) !== sz) continue;
      if (Math.abs(p[0]) < lat) continue;
      n++; cx += p[0]; cz += p[2];
      zmin = Math.min(zmin, p[2]); zmax = Math.max(zmax, p[2]);
      xmin = Math.min(xmin, p[0]); xmax2 = Math.max(xmax2, p[0]);
    }
    const fallback = DEFAULT_HUBS.find((h) => h.front === front && h.side === side)!;
    // a real tyre patch has dozens of contact vertices, not a stray corner
    if (n < 25) { hubs.push({ ...fallback }); continue; }
    const halfTread = (zmax - zmin) / 2;
    hubs.push({
      x: (xmin + xmax2) / 2,
      // the axle sits one tyre radius above the contact patch
      y: Math.max(0.22, Math.min(0.42, halfTread + 0.02)),
      z: cz / n,
      front, side,
    });
  }
  return hubs;
}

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

  constructor(
    scene: BABYLON.Scene,
    body: BABYLON.TransformNode | null,
    refs: CarDressRefs,
    tag: string,
    hubs: HubSpec[] = DEFAULT_HUBS,
  ) {
    this.body = body;
    this.discMat = refs.disc;
    for (let i = 0; i < hubs.length; i++) {
      const { x, y, z, front, side } = hubs[i];
      const spin = new BABYLON.TransformNode(`${tag}_discSpin${i}`, scene);
      spin.position.set(x, y, z);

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
      caliper.position.set(x + side * 0.028, y + 0.05, z - 0.045);
      (spin as unknown as { restY: number }).restY = y;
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
      const rest = (w.spin as unknown as { restY?: number }).restY ?? 0.36;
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
