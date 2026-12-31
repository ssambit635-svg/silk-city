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
import { buildPetals, type PetalField } from '../world/petals';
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
  private grass: GrassField;
  private flowers: FlowerField;
  private petals: PetalField;
  private propsGroup: THREE.Group | null = null;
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

  private tmpFwd = new THREE.Vector3();
  private tmpRight = new THREE.Vector3();
  private tmpWish = new THREE.Vector3();
  private tmpSaddle = new THREE.Vector3();
  private tmpFocus = new THREE.Vector3();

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
    this.propsGroup = props.group;
    this.grass = buildGrass(this.heights, this.obstacles, this.scene);
    this.flowers = buildFlowers(this.heights, this.scene);
    this.petals = buildPetals(this.scene, this.heights);
    this.petals.setEnabled(qp0.petals);
    this.chunks = new ChunkManager(this.heights, this.scene);

    this.sky = new Sky(this.scene, qp0.shadowMap);

    this.player = new Player(this.heights);
    this.horse = new Horse(this.heights, CONFIG.spawn.x + 7, CONFIG.spawn.z - 5, Math.PI * 0.82);
    this.scene.add(this.player.group);
    this.scene.add(this.horse.group);

    this.input = new Input(canvas);
    this.follow = new FollowCamera(window.innerWidth / window.innerHeight);
    this.post = new LookPost(
      this.renderer,
      this.scene,
      this.follow.camera,
      window.innerWidth,
      window.innerHeight,
      () => this.sky.sun, // kit sun arrives async with the sky HDR
      { pixelRatio: qp0.pixelRatio, lookSteps: qp0.lookSteps, bloomScale: qp0.bloomScale },
    );
    this.debug = new DebugOverlay(document.getElementById('debug')!);
    this.input.onToggleDebug = () => this.debug.toggle();
    window.addEventListener('keydown', this.onQualityKey);
    initTouch(this.input);

    window.addEventListener('resize', this.onResize);
    this.tmpFocus.copy(this.player.pos);
    this.loop();
  }

  private onQualityKey = (e: KeyboardEvent) => {
    if (e.code === 'KeyP') this.applyQuality(nextQuality(this.qualityName));
  };

  /** Live preset switch (P key) — no reload. */
  private applyQuality(name: QualityName) {
    this.qualityName = name;
    qualityState.current = name;
    const p = presetOf(name);
    this.post.applyQuality(p);
    this.sky.setShadowSize(p.shadowMap);
    this.grass.setPreset(p, this.tmpFocus);
    this.flowers.setPreset(p, this.tmpFocus);
    this.petals.setEnabled(p.petals);
    this.chunks.setQuality(p, name);
    this.rebuildProps();
  }

  /** Central valley props rebuild at the new preset's LOD bands (seeded spots are identical). */
  private rebuildProps() {
    if (this.propsGroup) {
      this.scene.remove(this.propsGroup);
      this.propsGroup.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.InstancedMesh) o.geometry?.dispose();
      });
      this.propsGroup = null;
    }
    const props = buildProps(this.heights, this.scene);
    this.propsGroup = props.group;
    this.obstacles = props.obstacles;
  }

  private onResize = () => {
    this.post.resize(window.innerWidth, window.innerHeight);
    this.follow.resize(window.innerWidth / window.innerHeight);
  };

  private handleMountToggle() {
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

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (dt > 0) this.fpsEma += (1 / dt - this.fpsEma) * 0.06;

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
      this.horse.update(dt, null, this.heights, this.obstacles);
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

    this.grass.update(dt, this.tmpFocus);
    updateTreeWind(this.clock.elapsedTime);
    this.flowers.update(dt, this.tmpFocus);
    this.petals.update(dt, this.tmpFocus, this.heights);
    this.terrain.update(dt); // drifting water normals
    this.chunks.update(dt, this.tmpFocus); // streaming outer world (1 chunk/frame budget)
    this.sky.tick(dt); // cloud drift
    this.follow.update(this.tmpFocus, this.mounted, lookDX, lookDY, dt, this.heights);
    this.sky.updateShadowFocus(this.tmpFocus);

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
        postMs: this.post.active ? this.post.costMs : undefined,
        postLabel: this.post.bloomEnabled ? 'look' : 'look (no bloom)',
        chunks: this.chunks.stats.loaded,
        instances: this.chunks.stats.instances + this.grass.tuftCount + this.flowers.flowerCount,
        speed,
        mounted: this.mounted,
        gait: this.mounted ? this.horse.gait : this.player.grounded ? (speed > 5 ? 'sprinting' : speed > 0.6 ? 'walking' : 'standing') : 'jumping',
        x: this.mounted ? this.horse.pos.x : actor.x,
        y: this.mounted ? this.horse.pos.y : actor.y,
        z: this.mounted ? this.horse.pos.z : actor.z,
      });
    }

    this.post.render(this.scene, this.follow.camera, this.player.group); // look.check(player) after frame 1
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onQualityKey);
    this.input.dispose();
    this.renderer.dispose();
  }
}
