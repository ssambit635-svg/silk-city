import * as THREE from 'three';
import { PLAYER, PRICES, WAVE } from './config';
import { buildArena, PLAYER_SPAWN, BUY_POINT, type ArenaData } from './map';
import { Player, type InputState } from './player';
import { WeaponSystem, WEAPONS, type WeaponId, type ShotTarget } from './weapons';
import { BotManager, type PlayerLike } from './enemies';
import { Economy } from './economy';
import { Particles, Tracers } from './particles';
import { AudioSys } from './audio';
import { Hud } from './hud';

/*
 * Shrinefall game shell: renderer, dusk sky/lighting, input (pointer lock +
 * touch), states (menu orbit / playing / game over), wave loop, shop,
 * damage/regen. Scene fault-isolated per frame (1.22.1 lesson).
 */

type GameState = 'menu' | 'playing' | 'gameover';

const SUN_DIR = new THREE.Vector3(-0.55, 0.14, -0.4).normalize();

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
  private audio = new AudioSys();
  private hud = new Hud();

  private state: GameState = 'menu';
  private locked = false;
  private touchMode = false;
  private keys = new Set<string>();
  private triggerHeld = false;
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
      if (this.nearBuyPad()) {
        if (e.code === 'KeyE') this.buyRifleOrAmmo();
        if (e.code === 'KeyQ') this.buyKatana();
        if (e.code === 'KeyC') this.buyHeal();
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) {
        this.hud.showOverlay(null);
      } else if (this.state === 'playing' && !this.touchMode) {
        this.hud.showOverlay('pauseov');
        this.triggerHeld = false;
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
      this.player.applyLook(e.movementX, e.movementY);
      this.lookDX += e.movementX;
      this.lookDY += e.movementY;
    });
    document.addEventListener('mousedown', (e) => {
      if (this.locked && e.button === 0) this.triggerHeld = true;
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.triggerHeld = false;
    });

    if (this.touchMode) this.bindTouch(canvas);
  }

  private bindTouch(canvas: HTMLCanvasElement) {
    // left-half virtual joystick, right-half drag look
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
          this.player.applyLook((t.clientX - lx) * 2.4, (t.clientY - ly) * 2.4);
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
    hold('btn-fire', (v) => { this.touchFire = v; });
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
    this.player.reset(PLAYER_SPAWN);
    this.economy.reset();
    this.weapons.reset();
    this.bots.reset(this.scene);
    this.wave = 0;
    this.intermissionT = 0;
    this.lastDamageAt = -99;
    this.state = 'playing';
    this.weapons.setRigVisible(true);
    this.hud.showOverlay(null);
    this.hud.showGameHud(true);
    this.hud.setHealth(this.player.hp, PLAYER.maxHp);
    this.hud.setPoints(0);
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
    this.hud.banner(`WAVE ${this.wave}`, 'The ashigaru come through the east and west gates', 3);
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

  private gameOver() {
    this.state = 'gameover';
    this.triggerHeld = false;
    if (document.pointerLockElement) document.exitPointerLock();
    const e = this.economy;
    this.hud.showOverlay(
      'gameoverov',
      `Waves survived <b style="color:#ffd75e">${this.wave}</b><br/>` +
      `Kills <b style="color:#ffd75e">${e.totalKills}</b> · Headshots <b style="color:#ffd75e">${e.headshotKills}</b><br/>` +
      `Points <b style="color:#ffd75e">${e.points}</b>`,
    );
    this.hud.showGameHud(false);
    this.weapons.setRigVisible(false);
  }

  private damagePlayer(dmg: number) {
    if (this.state !== 'playing' || this.player.dead) return;
    this.player.hp -= dmg;
    this.lastDamageAt = this.elapsed;
    this.audio.hurt();
    this.hud.damageFlash(Math.min(1, dmg / 26));
    this.hud.setHealth(this.player.hp, PLAYER.maxHp);
    if (this.player.hp <= 0) {
      this.player.hp = 0;
      this.player.dead = true;
      this.gameOver();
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
    // refresh prompt next frame via loop (point changed)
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

  /* ---------------- combat callbacks ---------------- */

  private buildTargets(): ShotTarget[] {
    return this.bots.bots.filter((b) => b.alive).map((b) => b.shotTarget());
  }

  private onBotHit(id: number, headshot: boolean, point: THREE.Vector3, knock: THREE.Vector3) {
    const bot = this.bots.findBot(id);
    if (!bot || !bot.alive) return;
    const def = WEAPONS[this.weapons.current];
    const dmg = def.damage * (headshot ? def.headshotMul : 1);
    const died = bot.damage(dmg, knock);
    // blood-dark burst + a few sparks
    this.particles.burst(point, '#7d1a12', headshot ? 16 : 10, 2.2, 0.4, 7);
    this.hud.hitmarkerShow(headshot);
    if (headshot) this.audio.headshot();
    else this.audio.hitFlesh();
    if (died) {
      this.audio.botDie();
      const pts = this.economy.awardKill(headshot);
      this.hud.setPoints(this.economy.points);
      this.particles.burst(point, '#ffd75e', 8, 1.6, 0.5, 4);
      void pts;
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
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (dt > 0) this.fpsEma += (1 / dt - this.fpsEma) * 0.06;
    this.elapsed += dt;
    this.hud.update(dt);
    this.particles.update(dt);
    this.tracers.update(dt);

    if (this.state === 'menu') {
      // attract orbit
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
      // death cam: settle to the ground, slight tilt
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

    // camera from player
    this.camera.position.copy(this.player.camera().pos);
    const strafeTilt = (this.keys.has('KeyA') ? 1 : 0) - (this.keys.has('KeyD') ? 1 : 0);
    this.camera.rotation.set(
      this.player.pitch,
      this.player.yaw,
      strafeTilt * 0.012 + Math.cos(this.player.bobPhase) * 0.004 * this.player.bobAmount,
    );

    // weapons
    const hSpeed = Math.hypot(this.player.vel.x, this.player.vel.z);
    this.weapons.update(dt, {
      moving: hSpeed > 0.5 && this.player.grounded,
      speedNorm: Math.min(1, hSpeed / PLAYER.walkSpeed),
      lookDX: this.lookDX,
      lookDY: this.lookDY,
    });
    this.lookDX = 0;
    this.lookDY = 0;

    const firing = (this.triggerHeld && this.locked) || this.touchFire;
    if (firing && !this.player.dead) {
      this.camera.updateMatrixWorld();
      const muzzle = new THREE.Vector3();
      this.weapons.muzzleWorld(muzzle);
      const eye = this.player.eyePos();
      this.weapons.tryFire({
        eye,
        dir: this.player.camDir(),
        targets: this.buildTargets(),
        walls: this.arena.testWalls,
        muzzleWorld: muzzle,
        onBotHit: (id, hs, pt, knock) => this.onBotHit(id, hs, pt, knock),
        onWallHit: (pt) => this.particles.burst(pt, '#b8a888', 6, 1.3, 0.32, 3.5),
        onShootSound: (id) => {
          if (id === 'rifle') this.audio.shootRifle();
          else if (id === 'bow') this.audio.shootBow();
          else this.audio.swing();
        },
        onDryFire: () => this.audio.dryClick(),
        tracer: (from, to, color) => this.tracers.fire(from, to, color),
      });
    }
    const ammoKey = `${this.weapons.current}|${this.weapons.ammoText}`;
    if (ammoKey !== this.lastAmmoText) {
      this.lastAmmoText = ammoKey;
      this.hud.setAmmo(this.weapons.ammoText, WEAPONS[this.weapons.current].name);
    }
    this.hud.setReloading(this.weapons.reloadingNow);
    if (this.weapons.needsReload && !this.weapons.reloadingNow && this.weapons.current === 'rifle') {
      this.weapons.startReload();
    }

    // bots
    this.bots.update(dt, this.playerLike, this.arena.boxes, this.arena.circles, (dmg) => this.damagePlayer(dmg));
    this.hud.setWave(this.wave, this.bots.remaining, this.bots.remaining === 0 && this.intermissionT > 0 ? 'breather' : 'fight');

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
        `bots ${this.bots.aliveCount} (+${this.bots.remaining}) · wave ${this.wave}`,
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
