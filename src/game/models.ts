import * as THREE from 'three';
import { merge, paint, plainMat, toon } from './city';

const INK = '#2a2038';
function outlineMat(width: number) {
  const m = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `vec3 transformed = position + normal * ${width.toFixed(3)};`);
  };
  m.customProgramCacheKey = () => 'ink' + width;
  return m;
}
const inkThin = outlineMat(0.014), inkCar = outlineMat(0.025);
const glassMat = toon({ color: '#5d86a0', transparent: true, opacity: 0.62, emissive: '#5b3b55', emissiveIntensity: 0.35 });
const lightMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

/* ============================ PEOPLE ============================ */
export type Human = {
  root: THREE.Group; body: THREE.Group; head: THREE.Mesh;
  animate: (dt: number, speed: number, airborne: boolean) => void;
  setPose?: (p: 'enter' | 'death' | 'normal') => void;
};
export type Outfit = { skin: string; hair: string; top: string; trim: string; legs: string; shoes: string };
const skins = ['#f1bd97', '#c98a62', '#8d5a41', '#e5a882', '#6d4434'];
const cloth = ['#e8604c', '#2d8a86', '#efac3d', '#5b4b9a', '#f3e2c7', '#c7486b', '#3f78b5', '#5b9a55'];
const any = (a: string[]) => a[Math.floor(Math.random() * a.length)];
export const randomOutfit = (): Outfit => ({
  skin: any(skins), hair: any(['#33253a', '#6a3b2c', '#d49a4c', '#8b8291', '#1f1b2b', '#f28bb4', '#6fb3e0', '#7fe0c3']), top: any(cloth), trim: any(cloth),
  legs: any(['#3b3a5a', '#59485a', '#a98a6c', '#2f4a5e']), shoes: any(['#f5e9d5', '#3a2f44', '#e8604c']),
});

export function makeHuman(o: Outfit): Human {
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const part = (parent: THREE.Object3D, gs: THREE.BufferGeometry[], x: number, y: number, z = 0) => {
    const m = new THREE.Mesh(merge(gs), plainMat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.add(new THREE.Mesh(m.geometry, inkThin));
    parent.add(m);
    return m;
  };
  const cap = (r: number, l: number, y: number, c: string, sx = 1, sz = 1) => paint(new THREE.CapsuleGeometry(r, l, 4, 10).scale(sx, 1, sz).translate(0, y, 0), c);
  const ball = (r: number, x: number, y: number, z: number, c: string, sx = 1, sy = 1, sz = 1) => paint(new THREE.SphereGeometry(r, 14, 10).scale(sx, sy, sz).translate(x, y, z), c);
  const torso = part(body, [
    cap(0.17, 0.26, 0.3, o.top, 1.24, 0.82),
    cap(0.15, 0.06, 0.03, o.legs, 1.16, 0.86),
    paint(new THREE.CylinderGeometry(0.062, 0.07, 0.14, 10).translate(0, 0.62, 0), o.skin),
    paint(new THREE.TorusGeometry(0.1, 0.035, 6, 14).rotateX(Math.PI / 2).translate(0, 0.55, 0.01), o.trim),
    paint(new THREE.BoxGeometry(0.03, 0.42, 0.02).translate(0, 0.3, 0.142), o.trim),
    paint(new THREE.CylinderGeometry(0.18, 0.18, 0.05, 14).scale(1.05, 1, 0.85).translate(0, 0.1, 0), INK),
  ], 0, 0.93);
  const head = part(torso, [
    ball(0.13, 0, 0.1, 0, o.skin, 0.92, 1.14, 1),
    ball(0.142, 0, 0.145, -0.025, o.hair, 0.98, 1.02, 1),
    ball(0.075, 0.05, 0.225, 0.07, o.hair, 1.3, 0.7, 1), ball(0.06, -0.07, 0.22, 0.06, o.hair, 1.2, 0.7, 1),
    ball(0.02, 0.045, 0.105, 0.121, INK, 0.8, 1.3, 0.5), ball(0.02, -0.045, 0.105, 0.121, INK, 0.8, 1.3, 0.5),
    ball(0.022, 0, 0.07, 0.133, o.skin), ball(0.03, 0.122, 0.09, 0, o.skin, 0.5), ball(0.03, -0.122, 0.09, 0, o.skin, 0.5),
  ], 0, 0.66);
  const limb = (sx: number) => {
    const arm = part(torso, [cap(0.062, 0.2, -0.13, o.top)], sx * 0.245, 0.47);
    const fore = part(arm, [cap(0.05, 0.18, -0.11, o.top), ball(0.055, 0, -0.27, 0.01, o.skin, 0.85, 1.2, 0.9)], 0, -0.27);
    const leg = part(body, [cap(0.088, 0.29, -0.2, o.legs)], sx * 0.1, 0.9);
    const shin = part(leg, [cap(0.067, 0.29, -0.2, o.legs), paint(new THREE.BoxGeometry(0.12, 0.09, 0.27).translate(0, -0.44, 0.05), o.shoes)], 0, -0.42);
    arm.rotation.z = sx * 0.1;
    return { arm, fore, leg, shin };
  };
  const L = limb(1), R = limb(-1);
  let phase = Math.random() * 6, amp = 0, idle = Math.random() * 6;
  let pose: 'enter' | 'death' | 'normal' = 'normal', poseT = 0, lookT = Math.random() * 3, lookYaw = 0, lookCur = 0;
  return {
    root, body, head,
    animate(dt, speed, air) {
      idle += dt;
      if (pose === 'enter') { poseT += dt / 0.55; if (poseT >= 1) { pose = 'normal'; poseT = 0; } }
      /* stride rate follows speed — no more slow-motion marching */
      phase += dt * (speed > 0.2 ? (speed < 3 ? 2 + speed * 2.2 : 7.4 + speed * 0.9) : 0);
      const run = Math.min(1, Math.max(0, (speed - 2.5) / 3));
      amp += ((speed > 0.2 ? 0.5 + run * 0.5 : 0) - amp) * Math.min(1, dt * 10);
      ([[L, 0], [R, Math.PI]] as const).forEach(([l, off]) => {
        const ph = phase + off;
        /* shaped waveform: legs swing through faster than they stance, like a real stride */
        const s = Math.sin(ph) + 0.22 * Math.sin(2 * ph + 0.7), c = Math.cos(ph);
        l.leg.rotation.x = air ? (off ? -0.9 : 0.25) : -s * amp;
        l.shin.rotation.x = air ? 0.9 : Math.max(0, -c) * amp * (0.9 + run * 0.8) + 0.04;
        l.arm.rotation.x = air ? -0.7 : s * amp * 0.9;
        l.fore.rotation.x = air ? -0.5 : -(0.18 + run * 0.95 + 0.25 * Math.max(0, Math.sin(ph + Math.PI)));
      });
      body.position.y = Math.abs(Math.cos(phase)) * 0.055 * amp - 0.01;
      /* lateral weight shift + torso roll over the stepping leg */
      body.position.x = Math.sin(phase) * 0.028 * amp + Math.sin(idle * 0.45) * 0.02 * (1 - amp);
      const enterK = pose === 'enter' ? Math.sin(Math.min(1, poseT) * Math.PI) : 0;
      torso.rotation.x = run * 0.16 + enterK * 0.45;
      torso.rotation.y = Math.sin(phase) * 0.12 * amp;
      torso.rotation.z = Math.sin(phase) * 0.05 * amp;
      body.position.y -= enterK * 0.18;
      /* breathing so standing people are alive, not statues */
      torso.scale.y = 1 + Math.sin(idle * 1.9) * (0.008 + 0.01 * (1 - amp));
      /* head stabilises against torso sway and wanders when idle */
      lookT -= dt;
      if (lookT <= 0) { lookT = 2.5 + Math.random() * 3.5; lookYaw = (Math.random() - 0.5) * 0.9; }
      lookCur += (lookYaw - lookCur) * Math.min(1, dt * 2.5);
      head.rotation.y = -torso.rotation.y + lookCur * (speed < 0.4 ? 1 : 0.25);
    },
    setPose(p) { pose = p; poseT = 0; },
  };
}

/* ============================ VEHICLES ============================ */
export type CarKind = 'sedan' | 'sport' | 'suv' | 'taxi' | 'police' | 'kei';
export type CarModel = {
  root: THREE.Group; chassis: THREE.Group; wheels: THREE.Group[]; driver?: THREE.Mesh; cabin?: THREE.Group;
  interior?: THREE.Group; wheelRim?: THREE.Mesh; tail?: THREE.MeshBasicMaterial; bar?: THREE.MeshBasicMaterial[]; ink?: THREE.Mesh;
  setPaint: (c: string) => void;
  spinWheels?: (rot: number, steer: number) => void;
};
/* Tyre and rim are SEPARATE meshes: the old single merged geometry buried
   its spokes inside a solid rim disc, so a spinning wheel looked perfectly
   still. The rim (hub + lip rings + 5 spokes + a red marker on both faces)
   is wider than the tyre sidewall, so its rotation is clearly visible. */
const tyreGeo = merge([
  paint(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 20).rotateZ(Math.PI / 2), '#2b2536'),
]);
const rimGeo = merge([
  paint(new THREE.CylinderGeometry(0.09, 0.09, 0.31, 12).rotateZ(Math.PI / 2), '#ded5c4'),
  paint(new THREE.TorusGeometry(0.205, 0.03, 8, 24).rotateY(Math.PI / 2).translate(0.14, 0, 0), '#e8d9c6'),
  paint(new THREE.TorusGeometry(0.205, 0.03, 8, 24).rotateY(Math.PI / 2).translate(-0.14, 0, 0), '#e8d9c6'),
  ...[0, 1, 2, 3, 4].map((k) => paint(new THREE.BoxGeometry(0.31, 0.35, 0.075).rotateX((k * Math.PI * 2) / 5), '#d9d0be')),
  paint(new THREE.BoxGeometry(0.05, 0.09, 0.09).translate(0.16, 0.21, 0), '#e8544a'),
  paint(new THREE.BoxGeometry(0.05, 0.09, 0.09).translate(-0.16, 0.21, 0), '#e8544a'),
]);
const extrude = (pts: [number, number][], width: number, bevel: number, arches = false) => {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  if (arches) {
    // bottom edge runs rear to front with wheel cut-outs
    for (const z of [-1.35, 1.35]) { s.lineTo(z - 0.45, pts[0][1]); s.absarc(z, pts[0][1] + 0.06, 0.45, Math.PI, 0, true); }
  }
  pts.slice(1).forEach((p) => s.lineTo(p[0], p[1]));
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 8 });
  return g.translate(0, 0, -(width - bevel * 2) / 2).rotateY(-Math.PI / 2);
};

export function makeCar(kind: CarKind, color: string): CarModel {
  const root = new THREE.Group(), chassis = new THREE.Group(), cabin = new THREE.Group(), interior = new THREE.Group();
  root.add(chassis);
  chassis.add(cabin, interior);
  const sport = kind === 'sport', suv = kind === 'suv', kei = kind === 'kei';
  const belt = sport ? 0.82 : suv ? 1.08 : kei ? 1.0 : 0.94, roof = sport ? 1.2 : suv ? 1.78 : kei ? 1.6 : 1.45;
  const W = 1.86;
  const lower = extrude([[-2.2, 0.32], [2.2, 0.32], [2.24, 0.6], [2.12, belt - 0.16], [0.95, belt], [-1.5, belt + 0.02], [-2.18, belt - 0.03], [-2.26, 0.6]], W, 0.07, true);
  const bx = (x: number, y: number, z: number, w: number, h: number, d: number, c: string) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
  const trim = '#3a3148';
  const parts = [
    paint(lower, color), bx(0, 0.4, 2.28, 1.7, 0.2, 0.12, trim), bx(0, 0.42, -2.3, 1.7, 0.22, 0.12, trim), bx(0, 0.5, 2.27, 0.66, 0.09, 0.08, color) /* body-colour grille low under the lamps — the dark bar at lens height read as a black line from the headlights */,
    bx(0.94, 0.38, 0, 0.06, 0.12, 1.7, trim), bx(-0.94, 0.38, 0, 0.06, 0.12, 1.7, trim),
    bx(1.02, belt + 0.1, 0.75, 0.2, 0.15, 0.12, color), bx(-1.02, belt + 0.1, 0.75, 0.2, 0.15, 0.12, color),
    bx(0.94, belt - 0.14, -0.35, 0.05, 0.05, 0.2, trim), bx(-0.94, belt - 0.14, -0.35, 0.05, 0.05, 0.2, trim),
  ];
  if (sport) parts.push(bx(0, 1.1, -2.05, 1.7, 0.06, 0.36, color), bx(0.6, 0.95, -2.05, 0.08, 0.3, 0.2, trim), bx(-0.6, 0.95, -2.05, 0.08, 0.3, 0.2, trim), bx(0.28, belt - 0.035, 1.5, 0.2, 0.05, 1.1, '#fff0d8'), bx(-0.28, belt - 0.035, 1.5, 0.2, 0.05, 1.1, '#fff0d8'));
  if (kind === 'police') parts.push(bx(0.945, 0.68, 0, 0.04, 0.3, 2.5, '#fff0d8'), bx(-0.945, 0.68, 0, 0.04, 0.3, 2.5, '#fff0d8'), bx(0, 0.4, 2.4, 1.16, 0.3, 0.08, trim) /* push bar lowered below the lenses: at y0.6/z2.42 it sat directly in front of the headlights like a black plate */);
  if (kind === 'taxi') for (let k = 0; k < 10; k++) for (const s of [-1, 1]) parts.push(bx(s * 0.945, 0.72 + (k % 2) * 0.09, -1 + k * 0.22, 0.03, 0.09, 0.22, INK));
  const shell = new THREE.Mesh(merge(parts), plainMat);
  shell.castShadow = shell.receiveShadow = true;
  /* remember exactly which vertices carry the body paint so a spray shop
     can recolour the car without repainting bumpers/trim */
  const paintAttr = shell.geometry.getAttribute('color') as THREE.BufferAttribute;
  const paintTarget = new THREE.Color(color);
  const paintMask = new Uint8Array(paintAttr.count);
  for (let i = 0; i < paintAttr.count; i++) {
    if (Math.abs(paintAttr.getX(i) - paintTarget.r) < 0.002 && Math.abs(paintAttr.getY(i) - paintTarget.g) < 0.002 && Math.abs(paintAttr.getZ(i) - paintTarget.b) < 0.002) paintMask[i] = 1;
  }
  const setPaint = (c: string) => {
    const nc = new THREE.Color(c);
    for (let i = 0; i < paintAttr.count; i++) if (paintMask[i]) paintAttr.setXYZ(i, nc.r, nc.g, nc.b);
    paintAttr.needsUpdate = true;
  };
  const ink = new THREE.Mesh(shell.geometry, inkCar);
  chassis.add(shell, ink);

  const back = suv ? -2 : kei ? -1.95 : sport ? -1.55 : -1.45, front = sport ? 1.0 : 0.95;
  const rb = suv ? -1.85 : kei ? -1.8 : -0.95, rf = suv ? 0.3 : kei ? 0.55 : 0.15;
  const glass = new THREE.Mesh(extrude([[back, belt - 0.02], [front, belt - 0.02], [rf, roof - 0.05], [rb, roof - 0.05]], W - 0.24, 0.05), glassMat);
  const top = [bx(0, roof, (rb + rf) / 2, W - 0.32, 0.07, rf - rb + 0.1, color)];
  for (const s of [-1, 1]) {
    const pil = (z0: number, y0: number, z1: number, y1: number) => {
      const l = Math.hypot(z1 - z0, y1 - y0);
      return paint(new THREE.BoxGeometry(0.07, 0.08, l).rotateX(-Math.atan2(y1 - y0, z1 - z0)).translate(s * (W / 2 - 0.13), (y0 + y1) / 2, (z0 + z1) / 2), color);
    };
    top.push(pil(front, belt, rf, roof), pil(back, belt, rb, roof), bx(s * (W / 2 - 0.12), (belt + roof) / 2, -0.42, 0.07, roof - belt, 0.09, color));
  }
  if (kind === 'taxi') top.push(bx(0, roof + 0.13, -0.35, 0.7, 0.2, 0.25, '#fff0d8'));
  const topMesh = new THREE.Mesh(merge(top), plainMat);
  topMesh.castShadow = true;
  const driver = new THREE.Mesh(merge([
    paint(new THREE.CapsuleGeometry(0.23, 0.28, 4, 8).translate(0.4, belt - 0.01, -0.2), any(cloth)),
    paint(new THREE.SphereGeometry(0.15, 10, 8).translate(0.4, belt + (sport ? 0.24 : 0.33), -0.16), any(skins)),
    paint(new THREE.SphereGeometry(0.155, 10, 8).translate(0.4, belt + (sport ? 0.25 : 0.36), -0.19), '#33253a'),
  ]), plainMat);
  cabin.add(topMesh, glass, driver);

  // lights — lenses sit PROUD of the shell: the extruded body bevel reaches
  // z~2.31 at the nose (plus the ink outline on top), so the old lens front
  // face at z=2.28 was buried under the bodywork and a dark sliver of shell /
  // bumper cut across it like a black beam. Lens front face now at z=2.37.
  const lens = new THREE.Mesh(merge([bx(0.68, 0.66, 2.31, 0.37, 0.13, 0.12, '#fff2c4'), bx(-0.68, 0.66, 2.31, 0.37, 0.13, 0.12, '#fff2c4')]), lightMat);
  lens.castShadow = lens.receiveShadow = false;
  chassis.add(lens);
  const tail = new THREE.MeshBasicMaterial({ color: '#a32a38' });
  chassis.add(new THREE.Mesh(merge([bx(0.68, 0.72, -2.3, 0.4, 0.12, 0.12, '#fff'), bx(-0.68, 0.72, -2.3, 0.4, 0.12, 0.12, '#fff')]), tail));
  let bar: THREE.MeshBasicMaterial[] | undefined;
  if (kind === 'police') {
    bar = [new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial()];
    [0.35, -0.35].forEach((x, k) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.15, 0.24), bar![k]);
      m.position.set(x, roof + 0.13, -0.35);
      cabin.add(m);
    });
  }
  // first-person interior: dashboard, wheel, roof edge and pillars
  const eye = belt + (sport ? 0.24 : 0.34);
  const inside = new THREE.Mesh(merge([
    bx(0, belt + 0.02, 0.32, 1.76, 0.12, 1.3, '#4a3b52'), bx(0.4, belt + 0.11, 0.86, 0.46, 0.08, 0.2, trim), bx(-0.1, belt + 0.13, 0.84, 0.26, 0.12, 0.03, '#6fb3b8'),
    bx(0, eye + 0.34, 0.45, 1.7, 0.07, 0.14, trim),
    ...[-1, 1].map((s) => paint(new THREE.BoxGeometry(0.06, 0.06, 0.75).rotateX(0.62).translate(s * 0.82, eye + 0.1, 0.7), trim)),
    bx(-0.1, eye + 0.24, 0.42, 0.26, 0.07, 0.03, '#a5c7cb'),
  ]), plainMat);
  const wheelRim = new THREE.Mesh(merge([
    paint(new THREE.TorusGeometry(0.17, 0.02, 8, 26), '#2b2536'), paint(new THREE.BoxGeometry(0.32, 0.035, 0.02), '#2b2536'), paint(new THREE.BoxGeometry(0.035, 0.16, 0.02).translate(0, -0.08, 0), '#2b2536'),
  ]), plainMat);
  wheelRim.position.set(0.4, belt + 0.13, 0.62);
  interior.add(inside, wheelRim);
  interior.visible = false;

  const wheelTyres: THREE.Mesh[] = [], wheelRims: THREE.Mesh[] = [];
  const wheels = ([[0.84, 1.35], [-0.84, 1.35], [0.84, -1.35], [-0.84, -1.35]] as const).map(([x, z]) => {
    const g = new THREE.Group();
    g.rotation.order = 'YXZ'; /* steer yaw stays outside the spin axis */
    g.position.set(x, 0.36, z);
    const tm = new THREE.Mesh(tyreGeo, plainMat);
    tm.castShadow = true;
    const rm = new THREE.Mesh(rimGeo, plainMat);
    g.add(tm, rm);
    wheelTyres.push(tm);
    wheelRims.push(rm);
    root.add(g);
    return g;
  });
  /* Spin tyre + rim about the axle (group X); front groups steer. rot > 0
     rolls forward, rot < 0 rolls backward — the same wheelRot game.ts feeds
     every car, so rim spin always matches the direction of travel. */
  const spinWheels = (rot: number, steer: number) => {
    wheels.forEach((w, k) => {
      w.rotation.y = k < 2 ? steer * 0.5 : 0;
      wheelTyres[k].rotation.x = rot;
      wheelRims[k].rotation.x = rot;
    });
  };
  root.userData.eye = eye;
  if (kei) root.scale.setScalar(0.9);
  return { root, chassis, wheels, driver, cabin, interior, wheelRim, tail, bar, ink, setPaint, spinWheels };
}

/** Big stylised sword carried on the hero's back (reference-pic style). */
export function makeSword(): THREE.Group {
  const g = new THREE.Group();
  const part = (geo: THREE.BufferGeometry, col: string) => {
    const m = new THREE.Mesh(paint(geo, col), plainMat);
    m.castShadow = true;
    g.add(m);
    return m;
  };
  part(new THREE.BoxGeometry(0.085, 1.05, 0.022).translate(0, 0.62, 0), '#cfd6de');
  const tip = part(new THREE.ConeGeometry(0.06, 0.22, 4).scale(1, 1, 0.28).translate(0, 1.24, 0), '#cfd6de');
  tip.rotation.y = Math.PI / 4;
  part(new THREE.BoxGeometry(0.26, 0.05, 0.07).translate(0, 0.06, 0), '#e6a54f');
  part(new THREE.CylinderGeometry(0.028, 0.032, 0.26, 8).translate(0, -0.1, 0), '#5b3b2e');
  part(new THREE.SphereGeometry(0.045, 8, 6).translate(0, -0.26, 0), '#e6a54f');
  return g;
}
