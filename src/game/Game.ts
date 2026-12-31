import * as THREE from 'three';
import { BOMB, CORE, KINDS, PLAYER, PRICES, WAVE, blastDamage, rollDrop, waveConfig } from './config';
import { buildArena, groundHeight, PLAYER_SPAWN, BUY_POINT, type ArenaData } from './map';
import { Player, type InputState } from './player';
import { WeaponSystem, WEAPONS, KATANA_SWINGS, katanaTargets, rayBox, type WeaponId, type ShotTarget, type FireContext, type KatanaSwingKind } from './weapons';
import { BotManager, type PlayerLike } from './enemies';
import { Economy } from './economy';
import { Particles, Tracers, Motes } from './particles';
import { Pickups } from './pickups';
import { ArrowManager } from './arrows';
import { AudioSys } from './audio';
import { Hud } from './hud';

/*
 * Shrinefall game shell (Phase 2): renderer, dusk sky/lighting, input
 * (pointer lock + touch, RMB aim / bow draw), states (menu orbit /
 * playing / game over), wave loop, shrine-bell core objective, shop,
 * bombs/pickups, damage feedback. Per-frame fault isolation throughout.
 */

type GameState = 'menu' | 'playing' | 'gameover';

const SUN_DIR = new THREE.Vector3(-0.55, 0.14, -0.4).normalize();

interface Projectile {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  fuse: number;
}

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();
  private raf = 0;
  private disposed = false;
  private errLogAt = 0;

  private arena: ArenaData;
  private player = new Player(PLAYER_SPAWN);
  private playerLike: PlayerLike;
  private weapons: WeaponSystem;
  private bots: BotManager;
  private economy = new Economy();
  private particles: Particles;
  private tracers: Tracers;
  private motes: Motes;
  private pickups: Pickups;
  private arrows: ArrowManager;
  private creakT = 0; // bow-draw creak timer
  private timeScale = 1; // katana hitstop / kill slow-mo
  private hitstopT = 0;
  private slowmoT = 0;
  private katanaChargeWas = false;
  private audio = new AudioSys();
  private hud = new Hud();

  private state: GameState = 'menu';
  private locked = false;
  private touchMode = false;
  private keys = new Set<string>();
  private triggerHeld = false;
  private adsHeld = false;
  private lookDX = 0;
  private lookDY = 0;

  private wave = 0;
  private intermissionT = 0;
  private lastDamageAt = -99;
  private elapsed = 0;
  private fpsEma = 60;
  private menuAngle = 0.6;
  private lastBobStep = 0;
  private debugOn = false;
  private debugAcc = 0;
  private touchFire = false;
  private touchJump = false;
  private lastAmmoText = '';

  // Phase 2
  private coreHp = CORE.maxHp;
  private lastCoreHitAt = -99;
  private bellShakeT = 0;
  private shakeT = 0;
  private projectiles: Projectile[] = [];
  private bombGeo = new THREE.SphereGeometry(0.11, 10, 8);
  private bombMat = new THREE.MeshStandardMaterial({ color: '#2b2b2e', roughness: 0.6, metalness: 0.4 });

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.08, 400);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    this.scene.fog = new THREE.FogExp2(0x9a6a58, 0.0135);
    this.buildSky();

    // dusk sun + hemisphere fill
    const sun = new THREE.DirectionalLight(0xffb37a, 2.6);
    sun.position.copy(SUN_DIR).multiplyScalar(90);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -36;
    sun.shadow.camera.right = 36;
    sun.shadow.camera.top = 36;
    sun.shadow.camera.bottom = -36;
    sun.shadow.camera.near = 30;
    sun.shadow.camera.far = 180;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun);
    this.scene.add(new THREE.HemisphereLight(0x8a7bb8, 0x5a4230, 0.55));

    this.arena = buildArena(this.scene);
    this.weapons = new WeaponSystem(this.camera);
    this.weapons.getReserve = () => this.economy.rifleReserve;
    this.weapons.setReserve = (n) => { this.economy.rifleReserve = n; };
    this.weapons.setRigVisible(false);
    this.bots = new BotManager(this.scene, this.arena.gates);
    this.bots.onWaveCleared = (w) => this.onWaveCleared(w);
    this.particles = new Particles(this.scene);
    this.tracers = new Tracers(this.scene);
    this.motes = new Motes(this.scene);
    this.pickups = new Pickups(this.scene);
    this.arrows = new ArrowManager(this.scene);
    const pl = this.player;
    this.playerLike = {
      pos: pl.pos,
      get alive() { return !pl.dead; },
    };

    this.touchMode = 'ontouchstart' in window && !window.matchMedia('(pointer: fine)').matches;
    if (this.touchMode) document.getElementById('touchui')?.classList.remove('hidden');

    this.bindInput(canvas);
    this.hud.bind('btn-play', () => this.startGame());
    this.hud.bind('btn-restart', () => this.startGame());

    window.addEventListener('resize', this.onResize);
    this.raf = requestAnimationFrame(this.loop);
  }

  private buildSky() {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { sunDir: { value: SUN_DIR } },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec3 vDir;
        uniform vec3 sunDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 top = vec3(0.13, 0.17, 0.34);
          vec3 mid = vec3(0.48, 0.32, 0.42);
          vec3 hor = vec3(0.95, 0.52, 0.30);
          vec3 col = h > 0.12 ? mix(mid, top, smoothstep(0.12, 0.65, h))
                              : mix(hor, mid, smoothstep(-0.04, 0.12, h));
          float s = max(dot(d, sunDir), 0.0);
          col += vec3(1.0, 0.55, 0.25) * pow(s, 18.0) * 0.55;   // glow
          col += vec3(1.0, 0.75, 0.45) * pow(s, 220.0) * 1.6;   // disc
          col = mix(vec3(0.24, 0.16, 0.12), col, smoothstep(-0.25, 0.02, h));
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(320, 24, 16), mat);
    sky.frustumCulled = false;
    this.scene.add(sky);
  }

  /* ---------------- input ---------------- */

  private sensMulNow(): number {
    if (this.weapons.isDrawing) return 0.75;
    if (this.adsHeld && this.weapons.current === 'rifle') return 0.55;
    return 1;
  }

  private bindInput(canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) { this.keys.add(e.code); return; }
      this.keys.add(e.code);
      if (e.code === 'Backquote') this.debugOn = !this.debugOn;
      if (this.state !== 'playing') return;
      if (e.code === 'Digit1') this.trySwitch('bow');
      if (e.code === 'Digit2') this.trySwitch('rifle');
      if (e.code === 'Digit3') this.trySwitch('katana');
      if (e.code === 'KeyR') this.weapons.startReload();
      if (e.code === 'KeyF') {
        if (this.nearBuyPad() && this.buyBomb()) return;
        this.throwBomb();
      }
      if (this.nearBuyPad()) {
        if (e.code === 'KeyE') this.buyRifleOrAmmo();
        if (e.code === 'KeyQ') this.buyKatana();
        if (e.code === 'KeyC') this.buyHeal();
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    document.addEventListener('contextmenu', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) {
        this.hud.showOverlay(null);
      } else if (this.state === 'playing' && !this.touchMode) {
        this.hud.showOverlay('pauseov');
        this.triggerHeld = false;
        this.adsHeld = false;
      }
    });

    document.getElementById('pauseov')?.addEventListener('click', () => {
      if (this.state === 'playing' && !this.touchMode) canvas.requestPointerLock();
    });
    canvas.addEventListener('click', () => {
      if (this.state === 'playing' && !this.locked && !this.touchMode) {
        canvas.requestPointerLock();
      }
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked || this.state !== 'playing') return;
      this.player.applyLook(e.movementX, e.movementY, this.sensMulNow());
      this.lookDX += e.movementX;
      this.lookDY += e.movementY;
    });
    document.addEventListener('mousedown', (e) => {
      if (!this.locked || this.state !== 'playing') return;
      if (e.button === 0) {
        // left-click while drawing releases the arrow instead of quick-shot
        if (this.weapons.isDrawing) this.weapons.releaseDraw(this.buildFireCtx());
        else if (this.weapons.current === 'katana') this.weapons.katanaPress();
        else this.triggerHeld = true;
      }
      if (e.button === 2) {
        this.adsHeld = true;
        if (this.weapons.current === 'bow') {
          this.weapons.beginDraw();
          this.audio.drawStart();
        }
      }
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) {
        this.triggerHeld = false;
        if (this.weapons.current === 'katana') this.weapons.katanaRelease(this.buildFireCtx());
      }
      if (e.button === 2) {
        this.adsHeld = false;
        if (this.weapons.isDrawing) this.weapons.releaseDraw(this.buildFireCtx());
      }
    });

    if (this.touchMode) this.bindTouch(canvas);
  }

  private bindTouch(canvas: HTMLCanvasElement) {
    const base = document.getElementById('stickbase')!;
    const knob = document.getElementById('stickknob')!;
    let stickId = -1, lookId = -1;
    let ox = 0, oy = 0, lx = 0, ly = 0;
    canvas.addEventListener('touchstart', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.clientX < window.innerWidth / 2 && stickId === -1) {
          stickId = t.identifier; ox = t.clientX; oy = t.clientY;
          base.style.display = 'block'; knob.style.display = 'block';
          base.style.left = `${ox - 55}px`; base.style.top = `${oy - 55}px`;
          knob.style.left = `${ox - 24}px`; knob.style.top = `${oy - 24}px`;
        } else if (lookId === -1) {
          lookId = t.identifier; lx = t.clientX; ly = t.clientY;
        }
      }
      e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('touchmove', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === stickId) {
          let dx = (t.clientX - ox) / 45, dy = (t.clientY - oy) / 45;
          const m = Math.hypot(dx, dy);
          if (m > 1) { dx /= m; dy /= m; }
          this.player.touchMove.x = dx;
          this.player.touchMove.y = -dy;
          knob.style.left = `${ox + dx * 40 - 24}px`;
          knob.style.top = `${oy + dy * 40 - 24}px`;
        } else if (t.identifier === lookId && this.state === 'playing') {
          this.player.applyLook((t.clientX - lx) * 2.4, (t.clientY - ly) * 2.4, this.sensMulNow());
          lx = t.clientX; ly = t.clientY;
        }
      }
      e.preventDefault();
    }, { passive: false });
    const end = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === stickId) {
          stickId = -1;
          this.player.touchMove.x = 0; this.player.touchMove.y = 0;
          base.style.display = 'none'; knob.style.display = 'none';
        }
        if (t.identifier === lookId) lookId = -1;
      }
    };
    canvas.addEventListener('touchend', end);
    canvas.addEventListener('touchcancel', end);

    const hold = (id: string, set: (v: boolean) => void) => {
      const b = document.getElementById(id)!;
      b.addEventListener('touchstart', (e) => { e.preventDefault(); set(true); }, { passive: false });
      b.addEventListener('touchend', (e) => { e.preventDefault(); set(false); }, { passive: false });
    };
    hold('btn-fire', (v) => {
      this.touchFire = v;
      if (this.weapons.current === 'katana') {
        if (v) this.weapons.katanaPress();
        else this.weapons.katanaRelease(this.buildFireCtx());
      }
    });
    hold('btn-jump', (v) => { this.touchJump = v; });
    document.getElementById('btn-buy')?.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (this.nearBuyPad()) this.buyRifleOrAmmo();
    }, { passive: false });
  }

  private onResize = () => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  /* ---------------- game flow ---------------- */

  private startGame() {
    this.audio.unlock();
    this.audio.startAmbient();
    this.audio.startMusic();
    this.audio.setIntensity(0);
    this.player.reset(PLAYER_SPAWN);
    this.economy.reset();
    this.weapons.reset();
    this.bots.reset(this.scene);
    this.pickups.clear();
    this.arrows.clear();
    for (const p of this.projectiles) this.scene.remove(p.mesh);
    this.projectiles = [];
    this.coreHp = CORE.maxHp;
    this.lastCoreHitAt = -99;
    this.wave = 0;
    this.intermissionT = 0;
    this.lastDamageAt = -99;
    this.state = 'playing';
    this.weapons.setRigVisible(true);
    this.hud.showOverlay(null);
    this.hud.showGameHud(true);
    this.hud.setHealth(this.player.hp, PLAYER.maxHp);
    this.hud.setPoints(0);
    this.hud.setCore(1, false);
    this.hud.setBombs(0);
    this.hud.setAmmo('∞', WEAPONS.bow.name);
    if (!this.touchMode) {
      const canvas = this.renderer.domElement;
      canvas.requestPointerLock();
    }
    this.nextWave();
  }

  private nextWave() {
    this.wave++;
    this.bots.startWave(this.wave);
    this.audio.waveHorn();
    this.audio.setIntensity(this.wave >= 2 ? 1 : 0);
    const sub = this.wave >= 3
      ? 'Some ashigaru strike the shrine BELL — defend it!'
      : 'The ashigaru come through the east and west gates';
    this.hud.banner(`WAVE ${this.wave}`, sub, 3);
    this.hud.setWave(this.wave, this.bots.remaining, 'fight');
  }

  private onWaveCleared(wave: number) {
    const bonus = this.economy.awardWaveBonus(wave);
    this.hud.setPoints(this.economy.points);
    this.audio.waveClear();
    this.hud.banner('WAVE CLEARED', `+${bonus} points — the next wave gathers…`, 3.2);
    this.hud.setWave(wave, 0, 'breather');
    this.intermissionT = WAVE.intermission;
  }

  private gameOver(reason: 'player' | 'core') {
    this.state = 'gameover';
    this.triggerHeld = false;
    this.audio.setIntensity(0);
    if (document.pointerLockElement) document.exitPointerLock();
    const h1 = document.querySelector('#gameoverov h1');
    if (h1) h1.textContent = reason === 'core' ? 'THE BELL IS SHATTERED' : 'YOU FALL';
    const e = this.economy;
    this.hud.showOverlay(
      'gameoverov',
      `${reason === 'core' ? 'The shrine bell was struck apart.<br/>' : ''}` +
      `Waves survived <b style="color:#ffd75e">${this.wave}</b><br/>` +
      `Kills <b style="color:#ffd75e">${e.totalKills}</b> · Headshots <b style="color:#ffd75e">${e.headshotKills}</b><br/>` +
      `Points <b style="color:#ffd75e">${e.points}</b>`,
    );
    this.hud.showGameHud(false);
    this.weapons.setRigVisible(false);
  }

  private damagePlayer(dmg: number, fromPos?: THREE.Vector3) {
    if (this.state !== 'playing' || this.player.dead) return;
    this.player.hp -= dmg;
    this.lastDamageAt = this.elapsed;
    this.audio.hurt();
    this.hud.damageFlash(Math.min(1, dmg / 26));
    if (fromPos) {
      // direction indicator: angle relative to camera forward (0=ahead, +=right)
      const f = this.player.forwardXZ();
      const r = this.player.rightXZ();
      const dx = fromPos.x - this.player.pos.x;
      const dz = fromPos.z - this.player.pos.z;
      const rel = Math.atan2(dx * r.x + dz * r.z, dx * f.x + dz * f.z);
      this.hud.showDamageDir(rel);
    }
    this.hud.setHealth(this.player.hp, PLAYER.maxHp);
    if (this.player.hp <= 0) {
      this.player.hp = 0;
      this.player.dead = true;
      this.gameOver('player');
    }
  }

  private onCoreHit(dmg: number) {
    if (this.state !== 'playing') return;
    this.coreHp -= dmg;
    this.lastCoreHitAt = this.elapsed;
    this.bellShakeT = 0.35;
    this.audio.bellHit();
    this.hud.setCore(this.coreHp / CORE.maxHp, true);
    if (this.coreHp <= 0) {
      this.coreHp = 0;
      this.gameOver('core');
    }
  }

  /* ---------------- shop ---------------- */

  private nearBuyPad(): boolean {
    const dx = this.player.pos.x - BUY_POINT.x;
    const dz = this.player.pos.z - BUY_POINT.z;
    return dx * dx + dz * dz < 2.8 * 2.8;
  }

  private trySwitch(id: WeaponId) {
    if (id === 'rifle' && !this.economy.ownsRifle) { this.audio.denied(); return; }
    if (id === 'katana' && !this.economy.ownsKatana) { this.audio.denied(); return; }
    this.weapons.switchTo(id);
  }

  private buyRifleOrAmmo() {
    const r = this.economy.buyRifleOrAmmo();
    if (r === 'denied') { this.audio.denied(); return; }
    this.audio.buy();
    if (r === 'rifle') {
      this.weapons.magAmmo.rifle = WEAPONS.rifle.mag;
      this.weapons.switchTo('rifle');
    }
    this.hud.setPoints(this.economy.points);
  }

  private buyKatana() {
    const r = this.economy.buyKatana();
    if (r === 'denied') { this.audio.denied(); return; }
    this.audio.buy();
    this.weapons.switchTo('katana');
    this.hud.setPoints(this.economy.points);
  }

  private buyHeal() {
    const r = this.economy.buyHeal(this.player.hp, PLAYER.maxHp);
    if (r === 'denied') { this.audio.denied(); return; }
    this.audio.buy();
    this.player.hp = Math.min(PLAYER.maxHp, this.player.hp + PRICES.healAmount);
    this.hud.setHealth(this.player.hp, PLAYER.maxHp);
    this.hud.setPoints(this.economy.points);
  }

  private buyBomb(): boolean {
    if (!this.economy.buyBomb()) {
      if (this.economy.bombs < BOMB.maxCarry) this.audio.denied();
      return false;
    }
    this.audio.buy();
    this.hud.setPoints(this.economy.points);
    this.hud.setBombs(this.economy.bombs);
    return true;
  }

  /* ---------------- bombs ---------------- */

  private throwBomb() {
    if (this.state !== 'playing' || this.player.dead) return;
    if (!this.economy.useBomb()) { this.audio.denied(); return; }
    this.hud.setBombs(this.economy.bombs);
    const mesh = new THREE.Mesh(this.bombGeo, this.bombMat);
    const eye = this.player.eyePos();
    mesh.position.copy(eye).addScaledVector(this.player.camDir(), 0.6);
    mesh.castShadow = true;
    this.scene.add(mesh);
    const vel = this.player.camDir().multiplyScalar(16);
    vel.y += 3.2;
    this.projectiles.push({ mesh, vel, fuse: BOMB.fuse });
    this.audio.swing();
  }

  private explodeBomb(at: THREE.Vector3) {
    this.audio.explosion();
    this.particles.burst(at, '#ff9a3c', 26, 4.5, 0.7, 5);
    this.particles.burst(at, '#8a8078', 18, 3, 0.9, 2);
    this.particles.burst(at, '#ffd75e', 12, 6, 0.4, 6);
    const dp = Math.hypot(this.player.pos.x - at.x, this.player.pos.z - at.z);
    if (dp < 9) this.shakeT = Math.max(this.shakeT, 0.4 * (1 - dp / 9) + 0.1);
    for (const bot of [...this.bots.bots]) {
      if (!bot.alive) continue;
      const d = Math.hypot(bot.pos.x - at.x, bot.pos.z - at.z);
      const dmg = blastDamage(d);
      if (dmg <= 0) continue;
      const knock = new THREE.Vector3(bot.pos.x - at.x, 0, bot.pos.z - at.z);
      const kl = knock.length() || 1;
      knock.multiplyScalar(((BOMB.radius - Math.min(BOMB.radius, d)) / BOMB.radius) * 9 / kl);
      if (bot.damage(dmg, knock)) this.onBotKilled(bot, false);
    }
  }

  private updateProjectiles(dt: number) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.fuse -= dt;
      p.vel.y -= 13 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += dt * 9;
      p.mesh.rotation.z += dt * 5;
      this.particles.burst(p.mesh.position, '#ffb85e', 1, 0.25, 0.28, -0.5);
      const ground = groundHeight(p.mesh.position.x, p.mesh.position.z);
      if (p.mesh.position.y <= ground + 0.12 || p.fuse <= 0) {
        p.mesh.position.y = Math.max(p.mesh.position.y, ground + 0.12);
        this.explodeBomb(p.mesh.position.clone());
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  /* ---------------- combat callbacks ---------------- */

  private buildTargets(): ShotTarget[] {
    return this.bots.bots.filter((b) => b.alive).map((b) => b.shotTarget());
  }

  private buildFireCtx(): FireContext {
    this.camera.updateMatrixWorld();
    const muzzle = new THREE.Vector3();
    this.weapons.muzzleWorld(muzzle);
    return {
      eye: this.player.eyePos(),
      dir: this.player.camDir(),
      targets: this.buildTargets(),
      walls: this.arena.testWalls,
      muzzleWorld: muzzle,
      adsMul: this.weapons.current === 'rifle' ? 1 - 0.65 * this.weapons.adsBlend : 1,
      onBotHit: (id, hs, pt, knock, mul) => this.onBotHit(id, hs, pt, knock, mul),
      onWallHit: (pt) => this.particles.burst(pt, '#b8a888', 6, 1.3, 0.32, 3.5),
      onShootSound: (id) => {
        if (id === 'rifle') this.audio.shootRifle();
        else if (id === 'bow') this.audio.shootBow();
        else this.audio.swing();
      },
      onArrowFire: (from, dir, speed, mul) => {
        this.arrows.firePlayer(from, dir, speed, mul);
        this.audio.arrowLoose(0.8);
      },
      onKatanaSwing: (kind) => {
        if (kind === 'spin') this.audio.swingSpin();
        else if (kind === 'heavy' || kind === 'finisher') this.audio.swingHeavy();
        else this.audio.swingLight();
      },
      onDryFire: () => this.audio.dryClick(),
      tracer: (from, to, color) => this.tracers.fire(from, to, color),
    };
  }

  /** Katana blade-pass moment: apply the swing's arc/wall-blocked hits. */
  private applyKatanaHit(kind: KatanaSwingKind) {
    const def = KATANA_SWINGS[kind];
    const eye = this.player.eyePos();
    const dir = this.player.camDir();
    const hits = katanaTargets(eye, dir, this.buildTargets(), def.range, def.minDot);
    for (const h of hits) {
      // the blade cannot cut through walls: eye->body segment must be clear
      const toT = h.body.clone().sub(eye);
      const dist = toT.length() || 0.001;
      const d = toT.multiplyScalar(1 / dist);
      let blocked = false;
      for (const w of this.arena.testWalls) {
        const t = rayBox(eye, d, w);
        if (t >= 0 && t < dist - 0.35) { blocked = true; break; }
      }
      if (blocked) continue;
      const knock = new THREE.Vector3(d.x, 0, d.z).normalize().multiplyScalar(def.knock);
      this.onBotHit(h.id, false, h.body.clone(), knock, def.damage / WEAPONS.katana.damage, 'katana');
    }
  }

  private onBotHit(id: number, headshot: boolean, point: THREE.Vector3, knock: THREE.Vector3, damageMul = 1, weaponId: WeaponId = this.weapons.current) {
    const bot = this.bots.findBot(id);
    if (!bot || !bot.alive) return;
    const def = WEAPONS[weaponId];
    const dmg = def.damage * (headshot ? def.headshotMul : 1) * damageMul;
    const died = bot.damage(dmg, knock);
    this.particles.burst(point, '#7d1a12', headshot ? 16 : 10, 2.2, 0.4, 7);
    this.hud.hitmarkerShow(headshot);
    if (headshot) this.audio.headshot();
    else this.audio.hitFlesh();
    if (weaponId === 'katana') {
      // connect: freeze-frame; kill: brief slow-mo (mix per owner request)
      if (died) {
        this.slowmoT = Math.max(this.slowmoT, 0.35);
        this.hitstopT = Math.max(this.hitstopT, 0.05);
      } else {
        this.hitstopT = Math.max(this.hitstopT, 0.045);
      }
    }
    if (died) this.onBotKilled(bot, headshot);
  }

  private onBotKilled(bot: { id: number; kind: string; pos: THREE.Vector3 }, headshot: boolean) {
    this.audio.botDie();
    this.economy.awardKill(headshot);
    this.hud.setPoints(this.economy.points);
    this.particles.burst(bot.pos.clone().setY(bot.pos.y + 1), '#ffd75e', 8, 1.6, 0.5, 4);
    const drop = rollDrop(() => Math.random(), bot.kind === 'brute');
    if (drop) this.pickups.spawn(drop, bot.pos.clone());
  }

  private onPickup(kind: 'health' | 'ammo', at: THREE.Vector3) {
    this.audio.pickup();
    this.particles.burst(at.clone().setY(at.y + 0.4), kind === 'health' ? '#7dff8a' : '#ffd75e', 10, 1.6, 0.45, 3);
    if (kind === 'health') {
      if (this.player.hp < PLAYER.maxHp) {
        this.player.hp = Math.min(PLAYER.maxHp, this.player.hp + 30);
        this.hud.setHealth(this.player.hp, PLAYER.maxHp);
      } else {
        this.economy.points += 40;
        this.hud.setPoints(this.economy.points);
      }
    } else {
      if (this.economy.ownsRifle) {
        this.economy.rifleReserve = Math.min(128, this.economy.rifleReserve + 24);
      } else {
        this.economy.points += 75;
        this.hud.setPoints(this.economy.points);
      }
    }
  }

  /* ---------------- loop ---------------- */

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    try {
      this.tick();
    } catch (err) {
      this.logLoopError(err);
    }
    try {
      this.renderer.render(this.scene, this.camera);
    } catch (err) {
      this.logLoopError(err);
    }
  };

  private logLoopError(err: unknown) {
    const now = performance.now();
    if (now - this.errLogAt > 2000) {
      this.errLogAt = now;
      console.error('[game] frame error (continuing):', err);
    }
  }

  private tick() {
    const rawDt = Math.min(this.clock.getDelta(), 0.05);
    // katana juice: hitstop freeze + kill slow-mo (timers on real time)
    this.hitstopT = Math.max(0, this.hitstopT - rawDt);
    this.slowmoT = Math.max(0, this.slowmoT - rawDt);
    const targetTs = this.slowmoT > 0 ? 0.35 : this.hitstopT > 0 ? 0.06 : 1;
    this.timeScale += (targetTs - this.timeScale) * Math.min(1, rawDt * 28);
    const dt = rawDt * this.timeScale;
    if (rawDt > 0) this.fpsEma += (1 / rawDt - this.fpsEma) * 0.06;
    this.elapsed += rawDt;
    this.hud.update(dt);
    this.particles.update(dt);
    this.tracers.update(dt);
    this.motes.update(dt, this.elapsed);

    // lantern flicker + bell shake (all states)
    this.arena.lanternLights.forEach((l, i) => {
      l.intensity = 14 * (0.82 + 0.18 * Math.sin(this.elapsed * 11 + i * 2.7) * Math.sin(this.elapsed * 5.3 + i));
    });
    if (this.bellShakeT > 0) {
      this.bellShakeT -= dt;
      const s = Math.max(0, this.bellShakeT / 0.35);
      this.arena.bell.rotation.z = Math.sin(this.elapsed * 45) * 0.16 * s;
      if (this.bellShakeT <= 0) this.arena.bell.rotation.z = 0;
    }

    if (this.state === 'menu') {
      this.menuAngle += dt * 0.07;
      const r = 21;
      this.camera.position.set(
        Math.sin(this.menuAngle) * r,
        6.5 + Math.sin(this.elapsed * 0.11) * 1.2,
        -4 + Math.cos(this.menuAngle) * r,
      );
      this.camera.lookAt(0, 1.4, -12);
      return;
    }
    if (this.state === 'gameover') {
      this.camera.position.set(this.player.pos.x, this.player.pos.y + 0.45, this.player.pos.z);
      this.camera.rotation.set(this.player.pitch * 0.4, this.player.yaw, 0.5);
      return;
    }

    // ---- playing ----
    const input: InputState = {
      forward: this.keys.has('KeyW') || this.keys.has('ArrowUp'),
      back: this.keys.has('KeyS') || this.keys.has('ArrowDown'),
      left: this.keys.has('KeyA') || this.keys.has('ArrowLeft'),
      right: this.keys.has('KeyD') || this.keys.has('ArrowRight'),
      sprint: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      jump: this.keys.has('Space') || this.touchJump,
    };
    this.player.update(dt, input, this.arena.boxes, this.arena.circles);

    // footsteps on bob cycle
    const bobStep = Math.floor(this.player.bobPhase / Math.PI);
    if (bobStep !== this.lastBobStep) {
      this.lastBobStep = bobStep;
      if (this.player.bobAmount > 0.4 && this.player.grounded) this.audio.step();
    }
    if (input.jump && this.player.grounded) this.audio.jump();

    // hp regen
    if (!this.player.dead && this.elapsed - this.lastDamageAt > PLAYER.regenDelay && this.player.hp < PLAYER.maxHp) {
      this.player.hp = Math.min(PLAYER.maxHp, this.player.hp + PLAYER.regenRate * dt);
      this.hud.setHealth(this.player.hp, PLAYER.maxHp);
    }

    // camera from player (+ explosion shake)
    this.shakeT = Math.max(0, this.shakeT - dt * 1.6);
    const shX = this.shakeT > 0.01 ? (Math.random() - 0.5) * this.shakeT * 0.14 : 0;
    const shY = this.shakeT > 0.01 ? (Math.random() - 0.5) * this.shakeT * 0.14 : 0;
    this.camera.position.copy(this.player.camera().pos);
    const strafeTilt = (this.keys.has('KeyA') ? 1 : 0) - (this.keys.has('KeyD') ? 1 : 0);
    this.camera.rotation.set(
      this.player.pitch + shX,
      this.player.yaw + shY,
      strafeTilt * 0.012 + Math.cos(this.player.bobPhase) * 0.004 * this.player.bobAmount,
    );

    // FOV: rifle ADS tightens, bow draw mild zoom
    let targetFov = 74;
    if (this.weapons.isDrawing) targetFov = 63;
    else if (this.adsHeld && this.weapons.current === 'rifle') targetFov = 52;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 12);
      this.camera.updateProjectionMatrix();
    }

    // weapons
    const hSpeed = Math.hypot(this.player.vel.x, this.player.vel.z);
    this.weapons.update(dt, {
      moving: hSpeed > 0.5 && this.player.grounded,
      speedNorm: Math.min(1, hSpeed / PLAYER.walkSpeed),
      lookDX: this.lookDX,
      lookDY: this.lookDY,
      ads: this.adsHeld && this.weapons.current === 'rifle',
    });
    this.lookDX = 0;
    this.lookDY = 0;

    // katana: blade-pass hit lands now (GoT timing) + full-charge ping
    const swingHit = this.weapons.consumeSwingHit();
    if (swingHit && !this.player.dead) this.applyKatanaHit(swingHit);
    const chargedNow = this.weapons.katanaCharged;
    if (chargedNow && !this.katanaChargeWas) this.audio.chargeFull();
    this.katanaChargeWas = chargedNow;

    const firing = (this.triggerHeld && this.locked) || this.touchFire;
    if (firing && !this.player.dead && !this.weapons.isDrawing && this.weapons.current !== 'katana') {
      this.weapons.tryFire(this.buildFireCtx());
    }
    const ammoKey = `${this.weapons.current}|${this.weapons.ammoText}`;
    if (ammoKey !== this.lastAmmoText) {
      this.lastAmmoText = ammoKey;
      this.hud.setAmmo(this.weapons.ammoText, WEAPONS[this.weapons.current].name);
    }
    this.hud.setReloading(this.weapons.reloadingNow);
    // bow draw creaks while held
    if (this.weapons.isDrawing) {
      this.creakT -= dt;
      if (this.creakT <= 0) {
        this.audio.drawCreak();
        this.creakT = 0.32;
      }
    } else {
      this.creakT = 0;
    }
    if (this.weapons.needsReload && !this.weapons.reloadingNow && this.weapons.current === 'rifle') {
      this.weapons.startReload();
    }

    // bombs + pickups
    this.updateProjectiles(dt);
    this.pickups.update(dt, this.player.pos, (kind, at) => this.onPickup(kind, at));

    // bots (Phase 2: two hit callbacks — player / shrine bell)
    this.bots.update(
      dt, this.playerLike, this.arena.boxes, this.arena.circles,
      (dmg, fromPos) => this.damagePlayer(dmg, fromPos),
      (dmg) => this.onCoreHit(dmg),
      (from, dir) => {
        // enemy archer loose: physical arrow at the player
        const cfg = waveConfig(this.wave);
        const dmg = Math.round(cfg.damage * KINDS.archer.dmgMul);
        this.arrows.fireEnemy(from, dir, 27, dmg);
        const dist = from.distanceTo(this.player.pos);
        this.audio.arrowLoose(Math.max(0.1, 1 - dist / 42));
      },
    );

    // physical arrows (player bow + enemy archers): gravity, walls, hits
    this.arrows.update(
      dt,
      this.buildTargets(),
      this.arena.testWalls,
      this.player.dead
        ? null
        : {
            x: this.player.pos.x,
            z: this.player.pos.z,
            y0: this.player.pos.y + 0.25,
            y1: this.player.pos.y + 1.65,
            r: 0.42,
          },
      {
        onBotHit: (arrow, targetId, hs, point) => {
          const knock = arrow.vel.clone().normalize().multiplyScalar(2.6);
          this.onBotHit(targetId, hs, point, knock, arrow.dmgMul, 'bow');
        },
        onWallHit: (_arrow, point) => {
          this.audio.hitWall();
          this.particles.burst(point, '#b8a888', 4, 0.9, 0.25, 2.5);
        },
        onPlayerHit: (arrow) => {
          this.damagePlayer(arrow.damageAmt, arrow.fromPos);
        },
      },
    );
    this.hud.setWave(this.wave, this.bots.remaining, this.bots.remaining === 0 && this.intermissionT > 0 ? 'breather' : 'fight');
    // core "under attack" warning while a strike landed recently
    if (this.elapsed - this.lastCoreHitAt < 2.5) {
      this.hud.setCore(this.coreHp / CORE.maxHp, true);
    }

    // intermission -> next wave
    if (this.intermissionT > 0) {
      this.intermissionT -= dt;
      if (this.intermissionT <= 0 && this.state === 'playing') this.nextWave();
    }

    // buy pad prompt + touch buy button
    const near = this.nearBuyPad();
    if (near) {
      this.hud.setPrompt(this.economy.shopPrompt(this.player.hp, PLAYER.maxHp));
    } else {
      this.hud.setPrompt(null);
    }
    const buyBtn = document.getElementById('btn-buy');
    if (buyBtn) buyBtn.style.display = near && this.touchMode ? 'block' : 'none';

    // debug overlay ~5 Hz
    this.debugAcc += dt;
    if (this.debugOn && this.debugAcc > 0.2) {
      this.debugAcc = 0;
      this.hud.setDebug(
        `FPS ${this.fpsEma.toFixed(0)} · calls ${this.renderer.info.render.calls}\n` +
        `pos ${this.player.pos.x.toFixed(1)}, ${this.player.pos.y.toFixed(1)}, ${this.player.pos.z.toFixed(1)}\n` +
        `bots ${this.bots.aliveCount} (+${this.bots.remaining}) · wave ${this.wave} · bell ${Math.ceil(this.coreHp)}`,
      );
    } else if (!this.debugOn) {
      this.hud.setDebug(null);
    }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    this.renderer.dispose();
  }
}
