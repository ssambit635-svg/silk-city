import * as THREE from 'three';
import { BLOCK_HALF, BRIDGE_END, BRIDGE_Z, EDGE, HALF, N, PITCH, blockPos, buildCity, nodePos } from './city';
import type { Box, City, SignalState } from './city';
import { makeCar, makeHuman, makeSword, randomOutfit } from './models';
import { AssetLibrary, carFromTemplate, characterFromTemplate, loadManifest, tintedCharacter } from './assets';
import type { CarKind, CarModel, Human } from './models';
import { Sound } from './sound';

export type Hud = {
  cash: number; score: number; best: number; level: number; done: number; need: number; stars: number; searching: boolean;
  health: number; carHealth: number; inCar: boolean; speed: number; first: boolean; title: string; text: string; time: number; timeMax: number;
  distance: number; enemy: number; prompt: string; arrest: number; muted: boolean;
  arrow: number; tod: number;
};
export type Events = { hud: (h: Hud) => void; toast: (t: string, sub?: string) => void; pause: () => void; dead: (why: string) => void; photo: (on: boolean) => void };

type P2 = { x: number; z: number };
type Nav = { i: number; j: number; dx: number; dz: number; crossing: boolean };
type Car = P2 & {
  m: CarModel; kind: CarKind; y: number; yaw: number; vx: number; vz: number; spin: number; steer: number; hp: number;
  mode: 'parked' | 'traffic' | 'police' | 'player' | 'runner' | 'dead'; nav: Nav; wait: number; skip: number; stuck: number; reverse: number;
  roll: number; pitch: number; accel: number; wheelRot: number; hitCd: number; smoke: number;
};
type Ped = P2 & { h: Human; yaw: number; block: number; sx: number; sz: number; cw: number; speed: number; panic: number; down: number; vx: number; vz: number; crossing: boolean; pause: number };
type Mission = { kind: 'run' | 'chase' | 'heat' | 'race'; phase: number; x: number; z: number; time: number; timeMax: number; title: string; text: string; car?: Car; pts?: P2[] };
type Bill = { m: THREE.Group; x: number; y: number; z: number; vx: number; vy: number; vz: number; value: number; life: number };

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const d2 = (a: P2, b: P2) => Math.hypot(a.x - b.x, a.z - b.z);
const LANE = 3.6;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const PAINTS = ['#e8604c', '#2d8a86', '#efac3d', '#5b4b9a', '#f3e2c7', '#c7486b', '#3f78b5', '#4c4560', '#6da06b'];
const BEST_KEY = 'sunset-harbor-best';
/* localStorage can throw (blocked cookies, sandboxed frames) — never let it kill the game */
function loadBest() {
  try {
    const n = Number(localStorage.getItem(BEST_KEY) || 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch { return 0; }
}
const SPRAY = { x: 332, z: BRIDGE_Z, r: 5.5, cost: 150 };
const TOD_NAMES = ['Day', 'Sunset', 'Night'];
type TodMode = {
  top: string; mid: string; bot: string; sunDir: [number, number, number]; sunCol: string; cloud: string; shade: string;
  fog: string; fogNear: number; fogFar: number; sun: string; sunInt: number; hemiSky: string; hemiGround: string; hemiInt: number; night: number;
};
const TODS: TodMode[] = [
  { top: '#2f7fe0', mid: '#7ec8f7', bot: '#ffe3b8', sunDir: [-0.45, 0.8, -0.3], sunCol: '#fff3d0', cloud: '#ffffff', shade: '#bcd9ff', fog: '#bfe3f5', fogNear: 170, fogFar: 1150, sun: '#fff2d8', sunInt: 3.4, hemiSky: '#cfe8ff', hemiGround: '#e8c9a8', hemiInt: 2.2, night: 0 },
  { top: '#3d5a99', mid: '#b98bb4', bot: '#fb9e6e', sunDir: [-0.62, 0.42, -0.55], sunCol: '#ffd9a0', cloud: '#ffc4a3', shade: '#e8907c', fog: '#eeb092', fogNear: 110, fogFar: 950, sun: '#ffdcae', sunInt: 3.1, hemiSky: '#dccbf5', hemiGround: '#c98a78', hemiInt: 2.35, night: 0 },
  { top: '#141b38', mid: '#2c3060', bot: '#7a5a8a', sunDir: [0.45, 0.62, 0.35], sunCol: '#dfe8ff', cloud: '#3a4066', shade: '#232847', fog: '#2c2c4e', fogNear: 75, fogFar: 720, sun: '#9db4ff', sunInt: 1.15, hemiSky: '#5a6fb0', hemiGround: '#3a3050', hemiInt: 1.2, night: 1 },
];

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(62, 1, 0.12, 1500);
  private sun = new THREE.DirectionalLight('#fff2d8', 3.4);
  private hemi = new THREE.HemisphereLight('#cfe8ff', '#e8c9a8', 2.2);
  private city: City;
  private lib: AssetLibrary | null = null;
  private heroSwapped = false;
  private enterT = 0;
  private enterFrom = { x: 0, z: 0 };
  private sound = new Sound();
  private raf = 0;
  private last = 0;
  private t = 0;
  private hudT = 0;
  private running = false;
  private keys = new Set<string>();
  touch = { x: 0, y: 0, action: false, sprint: false };
  private locked = false;
  private lockFailed = false;
  private dragId = -1;
  private dragX = 0;
  private dragY = 0;
  private radar: HTMLCanvasElement | null = null;

  private yaw = 0;
  private pitch = -0.12;
  private lookIdle = 9;
  private zoom = 1;
  private camDist = 4;
  private shake = 0;
  private first = false;
  private pivot = new THREE.Vector3();

  private pl = { x: 0, z: 0, y: 0, vx: 0, vz: 0, vy: 0, yaw: 0, hp: 100, down: 0 };
  private hero: Human;
  private car: Car | null = null;
  private cars: Car[] = [];
  private peds: Ped[] = [];
  private bills: Bill[] = [];
  private mission: Mission | null = null;
  private nextMission = 0;
  private missionNo = 0;
  private level = 1;
  private done = 0;
  private cash = 0;
  private score = 0;
  private best = loadBest();
  private stars = 0;
  private unseen = 0;
  private crimeCd = 0;
  private arrest = 0;
  private spawnCd = 0;
  private signal: SignalState = { x: 'g', z: 'r' };
  private beam: THREE.Mesh;
  private ring: THREE.Mesh;
  private puffs: { m: THREE.Mesh; vx: number; vy: number; vz: number; life: number; max: number }[] = [];
  private puffI = 0;
  private skids: THREE.InstancedMesh;
  private skidI = 0;
  private dummy = new THREE.Object3D();
  private canvas: HTMLCanvasElement;
  private ev: Events;
  private starter!: Car;
  private skyMesh!: THREE.Mesh;
  private skyU!: Record<string, THREE.IUniform>;
  /* time-of-day state (lerped every frame toward TODS[todIndex]) */
  private todIndex = 0;
  private todNight = 0;
  private cTop = new THREE.Color(TODS[0].top);
  private cMid = new THREE.Color(TODS[0].mid);
  private cBot = new THREE.Color(TODS[0].bot);
  private cSunCol = new THREE.Color(TODS[0].sunCol);
  private cCloud = new THREE.Color(TODS[0].cloud);
  private cShade = new THREE.Color(TODS[0].shade);
  private sunDirCur = new THREE.Vector3(...TODS[0].sunDir).normalize();
  private sunOffset = this.sunDirCur.clone().multiplyScalar(260);
  private fogNearCur = TODS[0].fogNear;
  private fogFarCur = TODS[0].fogFar;
  private sprayCd = 0;
  photo = false;
  private qualityPr = 1.5;
  private qualityLevel = 1;
  private petals!: THREE.InstancedMesh;
  private petalMat!: THREE.MeshBasicMaterial;
  private petalSeed: { x: number; y: number; z: number; ph: number }[] = [];

  constructor(canvas: HTMLCanvasElement, ev: Events) {
    this.canvas = canvas;
    this.ev = ev;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.fog = new THREE.Fog('#bfe3f5', 170, 1150);
    this.scene.add(this.hemi);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -95; sc.right = sc.top = 95; sc.near = 10; sc.far = 520;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.12;
    this.scene.add(this.sun, this.sun.target);
    this.makeSky();
    this.city = buildCity(this.scene, this.renderer);

    this.hero = makeHuman({ skin: '#c98a62', hair: '#33253a', top: '#f2668b', trim: '#fff3dc', legs: '#33415e', shoes: '#f5e9d5' });
    this.scene.add(this.hero.root);
    this.addSword(this.hero);

    const kinds: CarKind[] = ['sedan', 'sedan', 'suv', 'sport', 'taxi', 'kei'];
    for (let k = 0; k < 20; k++) this.cars.push(this.newCar(kinds[k % kinds.length], 'traffic'));
    for (let k = 0; k < 26; k++) this.cars.push(this.newCar(kinds[(k + 2) % kinds.length], 'parked'));
    this.starter = this.cars[23];
    for (let k = 0; k < 26; k++) {
      const h = makeHuman(randomOutfit());
      this.scene.add(h.root);
      this.peds.push({ h, x: 0, z: 0, yaw: 0, block: 0, sx: 1, sz: 1, cw: 1, speed: rand(1.1, 1.7), panic: 0, down: 0, vx: 0, vz: 0, crossing: false, pause: 0 });
    }
    const beamMat = new THREE.MeshBasicMaterial({ color: '#ffc84f', transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false, fog: false });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 2.2, 60, 24, 1, true).translate(0, 30, 0), beamMat);
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.13, 8, 40).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffdf8d' }));
    this.scene.add(this.beam, this.ring);
    const pg = new THREE.IcosahedronGeometry(0.5, 1);
    for (let k = 0; k < 60; k++) {
      const m = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
      m.visible = false;
      this.scene.add(m);
      this.puffs.push({ m, vx: 0, vy: 0, vz: 0, life: 0, max: 1 });
    }
    this.skids = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.24, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#332b43', transparent: true, opacity: 0.5, depthWrite: false }), 500);
    this.skids.frustumCulled = false;
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let k = 0; k < 500; k++) this.skids.setMatrixAt(k, this.dummy.matrix);
    this.scene.add(this.skids);

    /* spray & repair arch at the bridge entrance (drive through, $150) */
    const spraySignTex = (() => {
      const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 128;
      const c = cv.getContext('2d')!;
      c.fillStyle = '#241d33'; c.fillRect(0, 0, 1024, 128);
      c.strokeStyle = '#ff5f8f'; c.lineWidth = 8; c.strokeRect(8, 8, 1008, 112);
      c.fillStyle = '#ff8fb3'; c.font = '900 64px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('SPRAY & REPAIR  $150', 512, 68);
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    {
      const pink = new THREE.MeshToonMaterial({ color: '#ff5f8f' });
      const dark = new THREE.MeshToonMaterial({ color: '#35324a' });
      for (const s of [-1, 1]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.3, 6.4, 1.3), pink);
        pillar.position.set(SPRAY.x, 3.2, SPRAY.z + s * 7.8);
        pillar.castShadow = true;
        this.scene.add(pillar);
        this.city.extras.push({ x0: SPRAY.x - 0.7, x1: SPRAY.x + 0.7, z0: SPRAY.z + s * 7.8 - 0.7, z1: SPRAY.z + s * 7.8 + 0.7, h: 6.4 });
      }
      const beamTop = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.1, 17.5), dark);
      beamTop.position.set(SPRAY.x, 6.6, SPRAY.z);
      beamTop.castShadow = true;
      this.scene.add(beamTop);
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(16.5, 2), new THREE.MeshBasicMaterial({ map: spraySignTex, fog: false }));
      sign.position.set(SPRAY.x - 0.85, 5.2, SPRAY.z);
      sign.rotation.y = -Math.PI / 2;
      this.scene.add(sign);
    }

    /* falling sakura petals that swirl around the player */
    {
      const cv = document.createElement('canvas'); cv.width = cv.height = 64;
      const c = cv.getContext('2d')!;
      c.fillStyle = '#ffb7d5';
      c.beginPath();
      c.moveTo(32, 6);
      c.bezierCurveTo(50, 22, 54, 40, 32, 58);
      c.bezierCurveTo(10, 40, 14, 22, 32, 6);
      c.fill();
      c.fillStyle = 'rgba(255,255,255,.55)';
      c.beginPath(); c.ellipse(26, 30, 6, 12, -0.4, 0, 7); c.fill();
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
      this.petalMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.9, alphaTest: 0.25, side: THREE.DoubleSide, depthWrite: false });
      this.petals = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.26, 0.2), this.petalMat, 200);
      this.petals.frustumCulled = false;
      for (let k = 0; k < 200; k++) this.petalSeed.push({ x: rand(-38, 38), y: rand(0.3, 15), z: rand(-38, 38), ph: rand(0, 6.28) });
      this.scene.add(this.petals);
    }

    this.bind();
    this.resize();
    this.reset();
    this.raf = requestAnimationFrame(this.loop);
    void this.loadAssets();
  }

  /* ================= lifecycle ================= */
  private makeSky() {
    this.skyU = {
      t: { value: 0 }, topC: { value: this.cTop }, midC: { value: this.cMid }, botC: { value: this.cBot },
      sunDir: { value: this.sunDirCur }, sunCol: { value: this.cSunCol }, cloudC: { value: this.cCloud },
      shadeC: { value: this.cShade }, starAmt: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: this.skyU,
      vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec3 d; uniform float t; uniform vec3 topC; uniform vec3 midC; uniform vec3 botC; uniform vec3 sunDir; uniform vec3 sunCol; uniform vec3 cloudC; uniform vec3 shadeC; uniform float starAmt;
        float h(vec2 p){return fract(sin(dot(p,vec2(12.98,78.23)))*43758.5);}
        float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
        float f(vec2 p){return n(p)*.5+n(p*2.1)*.28+n(p*4.3)*.15+n(p*8.7)*.07;}
        float hash3(vec3 p){return fract(sin(dot(p,vec3(12.9898,78.233,45.164)))*43758.5453);}
        void main(){ vec3 v=normalize(d); float y=max(v.y,0.);
          vec3 c=mix(botC,midC,smoothstep(.0,.18,y));
          c=mix(c,topC,smoothstep(.14,.5,y));
          float s=dot(v,normalize(sunDir));
          c+=sunCol*smoothstep(.75,1.,s)*.35;
          c=mix(c,sunCol,smoothstep(.9970,.9977,s)*.95);
          c=mix(c,sunCol,smoothstep(.985,.997,s)*.18);
          vec2 q=v.xz/(y+.13)*1.15+vec2(t*.006,0.); float k=f(q);
          float e=smoothstep(.03,.2,y);
          float band1=smoothstep(.50,.545,k);
          float band2=smoothstep(.62,.665,k);
          c=mix(c,shadeC,band1*e*.8);
          c=mix(c,cloudC,band2*e*.92);
          vec3 cell=floor(v*230.);
          float star=step(.9982,hash3(cell))*(0.6+0.4*sin(t*2.+hash3(cell+7.)*40.));
          c+=vec3(.9,.95,1.)*star*starAmt*smoothstep(.12,.45,y);
          gl_FragColor=vec4(c,1.); }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(1300, 32, 20), mat);
    sky.onBeforeRender = () => { this.skyU.t.value = this.t; };
    sky.name = 'sky';
    this.skyMesh = sky;
    this.scene.add(sky);
  }

  reset() {
    this.level = 1; this.done = 0; this.cash = 0; this.score = 0; this.missionNo = 0;
    this.respawn();
  }

  /** Put the player back on the street next to a parked car. */
  respawn() {
    for (const c of this.cars.filter((q) => q.mode === 'police' || q.mode === 'runner')) this.scene.remove(c.m.root);
    this.cars = this.cars.filter((c) => c.mode !== 'police' && c.mode !== 'runner');
    if (this.car) { this.car.mode = 'parked'; this.car = null; }
    this.bills.forEach((b) => this.scene.remove(b.m));
    this.bills = [];
    Object.assign(this.pl, { x: 34.6, z: 16, y: 0.15, vx: 0, vz: 0, vy: 0, yaw: 0, hp: 100, down: 0 });
    this.yaw = 0; this.pitch = -0.08; this.lookIdle = 9;
    this.pivot.set(34.6, 1.6, 16);
    this.stars = 0; this.arrest = 0; this.unseen = 0;
    this.mission = null; this.nextMission = 2;
    this.cars.forEach((c) => {
      this.heal(c);
      if (c.mode === 'traffic') this.placeTraffic(c, 25, 260);
      else { c.mode = 'parked'; this.placeParked(c, 12, 240); }
    });
    /* the guaranteed starter car: always the same tagged car, parked by the spawn */
    {
      const s = this.starter;
      if (!this.cars.includes(s)) this.cars.push(s);
      this.heal(s);
      s.mode = 'parked';
      let placed = false;
      for (const z of [20, 26, 14, 33, 7, 40, 0]) {
        const p = { x: 37.4, z };
        const push = this.pushOut(p.x, p.z, 1.2);
        if (Math.hypot(push.x, push.z) > 0.05 || !this.free(p, 6.5, s)) continue;
        Object.assign(s, p, { yaw: 0, y: 0 });
        placed = true;
        break;
      }
      if (!placed) this.placeParked(s, 4, 40);
    }
    this.peds.forEach((p) => this.placePed(p, 6, 100));
    for (let k = 0; k < 26; k++) this.scatterBill();
    this.keys.clear();
  }

  start() {
    this.running = true;
    this.sound.resume();
    this.lock();
  }
  pause() {
    if (!this.running) return;
    if (this.photo) { this.photo = false; this.ev.photo(false); }
    this.running = false;
    this.keys.clear();
    this.sound.quiet();
    if (document.pointerLockElement) document.exitPointerLock();
  }
  setRadar(c: HTMLCanvasElement | null) { this.radar = c; }
  toggleMute() { this.sound.toggle(); this.pushHud(); }
  private addSword(h: Human) {
    const s = makeSword();
    s.scale.setScalar(0.85);
    s.position.set(0.15, 1.02, -0.24);
    s.rotation.set(0.2, 0, 0.55);
    h.body.add(s);
  }
  /* Swap procedural cars/people for real GLB models when the library arrives. */
  private async loadAssets() {
    const manifest = await loadManifest();
    if (!manifest) return;
    const paintFor = (kind: CarKind) => kind === 'taxi' ? '#f3b63f' : kind === 'police' ? '#4a4f8f' : pick(PAINTS);
    let charArrivals = 0;
    /* hooks fire per-file as downloads finish: first models appear in
       seconds instead of waiting for the slowest/biggest one */
    const lib = await AssetLibrary.load(manifest, {
      hero: (tpl) => {
        if (this.heroSwapped) return;
        this.heroSwapped = true;
        const hero = characterFromTemplate(tpl);
        this.scene.remove(this.hero.root);
        this.hero = hero;
        this.scene.add(hero.root);
        this.addSword(hero);
        hero.root.position.set(this.pl.x, this.pl.y, this.pl.z);
        hero.root.rotation.y = this.pl.yaw;
      },
      character: (tpl) => {
        const slot = charArrivals++;
        this.peds.forEach((p, i) => {
          if (slot > 0 && i % 2 !== slot % 2) return;
          const nh = tintedCharacter(tpl);
          this.scene.remove(p.h.root);
          p.h = nh;
          this.scene.add(nh.root);
          nh.root.position.set(p.x, 0, p.z);
          nh.root.rotation.y = p.yaw;
        });
      },
      car: (kind, tpl) => {
        for (const c of this.cars) {
          if (c.kind !== kind) continue;
          const nm = carFromTemplate(tpl, kind, paintFor(kind));
          this.scene.remove(c.m.root);
          c.m = nm;
          this.scene.add(nm.root);
        }
      },
    });
    this.lib = lib;
  }
  refreshHud() { this.pushHud(); }
  toMenu() { this.pause(); this.menu = true; }
  togglePhoto() {
    this.photo = !this.photo;
    this.ev.photo(this.photo);
    if (this.photo) {
      this.keys.clear();
      this.sound.quiet();
      if (document.pointerLockElement) document.exitPointerLock();
    } else this.lock();
  }
  cycleTod() {
    this.todIndex = (this.todIndex + 1) % TODS.length;
    this.ev.toast(TOD_NAMES[this.todIndex], 'Time of day — press T to change again');
  }
  cycleQuality() {
    const levels = [
      { pr: 1, shadow: false, label: 'Performance' },
      { pr: 1.5, shadow: true, label: 'Balanced' },
      { pr: 2, shadow: true, label: 'Ultra' },
    ];
    this.qualityLevel = (this.qualityLevel + 1) % levels.length;
    const q = levels[this.qualityLevel];
    this.qualityPr = q.pr;
    this.sun.castShadow = q.shadow;
    this.resize();
    this.ev.toast(`Quality: ${q.label}`, q.shadow ? 'Shadows on' : 'Shadows off, full speed');
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.off.forEach((f) => f());
    this.sound.close();
    this.renderer.dispose();
  }

  /* ================= input ================= */
  private off: (() => void)[] = [];
  private lock() {
    if (matchMedia('(pointer: coarse)').matches || !this.canvas.requestPointerLock) { this.lockFailed = true; return; }
    try {
      const r = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      r?.catch?.(() => { this.lockFailed = true; });
    } catch { this.lockFailed = true; }
  }
  private bind() {
    const on = (t: EventTarget, n: string, f: (e: never) => void) => {
      t.addEventListener(n, f as EventListener, { passive: false });
      this.off.push(() => t.removeEventListener(n, f as EventListener));
    };
    on(window, 'resize', () => this.resize());
    on(window, 'blur', () => this.keys.clear());
    on(document, 'pointerlockerror', () => { this.lockFailed = true; });
    on(document, 'pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === this.canvas;
      if (this.locked) this.lockFailed = false;
      else if (was && this.running) this.ev.pause();
    });
    on(document, 'visibilitychange', () => { if (document.hidden && this.running) this.ev.pause(); });
    on(window, 'keydown', (e: KeyboardEvent) => {
      if (!this.running) return;
      if (['Space', 'Tab'].includes(e.code) || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyF' || e.code === 'KeyE') this.useCar();
      if (e.code === 'KeyV') this.toggleView();
      if (e.code === 'KeyH') this.sound.horn();
      if (e.code === 'KeyM') this.toggleMute();
      if (e.code === 'KeyT') this.cycleTod();
      if (e.code === 'KeyC') this.togglePhoto();
      if (e.code === 'Escape' && this.photo) this.togglePhoto();
      else if (e.code === 'Escape' || e.code === 'KeyP') this.ev.pause();
    });
    on(window, 'keyup', (e: KeyboardEvent) => this.keys.delete(e.code));
    on(this.canvas, 'pointerdown', (e: PointerEvent) => {
      if (!this.running) return;
      if (e.pointerType === 'mouse' && !this.locked) this.lock();
      this.dragId = e.pointerId; this.dragX = e.clientX; this.dragY = e.clientY;
    });
    on(window, 'pointermove', (e: PointerEvent) => {
      if (!this.running) return;
      if (this.locked) this.look(e.movementX, e.movementY, 0.0023);
      else if (e.pointerId === this.dragId) {
        this.look(e.clientX - this.dragX, e.clientY - this.dragY, 0.0055);
        this.dragX = e.clientX; this.dragY = e.clientY;
      } else if (e.pointerType === 'mouse' && this.lockFailed) this.look(e.movementX, e.movementY, 0.003);
    });
    const end = (e: PointerEvent) => { if (e.pointerId === this.dragId) this.dragId = -1; };
    on(window, 'pointerup', end);
    on(window, 'pointercancel', end);
    on(this.canvas, 'contextmenu', (e: Event) => e.preventDefault());
    on(this.canvas, 'wheel', (e: WheelEvent) => { e.preventDefault(); this.zoom = clamp(this.zoom + Math.sign(e.deltaY) * 0.12, 0.65, 1.8); });
  }
  private look(dx: number, dy: number, s: number) {
    if (Math.abs(dx) + Math.abs(dy) > 400) return;
    this.yaw -= dx * s;
    this.pitch = clamp(this.pitch - dy * s, -1.15, 0.85);
    this.lookIdle = 0;
  }
  toggleView() { this.first = !this.first; if (this.first) this.pitch = clamp(this.pitch, -0.3, 0.3); }
  private resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.qualityPr));
    this.renderer.setSize(w, h, false);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
  }

  /* ================= spawning ================= */
  private newCar(kind: CarKind, mode: Car['mode']): Car {
    const color = kind === 'taxi' ? '#f3b63f' : kind === 'police' ? '#4a4f8f' : kind === 'kei' ? pick(['#f7c3d9', '#a8e6ff', '#c5f0c0', '#ffe29a', '#e3d7ff', '#ffd1b8']) : pick(PAINTS);
    const m = this.lib?.makeCar(kind, color) ?? makeCar(kind, color);
    this.scene.add(m.root);
    return {
      m, kind, mode, x: 0, z: 0, y: 0, yaw: 0, vx: 0, vz: 0, spin: 0, steer: 0, hp: 100, nav: { i: 0, j: 0, dx: 1, dz: 0, crossing: false },
      wait: 0, skip: 0, stuck: 0, reverse: 0, roll: 0, pitch: 0, accel: 0, wheelRot: 0, hitCd: 0, smoke: 0,
    };
  }
  private heal(c: Car) { c.hp = 100; c.vx = c.vz = c.spin = c.steer = c.stuck = c.reverse = c.wait = 0; }
  private inView(p: P2) {
    const a = wrap(Math.atan2(p.x - this.pl.x, p.z - this.pl.z) - this.yaw);
    return Math.abs(a) < 0.95 && d2(p, this.pl) < 170;
  }
  private free(p: P2, r: number, self?: Car) { return !this.cars.some((c) => c !== self && d2(c, p) < r); }
  private placeTraffic(c: Car, min: number, max: number, hide = false) {
    const tryAt = (i: number, j: number, dx: number, dz: number, back: number) => {
      const p = { x: nodePos(i) - dx * back - dz * LANE, z: nodePos(j) - dz * back + dx * LANE };
      const d = d2(p, this.pl);
      if (d < min || d > max || !this.free(p, 9, c) || (hide && this.inView(p))) return false;
      this.heal(c);
      Object.assign(c, p, { y: 0 });
      c.yaw = Math.atan2(dx, dz);
      c.nav = { i, j, dx, dz, crossing: false };
      c.vx = dx * 7; c.vz = dz * 7;
      return true;
    };
    for (let k = 0; k < 50; k++) {
      const i = Math.floor(rand(0, N + 1)), j = Math.floor(rand(0, N + 1));
      const [dx, dz] = pick(DIRS);
      if (i - dx < 0 || i - dx > N || j - dz < 0 || j - dz > N) continue;
      if (tryAt(i, j, dx, dz, rand(24, 66))) return true;
    }
    /* deterministic fallback: never leave a car buried at 0,0 inside the landmark */
    for (const back of [40, 18, 62, 80, 8]) {
      for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) for (const [dx, dz] of DIRS) {
        if (i - dx < 0 || i - dx > N || j - dz < 0 || j - dz > N) continue;
        if (tryAt(i, j, dx, dz, back)) return true;
      }
    }
    return false;
  }
  private placeParked(c: Car, min: number, max: number) {
    const curb = (i: number, b: number, dx: number, dz: number, o: number) =>
      dx ? { x: blockPos(b) + o, z: nodePos(i) + dx * 7.6 } : { x: nodePos(i) - dz * 7.6, z: blockPos(b) + o };
    const tryAt = (p: P2, dx: number, dz: number, checkView: boolean) => {
      const d = d2(p, this.pl);
      if (d < min || d > max || !this.free(p, 7, c) || (checkView && this.inView(p))) return false;
      this.heal(c);
      Object.assign(c, p, { y: 0 });
      c.yaw = Math.atan2(dx, dz);
      c.vx = c.vz = 0;
      return true;
    };
    for (let k = 0; k < 50; k++) {
      const i = Math.floor(rand(0, N + 1)), b = Math.floor(rand(0, N)), [dx, dz] = pick(DIRS), o = rand(-27, 27);
      if (tryAt(curb(i, b, dx, dz, o), dx, dz, true)) return;
    }
    /* deterministic fallback scan (still in-range and free, view check relaxed last) */
    for (const checkView of [true, false]) {
      for (let i = 0; i <= N; i++) for (let b = 0; b < N; b++) for (const [dx, dz] of DIRS) for (const o of [-24, -12, 0, 12, 24]) {
        if (tryAt(curb(i, b, dx, dz, o), dx, dz, checkView)) return;
      }
    }
  }
  private placePed(p: Ped, min: number, max: number) {
    for (let k = 0; k < 40; k++) {
      const b = Math.floor(rand(0, N * N)), sx = pick([-1, 1]), sz = pick([-1, 1]), o = rand(-33, 33);
      const along = Math.random() < 0.5;
      const q = { x: blockPos(Math.floor(b / N)) + (along ? o : sx * 33), z: blockPos(b % N) + (along ? sz * 33 : o) };
      const d = d2(q, this.pl);
      if (d < min || d > max) continue;
      Object.assign(p, q, { block: b, sx, sz, down: 0, panic: 0, vx: 0, vz: 0, crossing: false, cw: along ? 0 : 1 });
      return;
    }
  }
  private makeBill(x: number, y: number, z: number, value: number, life = 1e9) {
    const g = new THREE.Group();
    const a = new THREE.Mesh(BILL, BILL_MAT), b = new THREE.Mesh(BAND, BAND_MAT);
    a.castShadow = true;
    g.add(a, b);
    this.scene.add(g);
    const bill: Bill = { m: g, x, y, z, vx: 0, vy: 0, vz: 0, value, life };
    this.bills.push(bill);
    return bill;
  }
  private scatterBill() {
    const i = Math.floor(rand(0, N + 1)), b = Math.floor(rand(0, N)), o = rand(-30, 30), s = pick([-1, 1]) * pick([3.6, 11]);
    if (Math.abs(nodePos(i) + s) > EDGE) return;
    const p = Math.random() < 0.5 ? { x: nodePos(i) + s, z: blockPos(b) + o } : { x: blockPos(b) + o, z: nodePos(i) + s };
    this.makeBill(p.x, 0.9, p.z, 50);
  }
  private cashBurst(x: number, z: number, n: number, value: number) {
    for (let k = 0; k < n; k++) {
      const b = this.makeBill(x, 1.4, z, value, 25);
      const a = rand(0, 6.28), s = rand(2, 6);
      b.vx = Math.cos(a) * s; b.vz = Math.sin(a) * s; b.vy = rand(3, 7);
    }
  }
  private puff(x: number, y: number, z: number, color: string, n = 1, power = 1, size = 0.5, life = 0.7) {
    for (let k = 0; k < n; k++) {
      const p = this.puffs[this.puffI++ % this.puffs.length];
      p.m.position.set(x, y, z);
      p.m.visible = true;
      p.m.userData.s = size;
      (p.m.material as THREE.MeshBasicMaterial).color.set(color);
      p.vx = rand(-1, 1) * power; p.vz = rand(-1, 1) * power; p.vy = rand(0.4, 1.4) * power;
      p.life = p.max = life * rand(0.7, 1.2);
    }
  }

  /* ================= collision ================= */
  private near(x: number, z: number, f: (b: Box) => void) {
    const i0 = clamp(Math.floor((x - 4 + HALF) / PITCH), 0, N - 1), i1 = clamp(Math.floor((x + 4 + HALF) / PITCH), 0, N - 1);
    const j0 = clamp(Math.floor((z - 4 + HALF) / PITCH), 0, N - 1), j1 = clamp(Math.floor((z + 4 + HALF) / PITCH), 0, N - 1);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) this.city.blocks[i * N + j].forEach(f);
    if (x > EDGE - 5) this.city.extras.forEach(f);
  }
  /** Push a circle out of walls. Returns the total push vector. */
  private pushOut(x: number, z: number, r: number) {
    let px = 0, pz = 0;
    this.near(x, z, (b) => {
      const X = x + px, Z = z + pz;
      const cx = clamp(X, b.x0, b.x1), cz = clamp(Z, b.z0, b.z1);
      const dx = X - cx, dz = Z - cz, q = dx * dx + dz * dz;
      if (q >= r * r) return;
      if (q > 1e-6) { const d = Math.sqrt(q); px += (dx / d) * (r - d); pz += (dz / d) * (r - d); return; }
      const l = X - b.x0, rr = b.x1 - X, t = Z - b.z0, o = b.z1 - Z, m = Math.min(l, rr, t, o);
      if (m === l) px -= l + r; else if (m === rr) px += rr + r; else if (m === t) pz -= t + r; else pz += o + r;
    });
    const X = x + px, Z = z + pz, lim = EDGE + 0.6 - r;
    if (X > lim && Math.abs(Z - BRIDGE_Z) < 11) {
      const zz = clamp(Z, BRIDGE_Z - 9.1 + r, BRIDGE_Z + 9.1 - r);
      if (Math.abs(zz - Z) > X - lim) px += lim - X; else pz += zz - Z;
      if (X > BRIDGE_END) px += BRIDGE_END - X;
    } else {
      px += clamp(X, -lim, lim) - X;
      pz += clamp(Z, -lim, lim) - Z;
    }
    return { x: px, z: pz };
  }
  /** Distance along a ray to the first building, or max. */
  private ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number) {
    let best = max;
    const hit = (b: Box) => {
      if (b.small) return;
      let t0 = 0, t1 = best;
      for (const [o, d, a, c] of [[ox, dx, b.x0, b.x1], [oy, dy, 0, b.h], [oz, dz, b.z0, b.z1]]) {
        if (Math.abs(d) < 1e-7) { if (o < a || o > c) return; continue; }
        const p = (a - o) / d, q = (c - o) / d;
        t0 = Math.max(t0, Math.min(p, q)); t1 = Math.min(t1, Math.max(p, q));
        if (t0 > t1) return;
      }
      best = Math.min(best, t0);
    };
    const X1 = ox + dx * max, Z1 = oz + dz * max;
    const a = clamp(Math.floor((Math.min(ox, X1) + HALF) / PITCH), 0, N - 1), b = clamp(Math.floor((Math.max(ox, X1) + HALF) / PITCH), 0, N - 1);
    const c = clamp(Math.floor((Math.min(oz, Z1) + HALF) / PITCH), 0, N - 1), d = clamp(Math.floor((Math.max(oz, Z1) + HALF) / PITCH), 0, N - 1);
    for (let i = a; i <= b; i++) for (let j = c; j <= d; j++) this.city.blocks[i * N + j].forEach(hit);
    this.city.extras.forEach(hit);
    return best;
  }
  private sees(a: P2, b: P2) {
    const d = d2(a, b);
    return d < 1 || this.ray(a.x, 1.3, a.z, (b.x - a.x) / d, 0, (b.z - a.z) / d, d) >= d - 0.5;
  }
  private groundY(x: number, z: number) {
    const i = Math.round((x + HALF - PITCH / 2) / PITCH), j = Math.round((z + HALF - PITCH / 2) / PITCH);
    if (i < 0 || j < 0 || i >= N || j >= N) return 0;
    return Math.abs(x - blockPos(i)) < BLOCK_HALF && Math.abs(z - blockPos(j)) < BLOCK_HALF ? 0.15 : 0;
  }

  /* ================= vehicle physics ================= */
  private drive(c: Car, throttle: number, steer: number, hand: boolean, power: number, top: number, dt: number) {
    let fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    let vf = c.vx * fx + c.vz * fz;
    const before = vf;
    if (throttle > 0) vf += (vf < 0 ? 26 : power * Math.max(0, 1 - vf / top)) * throttle * dt;
    else if (throttle < 0) vf += (vf > 0.5 ? -27 : -8 * Math.max(0, 1 + vf / 11)) * -throttle * dt;
    else vf -= vf * 0.45 * dt;
    if (hand) vf -= clamp(vf, -1, 1) * Math.min(Math.abs(vf), 9 * dt);
    if (Math.abs(vf) < 0.06 && !throttle) vf = 0;
    const lat = (c.vx * -fz + c.vz * fx) * Math.exp(-(hand ? 1.5 : c.kind === 'sport' ? 9 : 7.5) * dt);
    c.steer = damp(c.steer, steer, 9, dt);
    const ang = (c.steer * 0.62) / (1 + Math.abs(vf) / 17);
    let rate = (vf * Math.tan(ang)) / 2.7;
    const cap = (hand ? 25 : 17) / Math.max(4, Math.abs(vf));
    rate = clamp(rate, -cap, cap) * (hand ? 1.35 : 1);
    c.spin *= Math.exp(-3.5 * dt);
    const old = c.yaw;
    c.yaw += (rate + c.spin) * dt;
    // keep some momentum in the old direction, so hard turns slide
    const keep = hand ? 0.8 : 0.12, nf = Math.sin(old), nc = Math.cos(old);
    fx = Math.sin(c.yaw); fz = Math.cos(c.yaw);
    const ax = nf * keep + fx * (1 - keep), az = nc * keep + fz * (1 - keep);
    c.vx = ax * vf - nc * lat; c.vz = az * vf + nf * lat;
    c.accel = damp(c.accel, (vf - before) / Math.max(dt, 0.001), 8, dt);
    c.roll = damp(c.roll, clamp(rate * vf * 0.0045, -0.09, 0.09), 7, dt);
    c.x += c.vx * dt; c.z += c.vz * dt;
    c.wheelRot += (vf * dt) / 0.36;
    let hit = 0;
    for (const s of [1.35, -1.35]) {
      const p = this.pushOut(c.x + fx * s, c.z + fz * s, 0.98);
      const l = Math.hypot(p.x, p.z);
      if (l < 1e-4) continue;
      c.x += p.x; c.z += p.z;
      const nx = p.x / l, nz = p.z / l, vn = c.vx * nx + c.vz * nz;
      if (vn < 0) {
        c.vx -= nx * vn * 1.25; c.vz -= nz * vn * 1.25;
        c.spin += clamp((nx * -fz + nz * fx) * -s * vn * 0.05, -2, 2);
        hit = Math.max(hit, -vn);
      }
    }
    c.m.tail?.color.set(throttle < 0 && vf > 0 ? '#ff5a4d' : '#a32a38');
    return { vf, lat, hit };
  }
  private hurtCar(c: Car, impact: number) {
    if (impact < 5) return;
    const near = d2(c, this.pl);
    if (near < 70) {
      this.sound.crash(clamp(impact / 22, 0.15, 1) * (1 - near / 80));
      this.puff(c.x + Math.sin(c.yaw) * 1.6, 0.9, c.z + Math.cos(c.yaw) * 1.6, '#ffd37a', 5, 4, 0.18, 0.35);
    }
    c.hp -= (impact - 4) * (c === this.car ? 1.05 : 1.1);
    if (c === this.car) { this.shake = Math.max(this.shake, clamp(impact / 22, 0.1, 0.8)); this.pl.hp -= Math.max(0, impact - 15) * 0.7; }
  }
  private carPairs() {
    for (let a = 0; a < this.cars.length; a++)
      for (let b = a + 1; b < this.cars.length; b++) {
        const A = this.cars[a], B = this.cars[b];
        if (Math.abs(A.x - B.x) > 5 || Math.abs(A.z - B.z) > 5) continue;
        for (const s of [1.3, -1.3]) for (const q of [1.3, -1.3]) {
          const dx = B.x + Math.sin(B.yaw) * q - A.x - Math.sin(A.yaw) * s, dz = B.z + Math.cos(B.yaw) * q - A.z - Math.cos(A.yaw) * s;
          const d = Math.hypot(dx, dz);
          if (d > 1.96 || d < 0.001) continue;
          const nx = dx / d, nz = dz / d, o = (1.96 - d) / 2;
          A.x -= nx * o; A.z -= nz * o; B.x += nx * o; B.z += nz * o;
          const rel = (A.vx - B.vx) * nx + (A.vz - B.vz) * nz;
          if (rel <= 0) continue;
          // who drove into whom: only blame the player for hits they caused
          const va = A.vx * nx + A.vz * nz, vb = -(B.vx * nx + B.vz * nz);
          const myFault = A === this.car ? va > vb + 3 : vb > va + 3;
          const j = rel * 0.62;
          A.vx -= nx * j; A.vz -= nz * j; B.vx += nx * j; B.vz += nz * j;
          A.spin += clamp((nx * -Math.cos(A.yaw) + nz * Math.sin(A.yaw)) * s * rel * 0.05, -1.5, 1.5);
          B.spin -= clamp((nx * -Math.cos(B.yaw) + nz * Math.sin(B.yaw)) * q * rel * 0.05, -1.5, 1.5);
          const mine = A === this.car ? B : B === this.car ? A : null;
          if (rel > 5 && A.hitCd <= 0 && B.hitCd <= 0) {
            A.hitCd = B.hitCd = 0.35;
            const soft = mine?.mode === 'police' ? 0.6 : 1;
            this.hurtCar(A, A === this.car ? rel * soft : rel); this.hurtCar(B, B === this.car ? rel * soft : rel);
            if (mine?.mode === 'police' && myFault && rel > 9 && this.unseen > 0.5) this.crime('Hit a patrol car');
            if (mine?.mode === 'runner') {
              mine.hp -= rel * 1.7;
              this.addScore(100);
              this.cashBurst(mine.x, mine.z, 2, 25);
            }
          }
        }
      }
  }

  /* ================= AI driving ================= */
  private navFrom(c: Car) {
    let best: Nav | null = null, bs = -1e9;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) for (const [dx, dz] of DIRS) {
      if (i - dx < 0 || i - dx > N || j - dz < 0 || j - dz > N) continue;
      const rx = nodePos(i) - c.x, rz = nodePos(j) - c.z, al = rx * dx + rz * dz;
      if (al < 10 || al > 92) continue;
      const s = (Math.sin(c.yaw) * dx + Math.cos(c.yaw) * dz) * 8 - Math.abs(rx * dz) - Math.abs(rz * dx);
      if (s > bs) { bs = s; best = { i, j, dx, dz, crossing: false }; }
    }
    c.nav = best ?? { i: clamp(Math.round((c.x + HALF) / PITCH), 1, N), j: clamp(Math.round((c.z + HALF) / PITCH), 0, N), dx: 1, dz: 0, crossing: false };
  }
  private follow(c: Car, max: number, dt: number, runner: boolean) {
    const n = c.nav, rx = -n.dz, rz = n.dx;
    let aimX: number, aimZ: number, want = max;
    if (!n.crossing) {
      const ex = nodePos(n.i) - n.dx * 13 + rx * LANE, ez = nodePos(n.j) - n.dz * 13 + rz * LANE;
      const along = (c.x - ex) * n.dx + (c.z - ez) * n.dz;
      aimX = ex + n.dx * (along + 9); aimZ = ez + n.dz * (along + 9);
      const s = this.signal[n.dx ? 'x' : 'z'];
      if (!runner && s !== 'g' && along < -0.6 && along > -22) want = Math.min(want, Math.max(0, (-along - 1.2) * 0.75));
      if (along > -16) want = Math.min(want, runner ? Math.min(13, 8.5 + this.level * 0.7) : 8 + Math.max(0, -along) * 0.3);
      if (along > -1) {
        const opts = DIRS.filter(([x, z]) => !(x === -n.dx && z === -n.dz) && n.i + x >= 0 && n.i + x <= N && n.j + z >= 0 && n.j + z <= N);
        let o = pick(opts);
        if (runner) o = opts.sort((p, q) => d2({ x: nodePos(n.i + q[0]), z: nodePos(n.j + q[1]) }, this.pl) + rand(0, 45) - d2({ x: nodePos(n.i + p[0]), z: nodePos(n.j + p[1]) }, this.pl) - rand(0, 45))[0];
        n.dx = o[0]; n.dz = o[1]; n.crossing = true;
      }
    } else {
      aimX = nodePos(n.i) + n.dx * 13 + rx * LANE; aimZ = nodePos(n.j) + n.dz * 13 + rz * LANE;
      want = runner ? Math.min(12, 7.5 + this.level * 0.7) : 7.5;
      if (Math.hypot(aimX - c.x, aimZ - c.z) < 4.5 || (c.x - aimX) * n.dx + (c.z - aimZ) * n.dz > 0) { n.i += n.dx; n.j += n.dz; n.crossing = false; }
    }
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), v = Math.hypot(c.vx, c.vz);
    // stop for whatever is in front
    c.skip = Math.max(0, c.skip - dt);
    if (!runner && c.skip <= 0) {
      const reach = 5.5 + v * 0.9;
      const check = (p: P2, pad: number) => {
        const x = p.x - c.x, z = p.z - c.z, f = x * fx + z * fz;
        if (f > 0.5 && f < reach + pad && Math.abs(x * -fz + z * fx) < 1.75) want = Math.min(want, Math.max(0, (f - pad - 3) * 0.9));
      };
      for (const o of this.cars) if (o !== c && Math.abs(o.x - c.x) < 22 && Math.abs(o.z - c.z) < 22) check(o, 2.6);
      for (const p of this.peds) if (Math.abs(p.x - c.x) < 15 && Math.abs(p.z - c.z) < 15) check(p, 0.6);
      if (!this.car) check(this.pl, 1);
      c.skip = 0.18; /* actually throttle the expensive proximity scans (was running every frame) */
    }
    c.wait = want < 0.5 && v < 0.6 ? c.wait + dt : 0;
    if (c.wait > 12) { c.wait = 0; c.skip = 2.5; }
    const err = wrap(Math.atan2(aimX - c.x, aimZ - c.z) - c.yaw);
    this.aiMove(c, err, want, runner ? 15 : 7, dt);
  }
  private aiMove(c: Car, err: number, want: number, power: number, dt: number) {
    const v = c.vx * Math.sin(c.yaw) + c.vz * Math.cos(c.yaw);
    if (c.reverse > 0) {
      c.reverse -= dt;
      const r = this.drive(c, -1, -Math.sign(err), false, power, 60, dt);
      this.hurtCar(c, r.hit);
      return;
    }
    if (want > 3 && Math.abs(v) < 0.9) c.stuck += dt; else c.stuck = 0;
    if (c.stuck > 1.6) { c.stuck = 0; c.reverse = 1.1; }
    const th = v < want ? clamp((want - v) * 0.6, 0.15, 1) : v > want + 0.6 ? -clamp((v - want) * 0.28, 0.1, 1) : 0;
    const r = this.drive(c, want < 0.3 && v < 0.5 ? 0 : th, clamp(err * 2.3, -1, 1), Math.abs(err) > 1.1 && v > 12, power, 70, dt);
    if (c.mode !== 'traffic') this.hurtCar(c, r.hit * 0.6);
  }
  private chase(c: Car, dt: number) {
    const target = this.car ?? this.pl, d = d2(c, this.pl);
    const see = d < 90 && this.sees(c, this.pl);
    let aim: P2, want: number;
    if (see) {
      const lead = clamp(d / 40, 0, 0.8);
      aim = { x: target.x + target.vx * lead, z: target.z + target.vz * lead };
      want = 16.5 + this.level * 1.3 + this.stars * 1.5;
      const pv = Math.hypot(target.vx, target.vz);
      if (d < 9 && pv < 4) want = d < 5.5 ? 0 : 4;
      c.nav.crossing = true;
    } else {
      // follow the street grid: keep heading for the junction closest to the player
      const n = c.nav;
      if (n.crossing) { n.i = clamp(Math.round((c.x + HALF) / PITCH), 0, N); n.j = clamp(Math.round((c.z + HALF) / PITCH), 0, N); n.crossing = false; }
      if (Math.hypot(nodePos(n.i) - c.x, nodePos(n.j) - c.z) < 10) {
        let bi = n.i, bj = n.j, bd = 1e9;
        for (const [x, z] of DIRS) {
          const i = n.i + x, j = n.j + z;
          if (i < 0 || j < 0 || i > N || j > N) continue;
          const q = d2({ x: nodePos(i), z: nodePos(j) }, this.pl);
          if (q < bd) { bd = q; bi = i; bj = j; }
        }
        n.i = bi; n.j = bj;
      }
      aim = { x: nodePos(n.i), z: nodePos(n.j) };
      want = clamp(d2(c, aim) * 0.6, 11, 24 + this.level);
    }
    const err = wrap(Math.atan2(aim.x - c.x, aim.z - c.z) - c.yaw);
    if (Math.abs(err) > 0.7) want = Math.min(want, 9);
    this.aiMove(c, err, want, 9.5 + this.level * 0.6, dt);
    return see && d < 65;
  }

  /* ================= player actions ================= */
  private nearestCar() {
    let best: Car | null = null, bd = 3.6;
    for (const c of this.cars) {
      if (c.mode === 'runner' || c.mode === 'dead' || c.hp <= 0) continue;
      const f = clamp((this.pl.x - c.x) * Math.sin(c.yaw) + (this.pl.z - c.z) * Math.cos(c.yaw), -1.6, 1.6);
      const d = Math.hypot(this.pl.x - c.x - Math.sin(c.yaw) * f, this.pl.z - c.z - Math.cos(c.yaw) * f);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }
  useCar() {
    if (!this.running || this.pl.down > 0) return;
    if (this.car) {
      if (Math.hypot(this.car.vx, this.car.vz) > 9) { this.ev.toast('Slow down to get out'); return; }
      this.leaveCar();
      return;
    }
    const c = this.nearestCar();
    if (!c) return;
    if (c.mode === 'traffic' || c.mode === 'police') {
      // the driver gets out and runs — borrow a pedestrian the player cannot
      // see (far away, out of view) and give it a sidewalk block by THIS car,
      // so it never pops in on screen or walks through a building to get home
      let p = this.peds[0], pd = -1;
      for (const q of this.peds) {
        const dq = d2(q, this.pl);
        if (dq > 55 && !this.inView(q) && dq > pd) { p = q; pd = dq; }
      }
      if (pd < 0) p = this.peds.reduce((a, b) => (d2(a, this.pl) > d2(b, this.pl) ? a : b));
      const bi = clamp(Math.round((c.x + HALF - PITCH / 2) / PITCH), 0, N - 1);
      const bj = clamp(Math.round((c.z + HALF - PITCH / 2) / PITCH), 0, N - 1);
      Object.assign(p, {
        x: c.x + Math.cos(c.yaw) * 1.9, z: c.z - Math.sin(c.yaw) * 1.9, panic: 9, down: 0, crossing: false,
        block: bi * N + bj, sx: c.x >= blockPos(bi) ? 1 : -1, sz: c.z >= blockPos(bj) ? 1 : -1, cw: Math.random() < 0.5 ? 0 : 1, vx: 0, vz: 0,
      });
      this.crime('Stole a car', c.mode === 'police' ? 2 : 1);
    }
    c.mode = 'player';
    c.reverse = 0;
    this.car = c;
    this.enterT = 0.55;
    this.enterFrom.x = this.pl.x;
    this.enterFrom.z = this.pl.z;
    this.hero.setPose?.('enter');
    this.yaw = this.yaw + wrap(c.yaw - this.yaw) * (this.first ? 1 : 0);
    this.lookIdle = 0.8;
    this.sound.door();
  }
  private leaveCar() {
    const c = this.car!;
    this.enterT = 0;
    this.hero.setPose?.('normal');
    c.mode = c.hp <= 0 ? 'dead' : 'parked';
    this.car = null;
    let spot: P2 | null = null;
    for (const s of [1.9, -1.9]) {
      const q = { x: c.x + Math.cos(c.yaw) * s, z: c.z - Math.sin(c.yaw) * s }, p = this.pushOut(q.x, q.z, 0.36);
      if (Math.hypot(p.x, p.z) < 0.05) { spot = q; break; }
      spot ??= { x: q.x + p.x, z: q.z + p.z };
    }
    Object.assign(this.pl, spot, { yaw: c.yaw, vx: 0, vz: 0, vy: 0, y: 0.15 });
    this.sound.door();
  }
  private crime(why: string, n = 1) {
    if (this.crimeCd > 0) return;
    this.crimeCd = 4;
    this.stars = Math.min(5, this.stars + n);
    this.unseen = 0;
    this.ev.toast(why, 'Police are on their way');
  }
  private addScore(n: number) {
    this.score += n;
    if (this.score > this.best) { this.best = this.score; try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* storage may be blocked */ } }
  }
  private die(why: string) {
    this.hero.setPose?.('death');
    this.running = false;
    this.cash = Math.floor(this.cash * 0.85);
    this.pushHud();
    this.sound.quiet();
    this.sound.fail();
    if (document.pointerLockElement) document.exitPointerLock();
    this.ev.dead(why);
  }

  private updateHero(dt: number) {
    const p = this.pl, K = this.keys;
    let ix = (K.has('KeyD') || K.has('ArrowRight') ? 1 : 0) - (K.has('KeyA') || K.has('ArrowLeft') ? 1 : 0) + this.touch.x;
    let iy = (K.has('KeyW') || K.has('ArrowUp') ? 1 : 0) - (K.has('KeyS') || K.has('ArrowDown') ? 1 : 0) - this.touch.y;
    const act = K.has('Space') || this.touch.action, sprint = K.has('ShiftLeft') || K.has('ShiftRight') || this.touch.sprint;
    if (this.car) {
      const c = this.car, dead = c.hp <= 0;
      const r = this.drive(c, dead ? 0 : clamp(iy, -1, 1), -clamp(ix, -1, 1), act, c.kind === 'sport' ? 17 : c.kind === 'police' ? 15 : 12, c.kind === 'sport' ? 56 : 47, dt);
      this.hurtCar(c, r.hit);
      Object.assign(p, { x: c.x, z: c.z, yaw: c.yaw, vx: c.vx, vz: c.vz });
      const slide = Math.abs(r.lat) > 2.5 || (act && Math.abs(r.vf) > 8);
      if (slide) {
        this.skid(c);
        if (Math.random() < dt * 22) this.puff(c.x - Math.sin(c.yaw) * 1.6, 0.25, c.z - Math.cos(c.yaw) * 1.6, '#f0dccb', 1, 1, 0.6, 0.8);
        this.addScore(dt * 15);
      }
      this.sound.engine(Math.abs(r.vf), Math.max(0, iy), slide);
      if (this.enterT > 0) {
        /* brief get-in shuffle: bend into the seat instead of teleporting */
        this.enterT -= dt;
        const k = 1 - Math.max(0, this.enterT) / 0.55, e = k * k;
        this.hero.root.visible = !this.first;
        this.hero.root.position.set(
          this.enterFrom.x + (c.x - this.enterFrom.x) * e,
          this.groundY(c.x, c.z) + 0.05,
          this.enterFrom.z + (c.z - this.enterFrom.z) * e);
        this.hero.root.rotation.y = c.yaw;
        this.hero.animate(dt, 0.6, false);
        if (this.enterT <= 0) this.hero.setPose?.('normal');
      } else this.hero.root.visible = false;
      if (dead) { this.ev.toast('Your car is wrecked', 'Find another one'); this.leaveCar(); }
      return;
    }
    this.sound.engine(-1, 0, false);
    const g = this.groundY(p.x, p.z);
    if (p.down > 0) { p.down -= dt; ix = iy = 0; }
    const l = Math.hypot(ix, iy), a = Math.min(1, l), top = (sprint ? 7.4 : 4.1) * a;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const wx = l > 0.08 ? ((fx * iy - fz * ix) / l) * top : 0, wz = l > 0.08 ? ((fz * iy + fx * ix) / l) * top : 0;
    p.vx = damp(p.vx, wx, p.y > g + 0.05 ? 2 : 11, dt); p.vz = damp(p.vz, wz, p.y > g + 0.05 ? 2 : 11, dt);
    if (act && p.y <= g + 0.02 && p.down <= 0) { p.vy = 5; this.touch.action = false; }
    p.vy -= 14 * dt;
    p.y += p.vy * dt;
    if (p.y < g) { p.y = g; p.vy = 0; }
    p.x += p.vx * dt; p.z += p.vz * dt;
    const o = this.pushOut(p.x, p.z, 0.36);
    p.x += o.x; p.z += o.z;
    if (this.first) p.yaw = this.yaw;
    else if (l > 0.08) p.yaw += wrap(Math.atan2(wx, wz) - p.yaw) * (1 - Math.exp(-12 * dt));
    this.bodyVsCars(p, p.y - g, (c, v) => {
      if (p.down > 0) return;
      p.hp -= v * 2.2; p.down = 1.3; p.vx = c.vx * 0.8; p.vz = c.vz * 0.8; p.vy = 3; p.y = g + 0.1;
      this.shake = 0.5;
      this.sound.crash(0.4);
    });
    this.hero.root.visible = !this.first;
    this.hero.root.position.set(p.x, p.y, p.z);
    this.hero.root.rotation.y = p.yaw;
    this.hero.body.rotation.x = damp(this.hero.body.rotation.x, p.down > 0.35 ? -1.45 : 0, 9, dt);
    this.hero.animate(dt, Math.hypot(p.vx, p.vz), p.y > g + 0.12 && p.down <= 0);
  }
  /** Keep a person out of cars; report fast hits. */
  private bodyVsCars(p: P2, height: number, hit: (c: Car, v: number) => void) {
    if (height > 1.2) return;
    for (const c of this.cars) {
      const x = p.x - c.x, z = p.z - c.z;
      if (Math.abs(x) > 4 || Math.abs(z) > 4) continue;
      const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
      const f = x * fx + z * fz, s = x * -fz + z * fx, of = 2.55 - Math.abs(f), os = 1.25 - Math.abs(s);
      if (of <= 0 || os <= 0) continue;
      const v = Math.hypot(c.vx, c.vz);
      if (v > 5) hit(c, v);
      if (os < of) { const k = Math.sign(s) * os; p.x += -fz * k; p.z += fx * k; } else { const k = Math.sign(f) * of; p.x += fx * k; p.z += fz * k; }
    }
  }
  private skid(c: Car) {
    const v = Math.hypot(c.vx, c.vz);
    for (const s of [0.8, -0.8]) {
      this.dummy.position.set(c.x - Math.sin(c.yaw) * 1.35 + Math.cos(c.yaw) * s, this.groundY(c.x, c.z) + 0.04, c.z - Math.cos(c.yaw) * 1.35 - Math.sin(c.yaw) * s);
      this.dummy.rotation.set(0, Math.atan2(c.vx, c.vz), 0);
      this.dummy.scale.set(1, 1, Math.max(0.3, v * 0.022));
      this.dummy.updateMatrix();
      this.skids.setMatrixAt(this.skidI++ % 500, this.dummy.matrix);
    }
    this.skids.instanceMatrix.needsUpdate = true;
  }

  /* ================= pedestrians ================= */
  private updatePed(p: Ped, dt: number) {
    const d = d2(p, this.pl);
    if (d > 125) { this.placePed(p, 60, 115); return; }
    const g = this.groundY(p.x, p.z);
    p.h.root.visible = d < 110;
    if (p.down > 0) {
      p.down -= dt;
      p.x += p.vx * dt; p.z += p.vz * dt;
      p.vx *= Math.exp(-3 * dt); p.vz *= Math.exp(-3 * dt);
      const o = this.pushOut(p.x, p.z, 0.35);
      p.x += o.x; p.z += o.z;
      p.h.body.rotation.x = damp(p.h.body.rotation.x, p.down > 0.6 ? -1.5 : 0, 8, dt);
      p.h.root.position.set(p.x, g, p.z);
      p.h.animate(dt, 0, false);
      if (p.down <= 0) p.panic = 6;
      return;
    }
    p.h.body.rotation.x = damp(p.h.body.rotation.x, 0, 8, dt);
    p.panic = Math.max(0, p.panic - dt);
    if (p.panic > 0) p.pause = 0;
    if (p.pause > 0) {
      /* standing around watching the street: breathe, look around, don't march */
      p.pause -= dt;
      p.h.root.position.set(p.x, g, p.z);
      p.h.root.rotation.y = p.yaw;
      p.h.animate(dt, 0, false);
      this.bodyVsCars(p, 0, (cc, v) => {
        if (p.down > 0) return;
        p.down = 3.2; p.vx = cc.vx * 0.9; p.vz = cc.vz * 0.9;
        this.puff(p.x, 0.8, p.z, '#ffe7c0', 5, 2, 0.3, 0.4);
        if (cc === this.car) { this.crime('You hit a pedestrian'); this.sound.crash(0.25 + v / 80); }
      });
      return;
    }
    if (this.car && d < 9 && Math.hypot(this.car.vx, this.car.vz) > 9) p.panic = Math.max(p.panic, 2.5);
    const cx = blockPos(Math.floor(p.block / N)), cz = blockPos(p.block % N);
    const tx = cx + p.sx * 33, tz = cz + p.sz * 33;
    let sp = p.speed, ax = tx - p.x, az = tz - p.z;
    if (p.panic > 0) {
      sp = 5.2;
      if (d < 9) { ax = p.x - this.pl.x; az = p.z - this.pl.z; }
    }
    if (Math.hypot(tx - p.x, tz - p.z) < 0.7) {
      p.crossing = false;
      if (Math.random() < 0.32) p.pause = rand(1.5, 4.5); /* sometimes just stops and watches the street */
      const i = Math.floor(p.block / N), j = p.block % N;
      const ni = i + p.sx, nj = j + p.sz;
      if (Math.random() < 0.4 && this.signal.z === 'r' && ni >= 0 && ni < N) { p.block = ni * N + j; p.sx *= -1; p.crossing = true; }
      else if (Math.random() < 0.4 && this.signal.x === 'r' && nj >= 0 && nj < N) { p.block = i * N + nj; p.sz *= -1; p.crossing = true; }
      else if (p.cw) { p.sz *= -1; p.cw = 0; } else { p.sx *= -1; p.cw = 1; }
    }
    if (p.crossing) sp = Math.max(sp, 2.4);
    const l = Math.hypot(ax, az) || 1;
    p.x += (ax / l) * sp * dt; p.z += (az / l) * sp * dt;
    const o = this.pushOut(p.x, p.z, 0.3);
    p.x += o.x; p.z += o.z;
    // step around small obstacles such as lamp posts
    if (Math.hypot(o.x, o.z) > 0.001) { p.x += (-az / l) * dt * 1.6; p.z += (ax / l) * dt * 1.6; }
    p.yaw += wrap(Math.atan2(ax, az) - p.yaw) * (1 - Math.exp(-8 * dt));
    this.bodyVsCars(p, 0, (c, v) => {
      if (p.down > 0) return;
      p.down = 3.2; p.vx = c.vx * 0.9; p.vz = c.vz * 0.9;
      this.puff(p.x, 0.8, p.z, '#ffe7c0', 5, 2, 0.3, 0.4);
      if (c === this.car) { this.crime('You hit a pedestrian'); this.sound.crash(0.25 + v / 80); }
    });
    p.h.root.position.set(p.x, g, p.z);
    p.h.root.rotation.y = p.yaw;
    p.h.animate(dt, sp, false);
  }

  /* ================= missions ================= */
  private streetSpot(from: P2, min: number, max: number): P2 {
    let best: P2 = { x: nodePos(4) + 5.5, z: blockPos(3) }, bs = 1e9;
    for (let k = 0; k < 90; k++) {
      const i = Math.floor(rand(0, N + 1)), b = Math.floor(rand(0, N)), s = pick([-1, 1]) * LANE, o = rand(-24, 24);
      const p = Math.random() < 0.5 ? { x: nodePos(i) + s, z: blockPos(b) + o } : { x: blockPos(b) + o, z: nodePos(i) + s };
      const d = d2(p, from), e = d < min ? min - d : d > max ? d - max : 0;
      if (e < bs) { bs = e; best = p; }
      if (!e) break;
    }
    return best;
  }
  private setMission() {
    const kind = (['run', 'chase', 'heat', 'race'] as const)[this.missionNo++ % 4];
    const s = this.streetSpot(this.pl, 35, 80);
    if (kind === 'chase') {
      const c = this.newCar('sport', 'runner');
      let ok = false;
      for (const max of [75, 110, 200]) if ((ok = this.placeTraffic(c, 35, max))) break;
      if (!ok) { this.scene.remove(c.m.root); this.missionNo--; this.nextMission = 1; return; }
      this.cars.push(c);
      const tm = 110;
      this.mission = { kind, phase: 0, x: c.x, z: c.z, time: tm, timeMax: tm, title: 'Stop the getaway car', text: 'Take a car and ram it until it stops', car: c };
    } else if (kind === 'race') {
      const pts: P2[] = [];
      let from: P2 = { x: this.pl.x, z: this.pl.z };
      for (let k = 0; k < 4; k++) {
        const s = this.streetSpot(from, 85, 165);
        pts.push(s);
        from = s;
      }
      const tm = 42;
      this.mission = { kind, phase: 0, x: pts[0].x, z: pts[0].z, time: tm, timeMax: tm, title: 'Checkpoint rush', text: `Hit checkpoint 1/${pts.length} — each one adds time`, pts };
    } else {
      const tm = Math.max(28, 55 - this.level * 3);
      this.mission = { kind, phase: 0, ...s, time: tm, timeMax: tm, title: kind === 'run' ? 'Cash run' : 'Hot money', text: 'Grab the bag at the marker' };
    }
    this.ev.toast(this.mission.title, this.mission.text);
    this.sound.chime(1);
  }
  private endMission(ok: boolean, why = '') {
    const m = this.mission!;
    if (m.car) m.car.mode = m.car.hp <= 0 ? 'dead' : 'traffic';
    this.mission = null;
    this.nextMission = 3.5;
    if (!ok) { this.ev.toast('Mission failed', why); this.sound.fail(); return; }
    const pay = 400 + this.level * 150 + Math.round(m.time) * 5;
    this.cash += pay;
    this.addScore(500 * this.level);
    this.done++;
    this.sound.chime(3);
    if (this.done >= 3) {
      this.done = 0;
      this.level++;
      this.pl.hp = 100;
      this.ev.toast(`Level ${this.level}`, `+$${pay}. Faster police, less time`);
    } else this.ev.toast('Mission complete', `+$${pay}`);
  }
  private updateMission(dt: number) {
    if (!this.mission) {
      this.nextMission -= dt;
      if (this.nextMission <= 0) this.setMission();
      return;
    }
    const m = this.mission;
    if (!(m.kind === 'heat' && m.phase === 1)) m.time -= dt;
    if (m.time <= 0) { this.endMission(false, 'Out of time'); return; }
    if (m.kind === 'chase' && m.phase === 0) {
      const c = m.car!;
      m.x = c.x; m.z = c.z;
      if (c.hp <= 0) {
        c.mode = 'dead'; m.phase = 1;
        const p = this.pushOut(c.x + Math.cos(c.yaw) * 4, c.z - Math.sin(c.yaw) * 4, 1);
        m.x = c.x + Math.cos(c.yaw) * 4 + p.x; m.z = c.z - Math.sin(c.yaw) * 4 + p.z;
        m.time = Math.max(m.time, 25);
        m.text = 'Pick up the money bag';
        this.cashBurst(c.x, c.z, 10, 50);
        this.ev.toast('Getaway car stopped', 'Pick up the money');
      }
      return;
    }
    if (m.kind === 'heat' && m.phase === 1) {
      if (this.stars === 0) this.endMission(true);
      return;
    }
    if (m.kind === 'race') {
      const pts = m.pts!;
      if (d2(m, this.pl) < (this.car ? 5 : 3.2)) {
        this.addScore(150);
        this.puff(m.x, 1.2, m.z, '#ffe08a', 8, 3, 0.3, 0.6);
        m.phase++;
        this.sound.chime(2);
        if (m.phase >= pts.length) { this.endMission(true); return; }
        const bonus = clamp(d2(m, pts[m.phase]) / 9, 15, 34);
        m.time += bonus;
        m.x = pts[m.phase].x; m.z = pts[m.phase].z;
        m.text = `Checkpoint ${m.phase + 1}/${pts.length} — +${Math.round(bonus)}s`;
        this.ev.toast(`Checkpoint ${m.phase + 1}/${pts.length}`, `+${Math.round(bonus)} seconds`);
      }
      return;
    }
    if (d2(m, this.pl) < (this.car ? 4.6 : 3)) {
      this.sound.chime(2);
      if (m.kind === 'run' && m.phase === 0) {
        const s = this.streetSpot(this.pl, 110 + this.level * 12, 190 + this.level * 25), d = Math.abs(s.x - this.pl.x) + Math.abs(s.z - this.pl.z);
        Object.assign(m, s, { phase: 1, text: 'Deliver the bag to the drop-off' });
        m.time = m.timeMax = d / (7.5 + this.level * 0.8) + Math.max(10, 24 - this.level * 1.5);
        if (!this.car) { m.time *= 1.7; m.timeMax = m.time; } /* on-foot deliveries were near-impossible */
        this.ev.toast('Bag collected', 'Get it to the drop-off');
      } else if (m.kind === 'heat') {
        m.phase = 1; m.text = 'Lose the police: break line of sight';
        this.stars = Math.max(this.stars, Math.min(5, 1 + Math.ceil(this.level / 2)));
        this.unseen = 0;
        this.ev.toast('It was a setup', 'Lose the police');
      } else this.endMission(true);
    }
  }

  /* ================= police ================= */
  private updatePolice(dt: number, seen: boolean) {
    this.crimeCd = Math.max(0, this.crimeCd - dt);
    this.spawnCd -= dt;
    const cops = this.cars.filter((c) => c.mode === 'police');
    if (this.stars > 0) {
      if (cops.length < Math.min(6, this.stars + (this.level > 2 ? 1 : 0)) && this.spawnCd <= 0) {
        this.spawnCd = 1.6;
        const c = this.newCar('police', 'police');
        if (this.placeTraffic(c, 60, 150, true)) { c.nav.crossing = true; this.cars.push(c); } else this.scene.remove(c.m.root);
      }
      this.unseen = seen ? 0 : this.unseen + dt;
      if (this.unseen > 5 + this.stars * 1.5 && cops.length) {
        this.stars = 0; this.unseen = 0; this.addScore(300);
        this.ev.toast('You lost the police');
      }
    }
    for (const c of cops) {
      const d = d2(c, this.pl);
      if (c.hp <= 0) { c.mode = 'dead'; this.addScore(200); }
      else if (d > (this.stars ? 260 : 80) || (!this.stars && !this.inView(c) && d > 30)) this.removeCar(c);
    }
    const slow = Math.hypot(this.pl.vx, this.pl.vz) < (this.car ? 2 : 3);
    const close = this.stars > 0 && cops.some((c) => c.hp > 0 && d2(c, this.pl) < (this.car ? 6.5 : 5.5));
    this.arrest = close && slow ? this.arrest + dt : Math.max(0, this.arrest - dt * 1.5);
    this.sound.siren(this.stars > 0 && cops.length ? clamp(1 - Math.min(...cops.map((c) => d2(c, this.pl))) / 130, 0.05, 1) : 0, this.t);
  }
  private removeCar(c: Car) {
    this.scene.remove(c.m.root);
    this.cars = this.cars.filter((q) => q !== c);
  }

  /* ================= frame ================= */
  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000 || 0.016);
    this.last = now;
    this.t += dt;
    if (this.running) {
      const steps = dt > 0.022 ? 2 : 1;
      for (let k = 0; k < steps && this.running; k++) this.step(dt / steps);
    }
    this.view(dt);
    this.renderer.render(this.scene, this.cam);
    this.hudT += dt;
    if (this.running && !this.photo && this.hudT > 0.09) { this.hudT = 0; this.pushHud(); }
    if (this.running && !this.photo) this.drawRadar();
  };

  private step(dt: number) {
    const s = this.t % 22;
    this.signal = s < 9 ? { x: 'g', z: 'r' } : s < 11 ? { x: 'y', z: 'r' } : s < 20 ? { x: 'r', z: 'g' } : { x: 'r', z: 'y' };
    this.updateHero(dt);
    let seen = false;
    for (const c of [...this.cars]) {
      c.hitCd = Math.max(0, c.hitCd - dt);
      const d = d2(c, this.pl);
      if (c.mode === 'traffic') {
        if (d > 200 || (c.hp <= 0 && !this.inView(c))) this.placeTraffic(c, 90, 185, true);
        else if (c.hp <= 0) this.drive(c, 0, 0, true, 0, 1, dt);
        else {
          if (c.nav.i - c.nav.dx < -1 || Math.abs(c.x) > EDGE + 2) this.navFrom(c);
          this.follow(c, c.kind === 'sport' ? 13 : 11, dt, false);
        }
      } else if (c.mode === 'police') {
        if (c.hp > 0 && this.stars > 0) seen = this.chase(c, dt) || seen;
        else this.drive(c, 0, 0, true, 0, 1, dt);
      } else if (c.mode === 'runner') this.follow(c, Math.min(27, 11.5 + this.level * 1.5), dt, true);
      else if (c.mode === 'parked' || c.mode === 'dead') {
        if (Math.abs(c.vx) + Math.abs(c.vz) + Math.abs(c.spin) > 0.05) this.drive(c, 0, 0, true, 0, 1, dt);
        if (d > 210) {
          if ((c.kind === 'police' || this.cars.length > 52) && c !== this.starter) this.removeCar(c);
          else { c.mode = 'parked'; this.placeParked(c, 60, 190); }
        }
      }
      if (c.hp < 35 && d < 80) {
        c.smoke -= dt;
        if (c.smoke <= 0) { c.smoke = c.hp <= 0 ? 0.12 : 0.25; this.puff(c.x + Math.sin(c.yaw) * 1.6, 1.1, c.z + Math.cos(c.yaw) * 1.6, c.hp <= 0 ? '#51445d' : '#a3909c', 1, 1.1, 0.75, 1.3); }
      }
    }
    this.carPairs();
    if (this.car) { this.pl.x = this.car.x; this.pl.z = this.car.z; }
    this.peds.forEach((p) => this.updatePed(p, dt));
    this.updatePolice(dt, seen);
    this.updateMission(dt);
    /* spray & repair arch: drive through to repaint, repair and ditch heat */
    this.sprayCd -= dt;
    if (this.car && this.sprayCd <= 0 && d2(this.car, SPRAY) < SPRAY.r && (this.stars > 0 || this.car.hp < 100)) {
      if (this.cash >= SPRAY.cost) {
        this.cash -= SPRAY.cost;
        this.stars = 0; this.unseen = 0;
        this.car.hp = 100;
        this.car.m.setPaint(pick(PAINTS));
        this.sprayCd = 3;
        this.puff(this.car.x, 1.4, this.car.z, '#ff8fb3', 10, 3, 0.35, 0.7);
        this.puff(this.car.x, 1.4, this.car.z, '#8fe8ff', 8, 2.4, 0.3, 0.6);
        this.ev.toast('Spray & repair', `-$${SPRAY.cost} · fresh paint, heat gone`);
        this.sound.chime(2);
      } else {
        this.sprayCd = 3;
        this.ev.toast('Spray shop', `Needs $${SPRAY.cost} — grab some cash bills`);
      }
    }
    this.updateBills(dt);
    if (this.stars === 0 && this.pl.hp < 100) this.pl.hp = Math.min(100, this.pl.hp + dt * (this.pl.hp < 60 ? 5 : 2)); /* was capped at 60 forever */
    if (this.pl.hp <= 0) this.die('Knocked out');
    else if (this.arrest > 2.2) this.die('Arrested');
  }
  private updateBills(dt: number) {
    const r = this.car ? 2.6 : 1.4;
    for (const b of [...this.bills]) {
      b.life -= dt;
      b.vy = b.y > 0.9 || b.vy > 0 ? b.vy - 11 * dt : 0;
      b.x += b.vx * dt; b.z += b.vz * dt; b.y = Math.max(0.9, b.y + b.vy * dt);
      if (b.y <= 0.9) { b.vx *= 0.85; b.vz *= 0.85; }
      b.m.position.set(b.x, b.y + Math.sin(this.t * 3 + b.x) * 0.1, b.z);
      b.m.rotation.y = this.t * 2.4 + b.x;
      const got = d2(b, this.pl) < r && b.vy <= 0;
      if (got) {
        this.cash += b.value; this.addScore(b.value);
        this.sound.coin();
        this.puff(b.x, 1, b.z, '#ffe08a', 4, 1.8, 0.16, 0.4);
      }
      if (got || b.life <= 0) {
        this.scene.remove(b.m);
        this.bills.splice(this.bills.indexOf(b), 1);
        if (b.life > 1e6) this.scatterBill();
      }
    }
    if (this.bills.length < 20) this.scatterBill();
  }

  /* smooth day/sunset/night transitions for sky, fog, lights and sun position */
  private tmpC = new THREE.Color();
  private tmpV = new THREE.Vector3();
  private updateTod(dt: number) {
    const m = TODS[this.todIndex];
    const k = 1 - Math.exp(-2.2 * dt);
    this.cTop.lerp(this.tmpC.set(m.top), k);
    this.cMid.lerp(this.tmpC.set(m.mid), k);
    this.cBot.lerp(this.tmpC.set(m.bot), k);
    this.cSunCol.lerp(this.tmpC.set(m.sunCol), k);
    this.cCloud.lerp(this.tmpC.set(m.cloud), k);
    this.cShade.lerp(this.tmpC.set(m.shade), k);
    this.sunDirCur.lerp(this.tmpV.set(...m.sunDir).normalize(), k).normalize();
    this.sunOffset.copy(this.sunDirCur).multiplyScalar(260);
    this.todNight = damp(this.todNight, m.night, 2.2, dt);
    if (this.skyU) this.skyU.starAmt.value = this.todNight;
    const fog = this.scene.fog as THREE.Fog;
    fog.color.lerp(this.tmpC.set(m.fog), k);
    this.fogNearCur = damp(this.fogNearCur, m.fogNear, 2.2, dt);
    this.fogFarCur = damp(this.fogFarCur, m.fogFar, 2.2, dt);
    fog.near = this.fogNearCur; fog.far = this.fogFarCur;
    this.sun.color.lerp(this.tmpC.set(m.sun), k);
    this.sun.intensity = damp(this.sun.intensity, m.sunInt, 2.2, dt);
    this.hemi.color.lerp(this.tmpC.set(m.hemiSky), k);
    this.hemi.groundColor.lerp(this.tmpC.set(m.hemiGround), k);
    this.hemi.intensity = damp(this.hemi.intensity, m.hemiInt, 2.2, dt);
    this.petalMat.opacity = 0.9 * (1 - this.todNight * 0.55);
  }
  private updatePetals() {
    const p = this.pl, t = this.t;
    for (let i = 0; i < this.petalSeed.length; i++) {
      const s = this.petalSeed[i];
      const wx = ((s.x + t * 1.4 + 38) % 76) - 38;
      const wz = ((s.z + Math.sin(t * 0.4 + s.ph) * 2 + 38) % 76) - 38;
      const wy = 0.4 + ((s.y - t * 0.35) % 15 + 15) % 15;
      this.dummy.position.set(p.x + wx, wy + Math.sin(t * 1.7 + s.ph) * 0.4, p.z + wz);
      this.dummy.rotation.set(t * 1.8 + s.ph, s.ph * 2 + t * 1.2, t * 0.9 + s.ph);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.petals.setMatrixAt(i, this.dummy.matrix);
    }
    this.petals.instanceMatrix.needsUpdate = true;
  }

  private view(dt: number) {
    const p = this.pl, c = this.car;
    this.updateTod(dt);
    this.city.update(this.t, this.signal, this.todNight);
    this.updatePetals();
    for (const q of this.cars) {
      const m = q.m, d = d2(q, p);
      m.root.visible = d < 240;
      if (m.ink) m.ink.visible = d < 60;
      q.y = damp(q.y, this.groundY(q.x, q.z), 14, dt);
      m.root.position.set(q.x, q.y, q.z);
      m.root.rotation.y = q.yaw;
      m.chassis.rotation.set(clamp(-q.accel * 0.0028, -0.05, 0.05), 0, q.roll);
      if (m.spinWheels) m.spinWheels(q.wheelRot, q.steer);
      else m.wheels.forEach((w, k) => { w.rotation.set(q.wheelRot, k < 2 ? q.steer * 0.5 : 0, 0, 'YXZ'); });
      const mine = q === c, fp = mine && this.first;
      if (m.driver) m.driver.visible = q.mode !== 'parked' && q.mode !== 'dead';
      if (m.cabin) m.cabin.visible = !fp;
      if (m.interior) m.interior.visible = fp;
      if (fp && m.wheelRim) m.wheelRim.rotation.set(-0.35, 0, -q.steer * 1.9);
      if (m.bar) {
        const on = q.mode === 'police' && Math.floor(this.t * 7) % 2;
        m.bar[0].color.set(on ? '#ff5548' : '#5b2434');
        m.bar[1].color.set(on ? '#263a6b' : '#57b4ff');
      }
    }
    for (const q of this.puffs) {
      if (q.life <= 0) { q.m.visible = false; continue; }
      q.life -= dt;
      q.m.position.x += q.vx * dt; q.m.position.y += q.vy * dt; q.m.position.z += q.vz * dt;
      const k = Math.max(0, q.life / q.max);
      q.m.scale.setScalar(q.m.userData.s * (1.7 - k));
      (q.m.material as THREE.MeshBasicMaterial).opacity = k * 0.8;
    }
    const m = this.mission, show = !!m && !(m.kind === 'heat' && m.phase === 1);
    this.beam.visible = this.ring.visible = show;
    if (m && show) {
      this.beam.position.set(m.x, 0, m.z);
      this.ring.position.set(m.x, 0.35 + Math.sin(this.t * 3) * 0.15, m.z);
      this.ring.scale.setScalar(1 + Math.sin(this.t * 3) * 0.08);
      (this.beam.material as THREE.MeshBasicMaterial).color.set(m.kind === 'chase' && !m.phase ? '#ff6a55' : '#ffc84f');
    }

    /* camera */
    this.lookIdle += this.running ? dt : 0;
    this.shake = Math.max(0, this.shake - dt * 1.7);
    const speed = c ? Math.hypot(c.vx, c.vz) : 0;
    if (!this.running && this.menu) {
      const a = this.t * 0.06;
      this.cam.position.set(Math.sin(a) * 185, 118, Math.cos(a) * 185);
      this.cam.lookAt(0, 82, 0);
    } else {
      if (c && this.running) {
        const vf = c.vx * Math.sin(c.yaw) + c.vz * Math.cos(c.yaw);
        if (this.first ? this.lookIdle > 1.2 : this.lookIdle > 1.3 && speed > 3) {
          const back = !this.first && vf < -3 ? Math.PI : 0;
          this.yaw += wrap(c.yaw + back - this.yaw) * (1 - Math.exp(-(this.first ? 9 : 3.2) * dt));
          this.pitch = damp(this.pitch, this.first ? -0.04 : -0.17, 2, dt);
        }
      }
      const eyeH = c ? (this.first ? c.m.root.userData.eye + c.y : 1.75) : p.y + (this.first ? 1.68 : 1.58) - (p.down > 0 ? 0.9 : 0);
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
      if (this.first) {
        if (c) this.pivot.set(c.x + Math.cos(c.yaw) * 0.4 - Math.sin(c.yaw) * 0.1, eyeH, c.z - Math.sin(c.yaw) * 0.4 - Math.cos(c.yaw) * 0.1);
        else this.pivot.set(p.x + fx * 0.12, eyeH + Math.sin(this.t * 11) * Math.min(1, Math.hypot(p.vx, p.vz) / 7) * 0.03, p.z + fz * 0.12);
        this.cam.position.copy(this.pivot);
      } else {
        const side = c ? 0 : 0.42;
        this.pivot.set(p.x - fz * side, damp(this.pivot.y, eyeH, 14, dt), p.z + fx * side);
        const want = (c ? 6.6 + speed * 0.045 : 3.7) * this.zoom;
        const free = this.ray(this.pivot.x, this.pivot.y, this.pivot.z, -fx * cp, -sp, -fz * cp, want + 0.4) - 0.35;
        const ground = sp > 0.02 ? (this.pivot.y - 0.4) / sp : 99;
        const dist = Math.max(0.5, Math.min(want, free, ground));
        this.camDist = dist < this.camDist ? damp(this.camDist, dist, 30, dt) : damp(this.camDist, dist, 5, dt);
        if (this.camDist > free) this.camDist = Math.max(0.5, free);
        this.cam.position.set(this.pivot.x - fx * cp * this.camDist, this.pivot.y - sp * this.camDist, this.pivot.z - fz * cp * this.camDist);
      }
      const k = this.shake * 0.22;
      this.cam.position.x += rand(-k, k); this.cam.position.y += rand(-k, k);
      this.cam.lookAt(this.cam.position.x + fx * cp, this.cam.position.y + sp, this.cam.position.z + fz * cp);
      const fov = (this.first ? 74 : 62) + clamp(speed - 12, 0, 35) * 0.42;
      if (Math.abs(this.cam.fov - fov) > 0.05) { this.cam.fov = damp(this.cam.fov, fov, 5, dt); this.cam.updateProjectionMatrix(); }
    }
    if (this.skyMesh) this.skyMesh.position.copy(this.cam.position);
    // snap the shadow frustum to whole texels so shadows do not shimmer
    const cx = this.menu ? 0 : p.x + Math.sin(this.yaw) * 38, cz = this.menu ? 0 : p.z + Math.cos(this.yaw) * 38, g = 190 / 2048 * 8;
    this.sun.target.position.set(Math.round(cx / g) * g, 0, Math.round(cz / g) * g);
    this.sun.position.copy(this.sun.target.position).add(this.sunOffset);
  }
  menu = true;

  /* ================= HUD ================= */
  private pushHud() {
    const m = this.mission, c = this.car;
    let arrow = -999;
    if (m && !(m.kind === 'heat' && m.phase === 1)) {
      arrow = -wrap(Math.atan2(m.x - this.pl.x, m.z - this.pl.z) - this.yaw) * 180 / Math.PI;
    }
    this.ev.hud({
      cash: this.cash, score: Math.floor(this.score), best: Math.floor(this.best), level: this.level, done: this.done, need: 3, stars: this.stars,
      searching: this.unseen > 1.5, health: clamp(this.pl.hp, 0, 100), carHealth: c ? clamp(c.hp, 0, 100) : 0, inCar: !!c,
      speed: c ? Math.round(Math.hypot(c.vx, c.vz) * 3.6) : 0, first: this.first, title: m?.title ?? '', text: m?.text ?? '',
      time: m && !(m.kind === 'heat' && m.phase === 1) ? Math.ceil(m.time) : -1, timeMax: m?.timeMax ?? 1,
      distance: m && !(m.kind === 'heat' && m.phase === 1) ? Math.round(d2(m, this.pl)) : -1,
      enemy: m?.kind === 'chase' && !m.phase ? clamp(m.car!.hp, 0, 100) : -1,
      prompt: c ? (d2(c, SPRAY) < 9 ? `Spray & repair $${SPRAY.cost}` : '') : this.nearestCar() ? 'Get in' : '',
      arrest: clamp(this.arrest / 2.2, 0, 1), muted: this.sound.muted, arrow, tod: this.todIndex,
    });
  }
  private route(t: P2): P2[] {
    const p = this.pl;
    const node = (a: P2, b: P2) => {
      let best: P2 = { x: 0, z: 0 }, bs = 1e9;
      for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
        const q = { x: nodePos(i), z: nodePos(j) };
        const s = Math.hypot(q.x - a.x, q.z - a.z) * 1.05 + Math.abs(q.x - b.x) + Math.abs(q.z - b.z) + Math.min(Math.abs(q.x - a.x), Math.abs(q.z - a.z)) * 4;
        if (s < bs) { bs = s; best = q; }
      }
      return best;
    };
    if ((Math.abs(p.x - t.x) < 10 || Math.abs(p.z - t.z) < 10) && this.sees(p, t)) return [p, t];
    const a = node(p, t), b = node(t, p);
    return [p, a, { x: b.x, z: a.z }, b, t];
  }
  private drawRadar() {
    const cv = this.radar;
    if (!cv) return;
    const c = cv.getContext('2d')!, S = cv.width, r = S / 2, p = this.pl;
    const k = (S / 200) * (this.car ? clamp(1.1 - Math.hypot(p.vx, p.vz) / 90, 0.7, 1.1) : 1.35);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, S, S);
    c.save();
    c.beginPath(); c.arc(r, r, r - 4, 0, 7); c.clip();
    c.fillStyle = '#2c6374'; c.fillRect(0, 0, S, S);
    // rotate so the camera direction is always up
    c.translate(r, r * 1.2); c.rotate(this.yaw - Math.PI); c.scale(k, k); c.translate(-p.x, -p.z);
    c.drawImage(this.city.mapCanvas, -700, -700);
    const dot = (q: P2, col: string, size: number) => {
      c.fillStyle = col; c.strokeStyle = '#2a2038'; c.lineWidth = 1.6 / k;
      c.beginPath(); c.arc(q.x, q.z, size / k, 0, 7); c.fill(); c.stroke();
    };
    const m = this.mission, show = m && !(m.kind === 'heat' && m.phase === 1);
    if (m && show) {
      c.strokeStyle = m.kind === 'chase' && !m.phase ? '#ff6a55' : '#ffb52e'; c.lineWidth = 5; c.lineJoin = c.lineCap = 'round';
      c.beginPath(); this.route(m).forEach((q, i) => (i ? c.lineTo(q.x, q.z) : c.moveTo(q.x, q.z))); c.stroke();
    }
    for (const b of this.bills) dot(b, '#7ed08a', 3.5);
    dot(SPRAY, '#ff5f8f', 5); /* spray shop */
    for (const q of this.cars) if (q.mode === 'police') {
      if (this.stars) { c.fillStyle = 'rgba(255,90,72,.2)'; c.beginPath(); c.moveTo(q.x, q.z); c.arc(q.x, q.z, 38, Math.PI / 2 - q.yaw - 0.5, Math.PI / 2 - q.yaw + 0.5); c.fill(); }
      dot(q, Math.floor(this.t * 6) % 2 ? '#ff5548' : '#57b4ff', 6);
    }
    c.restore();
    if (m && show) {
      // pin the target to the rim when it is off the map
      const a = this.yaw - Math.PI, x = (m.x - p.x) * k, z = (m.z - p.z) * k;
      let X = x * Math.cos(a) - z * Math.sin(a) + r, Y = x * Math.sin(a) + z * Math.cos(a) + r * 1.2;
      const l = Math.hypot(X - r, Y - r), lim = r - 15;
      if (l > lim) { X = r + ((X - r) / l) * lim; Y = r + ((Y - r) / l) * lim; }
      c.fillStyle = m.kind === 'chase' && !m.phase ? '#ff6a55' : '#ffc84f'; c.strokeStyle = '#2a2038'; c.lineWidth = 3;
      c.beginPath(); c.arc(X, Y, 9 + Math.sin(this.t * 5) * 1.5, 0, 7); c.fill(); c.stroke();
    }
    // player arrow and north mark
    c.save();
    c.translate(r, r * 1.2); c.rotate(this.yaw - (this.car ? this.car.yaw : p.yaw));
    c.fillStyle = '#fff6e4'; c.strokeStyle = '#2a2038'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(0, -13); c.lineTo(9, 10); c.lineTo(0, 5); c.lineTo(-9, 10); c.closePath(); c.stroke(); c.fill();
    c.restore();
    c.strokeStyle = this.stars && Math.floor(this.t * 5) % 2 ? '#ff5f4e' : '#2a2038'; c.lineWidth = 7;
    c.beginPath(); c.arc(r, r, r - 4, 0, 7); c.stroke();
    const na = this.yaw + Math.PI / 2;
    c.fillStyle = '#fff6e4'; c.font = '800 17px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('N', r + Math.cos(na) * (r - 18), r + Math.sin(na) * (r - 18));
  }
}

const BILL = new THREE.BoxGeometry(0.75, 0.38, 0.16), BAND = new THREE.BoxGeometry(0.18, 0.4, 0.18);
const BILL_MAT = new THREE.MeshBasicMaterial({ color: '#68bd78' }), BAND_MAT = new THREE.MeshBasicMaterial({ color: '#fff0c9' });
