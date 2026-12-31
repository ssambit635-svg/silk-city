import * as THREE from 'three';
import { CONFIG } from '../config';
import { Input } from './input';
import { FollowCamera } from './camera';
import { Heightfield } from '../world/heightfield';
import { buildTerrain } from '../world/terrain';
import { buildProps, type CircleObstacle } from '../world/props';
import { buildGrass, buildFlowers, type GrassField, type FlowerField } from '../world/grass';
import { updateTreeWind } from '../world/trees/index';
import { Sky } from '../world/sky';
import { LookPost } from '../world/post';
import { ChunkManager } from '../world/chunks';
import { Player } from '../player/player';
import { Horse } from '../horse/horse';
import { DebugOverlay } from '../ui/debug';
import { initTouch } from '../ui/touch';
import { detectQuality, nextQuality, presetOf, qualityState, type QualityName } from './quality';

/*
 * Wind Isle — Phase 1 movement sandbox.
 * Owns the renderer/scene, the fixed module wiring, mount/whistle logic and
 * the per-frame update order: input → actor(s) → camera → sky/shadows →
 * debug overlay → render. See DEVELOPMENT.md for the full picture.
 */
export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private input: Input;
  private follow: FollowCamera;
  private heights: Heightfield;
  private player: Player;
  private horse: Horse;
  private sky: Sky;
  private obstacles: CircleObstacle[];
  private houses = 0; // timber houses built (debug overlay)
  private grass: GrassField;
  private flowers: FlowerField;
  private qualityName: QualityName;
  private terrain: { update: (dt: number) => void };
  private chunks: ChunkManager;
  private post: LookPost;
  private debug: DebugOverlay;

  private clock = new THREE.Clock();
  private raf = 0;
  private fpsEma = 60;
  private debugAcc = 0;
  private mounted = false;
  private disposed = false;
  private showFeet = false; // dev key V: foot positions + drift in overlay

  private tmpFwd = new THREE.Vector3();
  private tmpRight = new THREE.Vector3();
  private tmpWish = new THREE.Vector3();
  private tmpSaddle = new THREE.Vector3();
  private tmpFocus = new THREE.Vector3();
  // Phase 1.21 floating origin: world coords stay player-centric for all
  // gameplay math; the SCENE is shifted so render vertices stay near the
  // origin (see loop). Camera is a scene child so its world matrix shifts
  // with everything else.
  private originShiftX = 0;
  private originShiftZ = 0;

  constructor(private canvas: HTMLCanvasElement) {
    // Kit pipeline: no canvas MSAA (antialias:false) — the Look target carries 4x MSAA.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    // Quality preset auto-pick from the GPU string (Intel → low, NVIDIA/RTX →
    // high, else medium). Press P in the debug overlay to cycle it live.
    this.qualityName = detectQuality(this.renderer);
    qualityState.current = this.qualityName;
    const qp0 = presetOf(this.qualityName);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, qp0.pixelRatio));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap; // softer golden-hour shadows
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; // sRGB out via OutputPass when post is on
    this.renderer.toneMappingExposure = CONFIG.look.exposure; // Look re-applies AgX + exposure itself

    this.heights = new Heightfield();
    this.terrain = buildTerrain(this.heights, this.scene);
    const props = buildProps(this.heights, this.scene);
    this.obstacles = props.obstacles;
    this.houses = props.houses;
    this.grass = buildGrass(this.heights, this.obstacles, this.scene);
    this.flowers = buildFlowers(this.heights, this.scene);
    this.chunks = new ChunkManager(this.heights, this.scene);

    this.sky = new Sky(this.scene, qp0.shadowMap);

    this.player = new Player(this.heights);
    this.horse = new Horse(this.heights, CONFIG.spawn.x + 7, CONFIG.spawn.z - 5, Math.PI * 0.82);
    this.scene.add(this.player.group);
    // Phase 1.21: horse HIDDEN until its rebuild (placeholder model read as
    // a legless blob with a floating saddle; rider clipped into it). Not
    // added to the scene and never updated: zero draw calls, no clip. The
    // body collider (collision.ts horseCol) stays inactive while hidden.

    this.input = new Input(canvas);
    this.follow = new FollowCamera(window.innerWidth / window.innerHeight);
    this.scene.add(this.follow.camera); // floating origin: shifts with the scene
    this.post = new LookPost(
      this.renderer,
      this.scene,
      this.follow.camera,
      window.innerWidth,
      window.innerHeight,
      () => this.sky.sun, // kit sun arrives async with the sky HDR
      qp0.pixelRatio,
    );
    this.debug = new DebugOverlay(document.getElementById('debug')!);
    this.input.onToggleDebug = () => this.debug.toggle();
    window.addEventListener('keydown', this.onQualityKey);
    window.addEventListener('keydown', this.onFootKey);
    initTouch(this.input);

    window.addEventListener('resize', this.onResize);
    this.tmpFocus.copy(this.player.pos);
    this.loop();
  }

  private onQualityKey = (e: KeyboardEvent) => {
    if (e.code === 'KeyP') this.applyQuality(nextQuality(this.qualityName));
  };

  /** Dev key: show foot positions + planted drift in the debug overlay. */
  private onFootKey = (e: KeyboardEvent) => {
    if (e.code === CONFIG.playerAnim.footKey) this.showFeet = !this.showFeet;
  };

  /** Live preset switch (P key) — only count/distance/shadow/pixel-ratio change. */
  private applyQuality(name: QualityName) {
    this.qualityName = name;
    qualityState.current = name;
    const p = presetOf(name);
    this.post.applyQuality(p);
    this.sky.setShadowSize(p.shadowMap);
    this.grass.setPreset(p, this.tmpFocus);
    this.flowers.setPreset(p, this.tmpFocus);
    this.chunks.setQuality(p);
  }

  private onResize = () => {
    this.post.resize(window.innerWidth, window.innerHeight);
    this.follow.resize(window.innerWidth / window.innerHeight);
  };

  private handleMountToggle() {
    // Phase 1.21: mounting disabled while the horse is hidden (rebuild later).
    return;
    if (!this.mounted) {
      const dx = this.horse.pos.x - this.player.pos.x;
      const dz = this.horse.pos.z - this.player.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= CONFIG.mount.range) {
        this.mounted = true;
        this.horse.setRidden();
      } else {
        // Whistle: the horse comes to you.
        this.horse.recallTo(this.player.pos);
      }
    } else {
      this.mounted = false;
      this.horse.setFree();
      // Step down on the horse's right side.
      const rx = Math.cos(this.horse.yaw);
      const rz = -Math.sin(this.horse.yaw);
      this.player.placeOnGround(
        this.horse.pos.x + rx * 1.8,
        this.horse.pos.z + rz * 1.8,
        this.heights,
        this.horse.yaw,
      );
    }
  }

  private errLogAt = 0;
  private logLoopError(err: unknown): void {
    const now = performance.now();
    if (now - this.errLogAt > 2000) {
      this.errLogAt = now;
      console.error('[game] frame error (continuing):', err);
    }
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (dt > 0) this.fpsEma += (1 / dt - this.fpsEma) * 0.06;

    try {
    this.input.update();
    const [lookDX, lookDY] = this.input.consumeLook();
    const jump = this.input.consumeJump();
    if (this.input.consumeMount()) this.handleMountToggle();

    // Camera-relative wish direction for the on-foot player / horse steering.
    this.follow.forwardXZ(this.tmpFwd);
    this.follow.rightXZ(this.tmpRight);
    this.tmpWish
      .set(0, 0, 0)
      .addScaledVector(this.tmpFwd, this.input.moveY)
      .addScaledVector(this.tmpRight, this.input.moveX);

    if (!this.mounted) {
      this.player.update(dt, this.tmpWish, this.input.sprint, jump, this.heights, this.obstacles);
      // horse.update skipped while hidden (Phase 1.21).
      this.tmpFocus.copy(this.player.pos);
    } else {
      this.horse.update(
        dt,
        {
          forward: Math.max(0, this.input.moveY),
          turn: this.input.moveX,
          gallop: this.input.sprint,
        },
        this.heights,
        this.obstacles,
      );
      this.horse.saddle.getWorldPosition(this.tmpSaddle);
      this.tmpSaddle.y -= 0.42; // sit into the saddle
      this.player.setRiding(this.tmpSaddle, this.horse.yaw);
      this.tmpFocus.copy(this.horse.pos);
    }

    // Phase 1.21 floating origin: once the player is >1 km from the
    // current origin, re-anchor the scene there (snapped to 16 m so chunk
    // seams never swim). All gameplay keeps world coordinates.
    if (Math.hypot(this.player.pos.x - this.originShiftX, this.player.pos.z - this.originShiftZ) > 1000) {
      this.originShiftX = Math.round(this.player.pos.x / 16) * 16;
      this.originShiftZ = Math.round(this.player.pos.z / 16) * 16;
      this.scene.position.set(-this.originShiftX, 0, -this.originShiftZ);
    }

    this.grass.update(dt, this.tmpFocus);
    updateTreeWind(this.clock.elapsedTime);
    this.flowers.update(dt, this.tmpFocus);
    this.terrain.update(dt); // drifting water normals
    this.chunks.update(dt, this.tmpFocus); // streaming outer world (1 chunk/frame budget)
    this.sky.tick(dt); // cloud drift
    this.follow.update(this.tmpFocus, this.mounted, lookDX, lookDY, dt, this.heights);
    this.sky.updateShadowFocus(this.tmpFocus);
    this.player.setLookTarget(this.follow.camera.position); // eyes seek camera <5 m

    // Debug overlay at ~10 Hz (text churn every frame is wasteful).
    this.debugAcc += dt;
    if (this.debugAcc > 0.1) {
      this.debugAcc = 0;
      const speed = this.mounted ? this.horse.speed : this.player.speed;
      const actor = this.mounted ? this.horse.pos : this.player.pos;
      this.debug.render({
        fps: this.fpsEma,
        preset: this.qualityName.toUpperCase(),
        frameMs: this.fpsEma > 0 ? 1000 / this.fpsEma : undefined,
        drawCalls: this.renderer.info.render.calls,
        grounded: this.player.grounded,
        collisHits: this.player.collisionHits,
        falls: this.player.falls,
        boundsHit: this.player.boundsHit,
        postMs: this.post.active ? this.post.costMs : undefined,
        postLabel: this.post.bloomEnabled ? 'look' : 'look (no bloom)',
        chunks: this.chunks.stats.loaded,
        houses: this.houses,
        instances: this.chunks.stats.instances + this.grass.tuftCount + this.flowers.flowerCount,
        speed,
        mounted: this.mounted,
        gait: this.mounted ? this.horse.gait : this.player.animLabel,
        x: this.mounted ? this.horse.pos.x : actor.x,
        y: this.mounted ? this.horse.pos.y : actor.y,
        z: this.mounted ? this.horse.pos.z : actor.z,
        footDebug: this.showFeet && !this.mounted ? this.player.footDebugText() : undefined,
      });
    }

    } catch (err) {
      this.logLoopError(err);
    }
    try {
      this.post.render(this.scene, this.follow.camera, this.player.group); // look.check(player) after frame 1
    } catch (err) {
      this.logLoopError(err);
    }
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onQualityKey);
    window.removeEventListener('keydown', this.onFootKey);
    this.input.dispose();
    this.renderer.dispose();
  }
}
