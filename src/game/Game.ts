import * as BABYLON from '@babylonjs/core';
import { CAMERA, RACE, TRACK, CAR, NITRO, FEEL, RIVALS, CARS } from './config';
import { specById } from './VehicleSpec';
import { Shell, type ShellBridge } from './Menu';
import { SaveStore, type Customisation } from './Save';
import { Showroom } from './Showroom';
import { DEALERSHIP, EVENTS, dealershipCar, type RaceEvent } from './Catalog';
import { PARTS, SLOTS, partOption, type PartSlot } from './Customisation';
import { World } from './World';
import { Vehicle } from './Vehicle';
import { Opponents } from './Opponents';
import { Input } from './Input';
import { HUD } from './HUD';
import { AudioSys } from './Audio';
import { AudioEngine, POWERTRAINS } from './AudioEngine';
import { RainSystem } from './RainSystem';
import { PostFx, QUALITY, QUALITY_ORDER, type QualityKey } from './PostFx';
import { CinematicCamera, CAM_ORDER, makeCameraRig, type CamMode } from './Cameras';
import { Scenery } from './Scenery';
import { registerBuiltInLoaders } from '@babylonjs/loaders/dynamic';
import { Atmosphere, WEATHER } from './Atmosphere';
import type { WeatherKey } from './Atmosphere';
import { Effects } from './Effects';
import { Minimap } from './Minimap';

/*
 * Horizon X — circuit racer shell.
 * Flat F1-style track, real Corvette GLB car, 5 AI opponents, 3-lap race.
 */


export class Game {
  private engine: BABYLON.Engine;
  private scene: BABYLON.Scene;
  private camera: BABYLON.FreeCamera;
  private world: World;
  private car: Vehicle;
  private opponents: Opponents;
  private input = new Input();
  private hud = new HUD();
  private audio = new AudioSys();
  private engineAudio = new AudioEngine(POWERTRAINS.stingray);
  private rainSys: RainSystem | null = null;
  private audioGear = 0;
  private started = false;
  private camMode: CamMode = 'chase';
  private postFx: PostFx | null = null;
  private sceneScenery: Scenery | null = null;
  private quality: QualityKey = 'ultra';
  private camRig: CinematicCamera | null = null;
  private store = new SaveStore();
  private showroom: Showroom | null = null;
  private shell: Shell | null = null;
  private shellOn = false;
  private activeEvent: RaceEvent = EVENTS[0];
  /** showing the front-end instead of racing: showroom camera + frozen sim */
  private inMenu = true;
  /** the showroom is staged well away from the circuit so nothing bleeds in */
  private readonly stage = new BABYLON.Vector3(-1250, 0, -1250);
  /** true while the showroom owns the grade — stops weather ticks overriding it */
  private showroomLock = false;
  /** world meshes hidden while the showroom is on screen */
  private hiddenWorld: BABYLON.AbstractMesh[] = [];
  private uiOrbitYaw = 0;
  private uiOrbitPitch = 0.17;
  private uiOrbitDist = 8.4;
  private uiOrbitIdle = 0;
  private resultsPrize = 0;
  private eventLaps = RACE.laps;
  private swapPending = false;
  private railMode = false;
  private camPos = new BABYLON.Vector3(-400, 8, 70);
  private debugOn = false;
  private debugAcc = 0;
  private towerAcc = 0;
  private elapsed = 0;
  private raceTime = 0;
  private disposed = false;
  private errAt = 0;
  private shake = 0;
  private crashCooldown = 0;
  /** 360 free-look orbit state */
  private orbitYaw = 0;
  private orbitPitch = 0;
  private orbitDist = CAMERA.orbitDist;
  private orbitIdle = 0;
  private fovNow = CAMERA.fov;
  private gameTime = 0;
  private startIndex: number;
  private playerLaps = 0;
  private playerDist = 0;
  /** highest track sample index reached this lap (monotonic progress) */
  private lapProgressIdx = -1;
  /** last sample index we were on, to reject teleports/backwards jumps */
  private lastIdx = -1;
  private lastLapTime = 0;
  private bestLap = 0;
  private finished = false;
  private intro = 0;
  private towerEl: HTMLElement;
  private ssao: BABYLON.SSAO2RenderingPipeline | null = null;
  /** set when the resolution governor gave up ambient occlusion for frame rate */
  private ssaoDropped = false;
  /** rolling frame-time window used by the resolution governor */
  private frameSamples = 0;
  private frameSum = 0;
  private frameWorst = 0;
  /** current hardware scaling level (1 = full canvas resolution) */
  private scalingLevel = 1;
  /** consecutive bad / good windows so we only step on a sustained trend */
  private slowWindows = 0;
  private fastWindows = 0;
  private governorLocked = false;
  private minimap: Minimap | null = null;
  private effects: Effects | null = null;
  private paused = false;
  private photoMode = false;
  private resultsAt = 0;
  private resultsShown = false;
  private ssaoAttached = false;
  private lapTimes: number[] = [];
  private lastStandings: { name: string; isPlayer: boolean; progress: number; finished: boolean }[] = [];
  private atmo: Atmosphere | null = null;
  private weather: WeatherKey = 'golden';
  private pipeline: BABYLON.DefaultRenderingPipeline;
  /** scratch: camera forward for the rain lens layer (no per-frame allocation) */
  private readonly _camFwd = new BABYLON.Vector3(0, 0, 1);

  constructor(canvas: HTMLCanvasElement) {
    // adaptToDeviceRatio = true: Babylon sizes the internal render buffer from
    // the canvas' CSS size divided by the hardware-scaling level, so the
    // resolution governor below works in *real pixels* on hidpi displays.
    this.engine = new BABYLON.Engine(canvas, true, {
      stencil: true,
      powerPreference: 'high-performance',
      antialias: true,
      failIfMajorPerformanceCaveat: false,
    }, true);
    this.scene = new BABYLON.Scene(this.engine);
    registerBuiltInLoaders();

    this.camera = new BABYLON.FreeCamera('cam', new BABYLON.Vector3(-400, 8, 80), this.scene);
    this.camera.fov = CAMERA.fov * (Math.PI / 180);
    this.camera.minZ = 0.2;
    this.camera.maxZ = 20000;
    this.camera.inputs.clear(); // script-driven camera only

    // post pipeline: MSAA + FXAA + ACES tone mapping + light bloom + sharpen.
    // Every grading knob is driven by the active weather preset (see Atmosphere).
    const pipeline = new BABYLON.DefaultRenderingPipeline('grade', true, this.scene, [this.camera]);
    pipeline.samples = 4;
    pipeline.fxaaEnabled = true;
    pipeline.bloomEnabled = true;
    pipeline.bloomKernel = 48;
    pipeline.imageProcessingEnabled = true;
    pipeline.imageProcessing.vignetteEnabled = true;
    pipeline.imageProcessing.vignetteStretch = 0.25;
    pipeline.imageProcessing.toneMappingEnabled = true;
    pipeline.imageProcessing.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
    // ACES compresses 16-bit-ish scene values into 8-bit output, so a smooth
    // night/dusk sky gradient shows banding rings unless the output is dithered.
    // This is a free, per-pixel hash — no extra pass.
    pipeline.imageProcessing.ditheringEnabled = true;
    pipeline.sharpenEnabled = true;
    pipeline.sharpen.edgeAmount = 0.28;
    this.pipeline = pipeline;

    this.world = new World(this.scene);
    this.startIndex = this.world.track.startIndex();

    // sky + sun + fog + IBL + grade, all from one weather preset
    const sun = this.scene.getLightByName('sun') as BABYLON.DirectionalLight;
    const hemi = this.scene.getLightByName('hemi') as BABYLON.HemisphericLight;
    const sg0 = (this.world as unknown as { shadowGen: BABYLON.ShadowGenerator }).shadowGen;
    this.atmo = new Atmosphere(this.scene, {
      scene: this.scene, pipeline, sunLight: sun, hemiLight: hemi, shadowGen: sg0,
      camera: this.camera, ssaoNames: ['ssao'],
    }, this.weather);
    this.world.setSurfaceWeather(WEATHER[this.weather].precipitation, WEATHER[this.weather].precipRate);

    // Phase 3 rain: splashes, tyre spray, road mist, puddles, lens droplets
    try {
      this.rainSys = new RainSystem(this.scene, this.camera);
      this.applyWetness();
    } catch (err) {
      console.warn('[horizon-x] rain system unavailable:', err);
    }

    // contact shading: soft ambient occlusion grounds the car, kerbs and barriers.
    // Built ONCE and never disposed: disposing an SSAO2 pipeline nulls its post
    // processes while the render effect still lists them, so the next frame
    // throws inside scene.render() after the clear -> frozen single-colour frame.
    try {
      const ssao = new BABYLON.SSAO2RenderingPipeline('ssao', this.scene, { ssaoRatio: 0.5, blurRatio: 1 }, [], false);
      ssao.totalStrength = 0.85;
      ssao.radius = 1.6;
      ssao.samples = 16;
      ssao.maxZ = 250;
      ssao.minZAspect = 0.2;
      this.scene.postProcessRenderPipelineManager.attachCamerasToRenderPipeline('ssao', this.camera);
      this.ssao = ssao;
    } catch (err) {
      console.warn('[horizon-x] SSAO unavailable:', err);
    }

    // Phase 4: cinematic post stack (motion blur, DOF, grain, CA, presets)
    try {
      this.postFx = new PostFx({ scene: this.scene, camera: this.camera, pipeline, shadowGen: sg0, ssao: this.ssao }, this.quality);
    } catch (err) {
      console.warn('[horizon-x] post fx unavailable:', err);
    }

    // Phase 4: cinematic camera rig. It drives the *existing* camera object so
    // every reference already handed out (atmosphere, rain, post fx) stays
    // valid; the rig just owns the maths.
    try {
      this.camRig = makeCameraRig(this.scene, this.camera);
      this.camRig.setMode(this.camMode);
    } catch (err) {
      console.warn('[horizon-x] camera rig unavailable:', err);
    }

    // Phase 4: wind, clouds, streetlights, skyline, dust
    try {
      this.sceneScenery = new Scenery(
        { scene: this.scene, track: this.world.track, wallOffset: this.world.wallOffset },
        this.world.treeInstances,
      );
      this.sceneScenery.setDarkness(0.5);
    } catch (err) {
      console.warn('[horizon-x] scenery layer unavailable:', err);
    }

    this.car = new Vehicle(this.scene);
    this.applySpecToVehicle();
    const sg = this.world['shadowGen'] as BABYLON.ShadowGenerator | null;
    if (sg) this.car.setShadowGenerator(sg);
    this.placePlayerOnGrid();

    this.opponents = new Opponents(this.scene, this.world.track, sg);
    this.opponents.resetGrid(this.startIndex);

    // load the real Corvette GLB for the player + AI grid
    void this.car.loadModel(this.scene).then(() => {
      const gen = this.world['shadowGen'] as BABYLON.ShadowGenerator | null;
      if (gen) this.car.setShadowGenerator(gen);
      this.car.reset(this.car.pos.x, this.car.pos.z, this.car.yaw);
    });
    void this.opponents.loadModels(this.scene);

    // (the old camera-parented speed-line quad is replaced by a real motion
    //  blur pass + speed-driven FOV in PostFx / CinematicCamera)
    this.effects = new Effects(this.scene);
    this.minimap = new Minimap('minimap', this.world.track);

    this.towerEl = document.getElementById('tower')!;
    this.input.onCamera = () => this.cycleCamera();
    this.input.onNitro = () => {
      if (this.intro > 0 || this.finished) return;
      if (this.car.triggerNitro()) {
        this.shake = Math.max(this.shake, NITRO.shake);
        this.audio.nitro();
        this.hud.message('NITRO!', 0.9);
      } else if (this.car.nitro < 0.15) {
        this.hud.message('NITRO EMPTY', 0.7);
      }
    };
    this.input.onReset = () => this.recoverToTrack();
    this.input.onPause = () => this.togglePause();
    this.input.onPhoto = () => this.togglePhoto();
    this.input.onWeather = () => this.cycleWeather();
    this.input.onQuality = () => this.cycleQuality();
    this.input.onMusic = () => {
      const on = this.audio.toggleMusic();
      this.hud.message(on ? 'MUSIC ON' : 'MUSIC OFF', 0.9);
    };
    this.input.onDebug = () => {
      this.debugOn = !this.debugOn;
      if (!this.debugOn) this.hud.setDebug(null);
    };

    // ---- front-end: persistent profile, showroom, and the shell UI -------
    this.store.load(
      CARS.map((c) => ({ key: c.key, paint: c.paint })),
      (k) => k === CARS[0].key,
    );
    // restore the saved settings before the first frame is composed
    try {
      const st = this.store.data.settings;
      if (QUALITY_ORDER.includes(st.quality as never)) {
        this.quality = st.quality as QualityKey;
        this.postFx?.applyQuality(this.quality);
        // keep the governor's level in sync with the restored preset
        this.engine.setHardwareScalingLevel(QUALITY[this.quality].hardwareScaling);
        this.syncScalingFromEngine();
      }
      if (st.weather in WEATHER) this.setWeather(st.weather as WeatherKey);
    } catch { /* keep defaults */ }

    try {
      this.showroom = new Showroom(this.scene);
    } catch (err) {
      console.warn('[horizon-x] showroom unavailable:', err);
    }
    this.openMenu();

    document.getElementById('btn-garage')?.addEventListener('click', () => this.backToMenu());
    // the pause panel had NO resume control at all: you had to know Esc/P, which
    // no touch device has. Both are wired now.
    document.getElementById('btn-resume')?.addEventListener('click', () => {
      if (this.paused) this.togglePause();
    });
    document.getElementById('t-pause')?.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this.togglePause();
    }, { passive: false });

    this.engine.runRenderLoop(() => {
      if (this.disposed) return;
      try {
        this.syncSsao();
        try {
          this.tick();
        } catch (err) {
          this.logError(err);
        }
        // render outside the tick() guard: a failed simulation step must never
        // freeze the canvas on the last cleared frame
        this.scene.render();
      } catch (err) {
        this.logError(err);
      }
    });
    // engine.resize() re-queries the DOM rect and, when the backing store changed,
    // reallocates every render target (the 2048² shadow map, SSAO buffers, the
    // bloom chain). Firing that on every resize event during a window drag is a
    // guaranteed stutter, so coalesce to one call per animation frame.
    let resizeRaf = 0;
    const onResize = () => {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        if (this.disposed) return;
        try { this.engine.resize(); } catch { /* */ }
      });
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);

    // ---- performance ------------------------------------------------------
    // Nothing on screen uses hover picking, and once the world + cars are
    // built almost every material is static. Blocking the dirty checks keeps
    // the per-frame CPU cost of 400+ materials down; we unblock around weather
    // switches (freezeMaterials(false)) so presets can still change them.
    this.scene.skipPointerMovePicking = true;
    this.scene.blockMaterialDirtyMechanism = false;
    // the resolution governor owns this from here on; seed it from the preset
    this.scalingLevel = QUALITY[this.quality].hardwareScaling;
    this.engine.setHardwareScalingLevel(this.scalingLevel);
  }

  /**
   * Per-car engine synthesis: rpm, gear shifts, induction, tyres, wind.
   *
   * The profile MUST be the active car's. It used to be hardcoded to
   * `POWERTRAINS.stingray`, so the Bugatti revved and shifted like a small-block
   * V8 even though `setProfile()` had already given the audio graph the right
   * harmonics — the rpm and gear *mapping* were wrong for every car but the first.
   */
  private updateEngineAudio(dt: number, drive: { throttle: number; brake: number; steer: number; handbrake: boolean }) {
    const p = POWERTRAINS[this.car.spec.powertrain] ?? POWERTRAINS.stingray;
    // the gearbox + rpm come from the live physics (Vehicle.stepPhysics), so the
    // audio always agrees with the HUD and with the car's actual ratios.
    const gearNow = this.car.gear;
    if (gearNow !== this.audioGear) {
      this.engineAudio.shift(gearNow > this.audioGear);
      this.audioGear = gearNow;
    }
    const rpmNow = Math.max(0.08, Math.min(1, this.car.rpm));
    this.engineAudio.update(dt, {
      rpm: rpmNow,
      speed01: Math.min(1, Math.abs(this.car.speed) / Math.max(1, p.topSpeed)),
      throttle: drive.throttle,
      gear: gearNow,
      boosting: this.car.boosting,
      drifting: this.car.drifting,
      offTrack: this.car.offTrack,
      speed: this.car.speed,
      slip: this.car.slipAngle,
      braking: drive.brake,
    });
  }

  /**
   * Dynamic-resolution governor.
   *
   * A browser racing game lives or dies on a steady frame time, and the single
   * most effective lever is the internal render resolution — it is O(pixels)
   * for the whole deferred/forward pass, bloom, SSAO and every transparent
   * layer, whereas dropping a post effect only saves its own cost. The old
   * code dropped SSAO *once* and never looked at the frame time again, so a
   * slow machine stayed at a locked 1.25x upscale forever and a machine that
   * got the quality preset bumped up never got its resolution back.
   *
   * Rules:
   *   - average over a ~0.75 s window (short enough to react, long enough not
   *     to chase a single GC pause)
   *   - also watch the worst single frame: one 60 ms hitch is a visible stutter
   *     even when the average is 60 fps
   *   - step DOWN immediately on a bad window, step UP only after three
   *     consecutive good ones (no resolution pumping / oscillating)
   *   - never go below the preset's floor (BALANCED is allowed to go further)
   *   - never go above the preset's baseline: the user picked that quality
   */
  private governResolution(dt: number) {
    if (this.governorLocked) return;
    // In the front-end the frame is dominated by DOM re-compositing (backdrop
    // blur over a still canvas) rather than by pixel count, so scaling the
    // render buffer down would only make the showroom soft while the UI stutters.
    if (this.inMenu) { this.frameSum = 0; this.frameSamples = 0; this.frameWorst = 0; return; }
    const frameMs = dt * 1000;
    if (frameMs <= 0 || frameMs > 250) return; // tab was hidden / a hard stall
    this.frameSum += frameMs;
    this.frameSamples++;
    this.frameWorst = Math.max(this.frameWorst, frameMs);
    if (this.frameSum < 750) return;

    const avg = this.frameSum / this.frameSamples;
    const worst = this.frameWorst;
    this.frameSum = 0;
    this.frameSamples = 0;
    this.frameWorst = 0;

    const preset = QUALITY[this.quality];
    const floor = preset.key === 'balanced' ? Math.min(2.6, preset.hardwareScaling * 1.8) : Math.min(2, preset.hardwareScaling * 1.4);
    const ceil = preset.hardwareScaling;

    // 16.7 ms = 60 fps, 22 ms = ~45 fps, 33 ms = 30 fps. A single 45 ms frame in
    // a 0.75 s window is a visible hitch, so treat it as "slow" too.
    const slow = avg > 22 || worst > 45;
    const fast = avg < 15.2 && worst < 26;

    if (slow) {
      this.fastWindows = 0;
      this.slowWindows++;
      if (this.scalingLevel < floor - 0.01) {
        // step the internal resolution down before touching any effect
        this.setScalingLevel(Math.min(floor, this.scalingLevel * 1.18 + 0.05));
      } else {
        // already at the resolution floor — now shed the costliest effect
        this.shedEffect();
      }
    } else if (fast) {
      this.slowWindows = 0;
      this.fastWindows++;
      if (this.fastWindows >= 3 && this.scalingLevel > ceil + 0.01) {
        this.setScalingLevel(Math.max(ceil, this.scalingLevel / 1.12));
      }
    } else {
      this.slowWindows = 0;
      this.fastWindows = 0;
    }
  }

  /** applied when the resolution is already at its floor and frames are still slow */
  private shedEffect() {
    if (this.ssao && this.ssaoAttached && !this.ssaoDropped) {
      // Detach — do NOT dispose. Disposing an SSAO2 pipeline nulls its post
      // processes while the render effect still lists them, which makes every
      // following frame throw inside scene.render() after the clear (the frame
      // freezes on a flat field of the clear colour).
      try {
        this.scene.postProcessRenderPipelineManager
          .detachCamerasFromRenderPipeline('ssao', this.camera);
      } catch { /* ignore */ }
      this.ssaoAttached = false;
      // keep the pipeline (never dispose it — see the constructor note); just
      // stop syncing it. A deliberate preset change re-enables it below.
      this.ssaoDropped = true;
      console.warn('[horizon-x] low fps — ambient occlusion disabled');
      return;
    }
    if (this.shedMotionBlur()) return;
    if (this.postFx && this.postFx.currentQuality !== 'balanced') {
      this.quality = 'balanced';
      this.postFx.applyQuality('balanced');
      // PostFx.applyQuality pushes the preset's own scaling level (1.15) into
      // the engine; mirror it so the governor cannot believe it is still at a
      // lower level and skip the next step.
      this.syncScalingFromEngine();
      this.hud.message('GRAPHICS AUTO-ADJUSTED', 1.6);
      console.warn('[horizon-x] low fps — graphics preset lowered to BALANCED');
      return;
    }
    // nothing left to shed: hold the current resolution instead of degrading forever
    this.governorLocked = true;
  }

  /** shed the camera-motion-blur pass — the last post effect we can drop */
  private shedMotionBlur(): boolean {
    if (this.postFx?.disableMotionBlur()) {
      console.warn('[horizon-x] low fps — motion blur disabled');
      return true;
    }
    return false;
  }

  /** set the internal render resolution and remember it */
  private setScalingLevel(level: number) {
    const next = Math.max(0.5, Math.min(4, level));
    if (Math.abs(next - this.scalingLevel) < 0.01) return;
    this.scalingLevel = next;
    this.engine.setHardwareScalingLevel(next);
  }

  /** the engine's level is the source of truth before the governor steps it */
  private syncScalingFromEngine() {
    try { this.scalingLevel = this.engine.getHardwareScalingLevel(); } catch { /* */ }
  }

  /**
   * Ambient occlusion is muted for the few frames of an environment-map swap by
   * detaching/attaching the camera — never by disposing the pipeline (see the
   * note in the constructor).
   */
  private syncSsao() {
    const ssao = this.ssao;
    if (!ssao) return;
    // single owner of the AO attach state: off while the env-map is swapping,
    // off in the showroom (studio pedestal, and the menu's frame budget goes to
    // DOM compositing), off when the preset or the governor has dropped it.
    const want = !(this.atmo?.ssaoPaused ?? false) && !this.inMenu
      && QUALITY[this.quality].ssao && !this.ssaoDropped;
    if (want === this.ssaoAttached) return;
    try {
      const mgr = this.scene.postProcessRenderPipelineManager;
      if (want) mgr.attachCamerasToRenderPipeline('ssao', this.camera);
      else mgr.detachCamerasFromRenderPipeline('ssao', this.camera);
      this.ssaoAttached = want;
    } catch (err) {
      this.logError(err);
    }
  }

  private placePlayerOnGrid() {
    // sample -4 is 8 m behind the line; the player starts with s = -8
    const idx = this.world.track.index(-4);
    const p = this.world.track.samples[idx];
    this.car.reset(p.x + p.nx * 3.4, p.z + p.nz * 3.4, Math.atan2(p.tx, p.tz));
    this.playerDist = 0;
    this.playerLaps = 0;
    this.lapProgressIdx = -1;
    this.lastIdx = -1;
  }

  /**
   * `R` — put the car back on the racing line, pointing the right way.
   *
   * `R` used to call `resetToGrid()`, which wipes the whole race: laps, times,
   * best lap, the rival grid and the prize. Pressing it to recover from a spin
   * destroyed your race. Recovery now keeps the race state and only resets the
   * car (speed, yaw, position) — a full restart is a separate action.
   */
  private recoverToTrack() {
    if (!this.started || this.finished) return;
    const track = this.world.track;
    const near = track.nearest(this.car.pos.x, this.car.pos.z);
    // pull back onto the centre line at the nearest sample, facing along it
    const s = near.sample;
    this.car.reset(s.x, s.z, Math.atan2(s.tx, s.tz));
    this.car.yawRate = 0;
    this.car.slipAngle = 0;
    this.shake = 0;
    this.hud.message('RECOVERED', 1.0);
    this.audio.chime();
  }

  /** full race restart — back to the grid, everything zeroed */
  private restartRace() {
    this.resetToGrid();
    this.hud.message('RESTART', 1.2);
  }

  private resetToGrid() {
    this.camRig?.snap();
    this.placePlayerOnGrid();
    this.playerDist = 0;
    this.lapProgressIdx = -1;
    this.lastIdx = -1;
    this.opponents.resetGrid(this.startIndex);
    this.raceTime = 0;
    this.lastLapTime = 0;
    this.bestLap = 0;
    this.lapTimes = [];
    this.finished = false;
    this.resultsShown = false;
    this.hud.setResults(null);
    this.effects?.reset();
    this.hud.message('BACK ON THE GRID', 1.4);
  }

  /* ------------------------------------------------------------------ */
  /* front-end: profile, showroom, shell bridge                          */
  /* ------------------------------------------------------------------ */

  /** build the shell (once) and drop the player into the showroom menu */
  private openMenu() {
    this.inMenu = true;
    this.railMode = false;
    this.started = false;
    this.paused = false;
    this.finished = false;
    this.photoMode = false;
    this.camMode = 'free';
    // the car is parked in the showroom on its own turntable
    this.stageCar();
    if (!this.shell) {
      this.shell = new Shell(this.bridge());
      (document.getElementById('sh-start') as HTMLButtonElement | null)
        ?.addEventListener('click', () => this.startHandler());
      (document.getElementById('sh-prev') as HTMLButtonElement | null)
        ?.addEventListener('click', () => this.stepCar(-1));
      (document.getElementById('sh-next') as HTMLButtonElement | null)
        ?.addEventListener('click', () => this.stepCar(1));
    }
    this.shell.show();
    // fade the HUD out of the menu
    document.body.classList.add('menu');
    this.applyCarFromStore();
    this.syncBodyMode();
  }

  /** START ENGINE from the menu: enter the current event */
  private startHandler() {
    const last = this.store.data.lastEvent;
    const ev = EVENTS.find((e) => e.key === last) ?? EVENTS[0];
    this.enterEvent(ev);
  }

  private stepCar(dir: number) {
    const owned = CARS.filter((c) => this.store.owns(c.key)).map((c) => c.key);
    if (!owned.length) return;
    const i = owned.indexOf(this.car.carModel === undefined ? owned[0] : this.store.data.activeCar);
    const next = owned[(i + dir + owned.length) % owned.length];
    this.store.data.activeCar = next;
    this.store.commit();
    this.applyCarFromStore();
    this.shell?.refresh();
  }

  /** push the saved active car + customisation into the live vehicle */
  private applyCarFromStore() {
    const key = this.store.data.activeCar;
    const c = CARS.find((x) => x.key === key) ?? CARS[0];
    const custom = this.store.custom(key);
    // per-car physics first: every later step (audio, lamps, aero) reads the spec
    this.applySpecToVehicle();
    this.engineAudio.setProfile(POWERTRAINS[c.powertrain] ?? POWERTRAINS.stingray);
    this.car.custom = { ...custom };
    if (this.car.carModel !== c.model) {
      this.car.setModel(c.model, (custom.paint ?? c.paint) as never, c.paintMat);
    } else {
      this.car.carPaint = (custom.paint ?? c.paint) as never;
      this.car.setCustomisation(custom);
    }
    this.applyCustomToVehicle(custom);
  }

  /** customisation + per-car spec, applied to whichever car is loaded */
  private applyCustomToVehicle(custom: Customisation) {
    this.car.setCustomisation(custom);
    void custom;
  }

  /** push the active car's own physics/presentation definition into the vehicle */
  private applySpecToVehicle() {
    const spec = specById(this.store.data.activeCar);
    this.car.applySpec(spec);
  }

  /** the bridge the DOM shell talks to */
  private bridge(): ShellBridge {
    const store = this.store;
    const self = this;
    return {
      profile: {
        credits: () => store.data.credits,
        addCredits: (n) => store.addCredits(n),
        owns: (k) => store.owns(k),
        activeCar: () => store.data.activeCar,
        setActiveCar: (k) => {
          if (!store.owns(k)) return;
          store.data.activeCar = k;
          store.commit();
          self.applyCarFromStore();
        },
        custom: (k) => store.custom(k),
        setCustom: (k, patch) => {
          store.setCustom(k, patch);
          if (k === store.data.activeCar) self.applyCarFromStore();
        },
        buy: (k) => {
          const d = dealershipCar(k);
          if (!d) return false;
          if (store.data.wins < d.unlockWins) return false;
          const ok = store.buyCar(k, d.price);
          if (ok) {
            store.data.activeCar = k;
            store.commit();
            self.applyCarFromStore();
          }
          return ok;
        },
        buyPart: (k, slot, option) => {
          const o = partOption(slot, option);
          const ok = store.buyPart(k, slot, option, o.price);
          if (ok) {
            self.applyCarFromStore();
            self.shell?.refresh();
          }
          return ok;
        },
        ownedParts: (k) => {
          const out: Record<string, string[]> = {};
          for (const id of store.parts(k)) {
            const [slot, option] = id.split(':');
            (out[slot] ??= []).push(option);
          }
          return out;
        },
        grantPart: (k, slot, option) => store.grantPart(k, slot, option),
        lastEvent: () => store.data.lastEvent,
        setLastEvent: (k) => {
          store.data.lastEvent = k;
          store.commit();
        },
        wins: () => store.data.wins,
        recordWin: () => store.addWins(1),
        bestLap: () => store.data.bestLap,
        setBestLap: (t) => {
          if (store.data.bestLap === null || t < store.data.bestLap) {
            store.data.bestLap = t;
            store.commit();
          }
        },
        settings: () => store.data.settings,
        setSetting: (k, v) => {
          const st = store.data.settings as unknown as Record<string, string | boolean>;
          st[k] = v;
          store.commit();
          self.applySettings();
        },
        wipe: () => {
          store.wipe(CARS.map((c) => ({ key: c.key, paint: c.paint })), (k) => k === CARS[0].key);
          self.applyCarFromStore();
        },
      },
      previewCar: (key) => {
        if (store.data.activeCar !== key) {
          store.data.activeCar = key;
          store.commit();
        }
        this.applyCarFromStore();
        this.ensureShowroomSpot();
        // the shell's hero card (name, specs, paint) follows the new car
        this.shell?.refresh();
      },
      enterEvent: (ev) => this.enterEvent(ev),
      showroom: (on) => {
        if (on) this.showroom?.activate(this.stage);
        else this.showroom?.deactivate();
      },
      setLighting: (i) => {
        this.showroom?.setLighting(i);
        this.applyShowroomGrade();
      },
      lightingIndex: () => this.showroom?.lightingIndex ?? 0,
      setSpin: (v) => this.showroom?.setSpinTarget(v),
      sfx: (kind) => this.playUiSfx(kind),
      story: async () => { /* reserved: intro cinematic */ },
    };
  }

  /** park the car on the showroom turntable, far from the race world */
  private stageCar() {
    this.car.reset(this.stage.x, this.stage.z, Math.PI * 0.85);
    this.showroom?.activate(this.stage);
    this.camPos.set(this.stage.x + 6, 2.1, this.stage.z + 6);
    this.uiOrbitYaw = 0.7;
    this.uiOrbitPitch = 0.2;
    this.uiOrbitDist = 7.4;
    // darker, moodier grade so the softboxes and the car read as the only light
    if (this.showroom) {
      const lp = this.showroom.lighting;
      this.pipeline.imageProcessing.exposure = lp.exposure;
      this.pipeline.imageProcessing.contrast = lp.contrast;
      this.pipeline.imageProcessing.vignetteWeight = lp.vignette;
      this.scene.fogDensity = lp.fog;
      this.scene.fogColor = new BABYLON.Color3(lp.fogColor[0], lp.fogColor[1], lp.fogColor[2]);
      // the showroom owns the frame: kill the race sky dome, clouds and sun so
      // only the stage, the softboxes and the car are in shot
      try {
        // (the sky, clouds and the whole circuit are hidden by
        //  hideWorldForShowroom(); nothing else is toggled here)
        this.pipeline.bloomEnabled = false;
        // bloom off also means the bloom-downsample chain can be switched off;
        // grain / chromatic aberration / sharpen are per-pixel full-frame passes
        // that buy nothing while the menu is up.
        this.pipeline.grainEnabled = false;
        this.pipeline.chromaticAberrationEnabled = false;
        this.pipeline.sharpenEnabled = false;
        // kill the sky's IBL so the floor is not mirroring the race panorama
        (this.scene as unknown as { environmentIntensity: number }).environmentIntensity = 0.28;
        this.scene.clearColor = new BABYLON.Color4(
          lp.top[0] * 0.35, lp.top[1] * 0.35, lp.top[2] * 0.35, 1,
        );
      } catch { /* ignore */ }
    }
    this.car.setLamps(false);
    this.applyAtmoPaused(true);
    this.hideWorldForShowroom();
    // keep the weather cycle from clobbering the showroom grade
    this.showroomLock = true;
  }

  /**
   * Hide everything that belongs to the circuit so the showroom stage is the
   * only set in shot: the car, the turntable, the backdrop and the softboxes
   * are all that stay visible.
   */
  private hideWorldForShowroom() {
    const keep = new Set<BABYLON.AbstractMesh>(this.showroom?.root.getChildMeshes() ?? []);
    for (const m of this.car.root.getChildMeshes(false)) keep.add(m);
    keep.add(this.car.root as unknown as BABYLON.AbstractMesh);
    const hidden: BABYLON.AbstractMesh[] = [];
    for (const m of this.scene.meshes) {
      if (!m.isEnabled()) continue;
      if (keep.has(m)) continue;
      m.setEnabled(false);
      hidden.push(m);
    }
    this.hiddenWorld = hidden;
  }

  private restoreWorldAfterShowroom() {
    for (const m of this.hiddenWorld) m.setEnabled(true);
    this.hiddenWorld = [];
  }

  /** hide the race world's sky/sun/IBL for the duration of the showroom */
  private applyAtmoPaused(on: boolean) {
    try {
      const sun = this.scene.getLightByName('sun');
      const hemi = this.scene.getLightByName('hemi');
      if (sun) sun.setEnabled(!on);
      if (hemi) hemi.setEnabled(!on);
      if (on) {
        this.pipeline.imageProcessing.exposure = this.showroom?.lighting.exposure ?? 1.02;
      }
    } catch { /* ignore */ }
    // (SSAO attach/detach is owned by syncSsao — it derives the state from
    //  inMenu + the weather swap timer + the active quality preset.)
  }

  /** the race HUD is hidden while the front-end is on screen */
  private syncBodyMode() {
    document.body.classList.toggle('menu', this.inMenu);
  }

  /** put the parked car inside the showroom if it is not already there */
  private ensureShowroomSpot() {
    if (!this.inMenu) return;
    this.stageCar();
  }

  private applyShowroomGrade() {
    const lp = this.showroom?.lighting;
    if (!lp) return;
    const ip = this.pipeline.imageProcessing;
    ip.exposure = lp.exposure;
    ip.contrast = lp.contrast;
    ip.vignetteWeight = lp.vignette;
    try {
      ip.colorCurves && (ip.colorCurves.globalSaturation = (lp.saturation - 1) * 100);
    } catch { /* ignore */ }
  }

  private playUiSfx(kind: 'click' | 'hover' | 'buy' | 'deny') {
    try {
      if (kind === 'click') this.audio.chime();
      else if (kind === 'buy') this.audio.win();
      else if (kind === 'deny') this.audio.crash(0.2);
    } catch { /* audio not unlocked yet */ }
  }

  /** push saved settings into the live systems */
  private applySettings() {
    const st = this.store.data.settings;
    if (QUALITY_ORDER.includes(st.quality as never)) {
      this.quality = st.quality as QualityKey;
      this.applyQualityPreset();
    }
    if (st.weather in WEATHER) this.setWeather(st.weather as WeatherKey);
    this.audio.setMusicEnabled?.(st.music);
    // `settings.sfx` used to be written by the options screen and read nowhere,
    // so the "ENGINE + SFX: OFF" chip did nothing at all.
    this.audio.setSfxEnabled?.(st.sfx);
    // the dedicated engine synth lives on AudioEngine, gated by its own master
    this.engineAudio.setEnabled?.(st.sfx);
  }

  /** start a championship event (from the events screen or START ENGINE) */
  private enterEvent(ev: RaceEvent) {
    this.activeEvent = ev;
    this.store.data.lastEvent = ev.key;
    this.store.commit();
    this.shell?.hide();
    this.inMenu = false;
    this.railMode = false;
    this.showroom?.deactivate();
    this.showroomLock = false;
    this.restoreWorldAfterShowroom();
    this.car.setLamps(true);
    this.applyAtmoPaused(false);
    (this.scene as unknown as { environmentIntensity: number }).environmentIntensity = 1;
    this.pipeline.bloomEnabled = true;
    // restore the per-pixel passes the showroom switched off (the preset owns
    // their exact values, so re-apply rather than hard-coding them back on);
    // atmo.refresh() re-attaches SSAO via applyAtmoPaused(false), so it has to
    // run first or the AO would be re-enabled with the showroom's grade.
    this.atmo?.refresh();
    this.syncBodyMode();
    document.body.classList.remove('menu');
    this.postFx?.setDof(false);
    // event weather + rival strength
    if (ev.weather in WEATHER) this.setWeather(ev.weather as WeatherKey);
    this.opponents.setSkill(ev.aiSkill);
    this.opponents.setLaps(ev.laps);
    this.eventLaps = ev.laps;
    this.resultsPrize = ev.prize;
    this.resetToGrid();
    this.camMode = 'chase';
    this.applyCamMode();
    this.start();
    this.hud.message(`${ev.name} · ${ev.laps} LAPS`, 2.4);
  }

  private start() {
    this.audio.unlock();
    this.engineAudio.ensure();
    this.audio.startMusic();
    this.started = true;
    this.intro = 3.4;
    document.body.classList.remove('menu');
    this.hud.message('3', 1.0);
    this.raceTime = 0;
  }

  private cycleCamera() {
    const i = CAM_ORDER.indexOf(this.camMode as (typeof CAM_ORDER)[number]);
    this.camMode = CAM_ORDER[(i + 1) % CAM_ORDER.length];
    this.applyCamMode();
  }

  /** push the current mode into the camera rig (also resets orbit framing) */
  private applyCamMode() {
    const rig = this.camRig;
    if (rig) {
      rig.setMode(this.camMode, {
        pos: this.car.pos, forward: this.car.forward(), speed: this.car.speed,
        boosting: this.car.boostAmount, drifting: this.car.drifting, offTrack: this.car.offTrack,
        yaw: this.car.yaw,
      });
    } else if (this.camMode === 'free') {
      this.orbitYaw = this.car.yaw + Math.PI;
      this.orbitPitch = 0.16;
      this.orbitDist = CAMERA.orbitDist;
      this.orbitIdle = 0;
    }
    if (this.camMode === 'free') this.hud.message('FREE CAM · DRAG ANYWHERE TO ORBIT', 1.9);
    else this.hud.message(`CAMERA: ${this.camMode.toUpperCase()}`, 1.1);
  }

  private togglePause() {
    if (!this.started) return;
    this.paused = !this.paused;
    this.hud.message(this.paused ? 'PAUSED' : 'GO!', 1.0);
    document.getElementById('pausepanel')?.classList.toggle('hidden', !this.paused);
    if (this.paused) this.audio.stopMusic();
    else this.audio.startMusic();
  }

  /** leave the race and go back to the showroom (pause panel button) */
  private backToMenu() {
    if (!this.started) return;
    this.paused = false;
    document.getElementById('pausepanel')?.classList.add('hidden');
    this.started = false;
    this.finished = false;
    this.photoMode = false;
    document.body.classList.remove('photo');
    this.postFx?.setDof(false);
    this.audio.stopMusic();
    this.openMenu();
  }

  /** expose the shell to the tooling/debug console */
  get shellUi(): Shell | null { return this.shell; }

  /** switch weather preset at runtime (key: 1..5) */
  setWeather(key: WeatherKey) {
    if (!this.atmo) return;
    // presets rewrite material properties, so let the dirty checks run again
    this.scene.blockMaterialDirtyMechanism = false;
    this.weather = key;
    this.atmo.apply(key);
    const p = WEATHER[key];
    this.world.setSurfaceWeather(p.precipitation, p.precipRate);
    this.applyWetness();
    this.sceneScenery?.setDarkness(Math.max(0, Math.min(1, 1 - p.sunIntensity / 3.4)));
    this.hud.message(p.label, 1.4);
  }

  /** pipe the active preset's wetness / darkness into rain, glass and lamps */
  private applyWetness() {
    const p = WEATHER[this.weather];
    const wet = p.precipitation === 'rain' ? 1 : p.precipitation === 'snow' ? 0.1 : p.key === 'overcast' ? 0.18 : 0;
    this.rainSys?.setWetness(wet);
    this.car?.setWetness(wet);
    // darker presets need stronger lamps; dense fog makes the beams visible
    const darkness = Math.max(0, Math.min(1, 1 - p.sunIntensity / 3.4));
    const fog = p.fogDensity;
    if (this.car?.lights) this.car.lights.setEnvironment(Math.max(darkness, wet * 0.6), fog + wet * 0.004);
  }

  /** cycle graphics preset: cinematic -> ultra -> high -> balanced */
  cycleQuality() {
    const i = QUALITY_ORDER.indexOf(this.quality);
    this.quality = QUALITY_ORDER[(i + 1) % QUALITY_ORDER.length];
    this.applyQualityPreset();
    this.hud.message(`GRAPHICS: ${QUALITY[this.quality].label}`, 1.4);
  }

  /** push the active preset into the renderer and reset the governor's budget */
  private applyQualityPreset() {
    this.postFx?.applyQuality(this.quality);
    this.atmo?.setEnvSize(QUALITY[this.quality].envSize);
    // applyQuality pushed the preset's baseline into the engine: mirror it so the
    // governor's own value cannot go stale and skip a needed setHardwareScalingLevel
    this.syncScalingFromEngine();
    this.governorLocked = false;
    // an explicit preset choice re-enables everything that was auto-shed
    this.ssaoDropped = false;
    this.slowWindows = 0;
    this.fastWindows = 0;
    this.frameSum = 0;
    this.frameSamples = 0;
    this.frameWorst = 0;
  }

  private cycleWeather() {
    const keys = Object.keys(WEATHER) as WeatherKey[];
    const i = keys.indexOf(this.weather);
    this.setWeather(keys[(i + 1) % keys.length]);
  }

  private togglePhoto() {
    if (!this.started) return;
    this.photoMode = !this.photoMode;
    this.hud.message(this.photoMode ? 'PHOTO MODE · DRAG TO ORBIT' : 'RACE CAM', 1.4);
    document.body.classList.toggle('photo', this.photoMode);
    if (this.photoMode) {
      // photo mode orbits around the car, frozen in time, with depth of field
      this.camMode = 'free';
      this.orbitYaw = this.car.yaw + Math.PI;
      this.orbitPitch = 0.14;
      this.orbitDist = FEEL.photoDist;
      this.orbitIdle = 0;
      this.camRig?.setMode('free', {
        pos: this.car.pos, forward: this.car.forward(), speed: 0, boosting: 0,
        drifting: false, offTrack: false, yaw: this.car.yaw,
      });
      this.postFx?.setDof(true, FEEL.photoDist, 2.2);
      this.hud.message('PHOTO MODE · DRAG TO ORBIT · DOF ON', 1.6);
    } else {
      this.camMode = 'chase';
      this.applyCamMode();
      this.postFx?.setDof(false);
    }
  }

  /** end-of-race results panel: position, total time, best lap, lap list */
  private showResults(position: number, prize = 0) {
    const total = this.raceTime;
    const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
    const laps = this.lapTimes.map((t, i) => `<div class="rrow"><span>LAP ${i + 1}</span><b>${fmt(t)}</b></div>`).join('');
    const rows = this.lastStandings.map((r, i) => {
      const gap = i === 0 ? 'WINNER' : `+${Math.max(0, (this.lastStandings[0].progress - r.progress)).toFixed(0)} m`;
      return `<div class="rrow${r.isPlayer ? ' me' : ''}"><span>P${i + 1}  ${r.name}</span><b>${r.finished ? 'FINISHED' : gap}</b></div>`;
    }).join('');
    const html = `
      <h3>${position === 1 ? '🏆 VICTORY' : `FINISHED P${position}`}</h3>
      <div class="rgrid">
        <div>
          <div class="rhead">RACE</div>
          <div class="rrow"><span>TOTAL</span><b>${fmt(total)}</b></div>
          <div class="rrow"><span>BEST LAP</span><b>${this.bestLap > 0 ? fmt(this.bestLap) : '—'}</b></div>
          ${laps}
        </div>
        <div>
          <div class="rhead">CLASSIFICATION</div>
          ${rows}
        </div>
      </div>
      <div class="rfoot">${prize > 0 ? `PRIZE <b>₡ ${prize.toLocaleString('en-US')}</b> · ` : ''}Press <b>R</b> to race again · <b>Esc</b> for the garage</div>`;
    this.hud.setResults(html);
  }

  private logError(err: unknown) {
    const now = performance.now();
    if (now - this.errAt > 2000) {
      this.errAt = now;
      console.error('[horizon-x] frame error:', err);
    }
  }

  private tick() {
    const dt = Math.min(this.engine.getDeltaTime() / 1000, 0.05);
    if (this.paused) return; // simulation frozen; the render loop still draws the frame
    this.elapsed += dt;

    this.governResolution(dt);
    this.hud.update(dt);
    this.world.updateClouds(dt);
    this.crashCooldown = Math.max(0, this.crashCooldown - dt);

    if (this.inMenu || !this.started) {
      // ---- showroom / front-end: the car is parked, the camera orbits it ----
      this.updateMenuCamera(dt);
      this.showroom?.update(dt);
      this.sceneScenery?.update(dt, this.car.pos, 0);
      this.atmo?.update(dt, this.camera.position);
      this.opponents.update(0, { pos: this.car.pos, vel: this.car.vel, yaw: this.car.yaw });
      return;
    }

    // race countdown: cars locked for 3.4 s then launch
    if (this.intro > 0) {
      this.intro -= dt;
      if (this.intro <= 2.4 && this.intro > 1.4) this.hud.message('2', 0.9);
      else if (this.intro <= 1.4 && this.intro > 0.4) this.hud.message('1', 0.9);
      else if (this.intro <= 0.4) this.hud.message('GO!', 1.2);
    }
    const canDrive = this.intro <= 0;

    if (canDrive && !this.finished) this.raceTime += dt;

    const drive = canDrive ? this.input.read() : { throttle: 0, brake: 0, steer: 0, handbrake: true };
    if (canDrive) {
      this.car.update(dt, drive, (p, r) => this.world.collide(p, r));
    }

    // AI grid
    this.opponents.setRaceClock(this.raceTime);
    const oppHit = this.opponents.update(
      canDrive ? dt : 0,
      { pos: this.car.pos, vel: this.car.vel, yaw: this.car.yaw },
      (_opp, impact) => {
        // opponent side feedback (player gets reflected below)
        void impact;
      },
    );
    if (oppHit.hit && oppHit.impact > 1.5) {
      const vn = this.car.vel.x * -oppHit.nx + this.car.vel.z * -oppHit.nz;
      if (vn > 0) {
        const rest = 0.35;
        this.car.vel.x -= (1 + rest) * vn * -oppHit.nx;
        this.car.vel.z -= (1 + rest) * vn * -oppHit.nz;
        this.car.yaw += (Math.random() - 0.5) * 0.12 * Math.min(1, oppHit.impact / 16);
      }
      if (this.crashCooldown <= 0) {
        this.crashCooldown = 0.3;
        const sev = Math.min(1, oppHit.impact / 18);
        this.shake = Math.max(this.shake, 0.25 + sev * 0.75);
        this.audio.crash(sev);
        this.hud.message(oppHit.impact > 8 ? 'CONTACT! CRASH' : 'BUMP', 0.9);
      }
    }

    // wall crash feedback
    if (this.car.lastCrash.hit && this.car.lastCrash.impact > 3 && this.crashCooldown <= 0) {
      this.crashCooldown = 0.32;
      const sev = Math.min(1, this.car.lastCrash.impact / 22);
      this.shake = Math.max(this.shake, 0.25 + sev * 0.8);
      this.audio.crash(sev);
      if (this.car.lastCrash.impact > 12) this.hud.message('CRASH!', 1.0);
      else if (this.car.lastCrash.impact > 6) this.hud.message('BUMP', 0.6);
    }

    // ---- lap counting for the player (validated) ---------------------------
    // Old rule: `playerDist += dot(forward, tangent) * speed * dt` — a signed
    // scalar that accumulates on the tangent of the NEAREST sample. It could be
    // farmed by reversing over the line, it went backwards when the car spun,
    // and it had no checkpoints at all: cutting the infield still counted as
    // distance along the racing line.
    //
    // New rule: progress is the monotonic sample index the car actually reaches.
    // A lap only completes when the car has visited every sample in order
    // (which can only happen by driving the whole circuit) and re-crosses the
    // start line going forwards. Reversing slows progress but cannot add any.
    if (canDrive) {
      this.updateLapProgress(dt);
    }

    this.effects?.update(dt, {
      pos: this.car.pos,
      forward: this.car.forward(),
      speed: this.car.speed,
      drifting: this.car.drifting,
      offTrack: this.car.offTrack,
      boostAmount: this.car.boostAmount,
      lastCrash: this.car.lastCrash,
    });

    this.updateCamera(dt);
    this.world.followCar(this.car.pos);   // reuses one vector, no per-frame allocation
    this.atmo?.update(dt, this.camera.position);

    // ---- Phase 4: cinematic post + environmental animation --------------
    const speed01 = Math.min(1, Math.abs(this.car.speed) / CAMERA.maxSpeedRef);
    this.postFx?.update(dt, speed01, this.car.boostAmount, this.photoMode || this.camMode === 'replay');
    this.sceneScenery?.update(dt, this.car.pos, this.car.speed);

    // ---- Phase 3: rain layers + car-specific audio ----------------------
    this.car.updateRain(dt);
    this.camera.getDirectionToRef(BABYLON.Axis.Z, this._camFwd);
    this.rainSys?.update(dt, this.car.pos, this.car.forward(), this.car.speed, {
      wet: 1, camPos: this.camera.position, camFwd: this._camFwd,
    });
    this.updateEngineAudio(dt, drive);

    // close the results panel after a few seconds and head back to the showroom
    if (this.resultsShown && Date.now() > this.resultsAt) {
      this.resultsShown = false;
      this.finished = false;
      this.paused = false;
      this.camMode = 'free';
      this.postFx?.setDof(false);
      this.resetToGrid();
      this.openMenu();
      return;
    }

    // HUD
    // the gearbox now supplies a real gear number (Vehicle.stepPhysics)
    const gear = this.car.speed < -0.6 ? 'R' : String(this.car.gear + 1);
    this.hud.setSpeed(this.car.speedKmh, gear, this.car.rpm);
    this.hud.setRace(this.playerLaps + 1, this.eventLaps, this.playerPosition(), this.opponents.cars.length + 1);
    this.hud.setTime(this.raceTime);
    this.hud.setNitro(this.car.nitro, this.car.boosting);
    this.audio.update(this.car.rpm, Math.min(1, this.car.speedKmh / 240), drive.throttle);

    // race tower ~10 Hz
    this.towerAcc += dt;
    if (this.towerAcc > 0.1) {
      this.towerAcc = 0;
      const standings = this.opponents.standings({ dist: this.playerDist, finished: this.finished });
      this.lastStandings = standings;
      this.minimap?.update(
        { x: this.car.pos.x, z: this.car.pos.z, yaw: this.car.yaw },
        this.opponents.cars.map((c, i) => ({ x: c.pos.x, z: c.pos.z, color: RIVALS[i % RIVALS.length].color })),
      );
      this.towerEl.innerHTML = standings
        .map((s, i) => `<div class="row${s.isPlayer ? ' me' : ''}"><span class="pos">${i + 1}</span><span class="name">${s.name}</span>${s.finished ? '<span>🏁</span>' : ''}</div>`)
        .join('');
    }

    // debug ~5 Hz
    this.debugAcc += dt;
    if (this.debugOn && this.debugAcc > 0.2) {
      this.debugAcc = 0;
      const near = this.world.track.nearest(this.car.pos.x, this.car.pos.z);
      this.hud.setDebug(
        `FPS ${Math.round(1 / Math.max(dt, 1e-4))} · ${this.car.speedKmh.toFixed(0)} km/h\n` +
        `pos ${this.car.pos.x.toFixed(1)}, ${this.car.pos.z.toFixed(1)}\n` +
        `lateral ${near.lateral.toFixed(1)} m · lap ${this.playerLaps + 1}\n` +
        `yaw ${this.car.yaw.toFixed(2)} · ${this.car.drifting ? 'DRIFT' : 'GRIP'} · ${this.camMode} · model ${this.car.modelReady ? 'GLB' : 'fallback'}
` +
        `nitro ${(this.car.nitro * 100).toFixed(0)}%${this.car.boosting ? ' BOOST' : ''} · fov ${this.fovNow.toFixed(0)}`,
      );
    }
  }

  /**
   * Monotonic, checkpoint-validated lap progress.
   *
   * The track is a closed loop of `samples.length` samples (~2 m apart).
   * `lapProgressIdx` only ever moves forwards, by at most a few samples per
   * frame, and only in the direction of travel. A lap is awarded when the car
   * has been through every sample since the start line and then crosses it.
   */
  private updateLapProgress(dt: number) {
    const track = this.world.track;
    const n = track.samples.length;
    const near = track.nearest(this.car.pos.x, this.car.pos.z);
    const idx = near.i;

    // which way are we travelling along the track?
    const fwd = this.car.forward();
    const along = fwd.x * near.sample.tx + fwd.z * near.sample.tz;
    const facingForward = along > 0.15 && this.car.speed > -1;

    // reject a jump larger than ~30 m (teleport / respawn) so it can never
    // award progress for free
    let delta = idx - (this.lastIdx >= 0 ? this.lastIdx : idx);
    if (delta > n / 2) delta -= n;
    if (delta < -n / 2) delta += n;
    this.lastIdx = idx;
    const jumped = Math.abs(delta) * track.length / n > 30;

    if (!jumped && facingForward) {
      // advance the monotonic high-water mark, one lap's worth at a time
      if (this.lapProgressIdx < 0) {
        this.lapProgressIdx = idx;
      } else if (delta > 0) {
        this.lapProgressIdx += delta;
      }
    }

    // playerDist stays for the standings/tower (metres, never wraps): it is
    // derived from the validated progress, not from a signed speed integral.
    this.playerDist = (this.playerLaps * n + Math.max(0, this.lapProgressIdx)) * (track.length / n);

    // a lap completes when the validated progress passes the start line again
    if (this.lapProgressIdx >= n) {
      this.lapProgressIdx -= n;
      this.lastIdx = this.lastIdx; // keep continuity
      this.onLapComplete();
    }
    void dt;
  }

  private onLapComplete() {
    this.playerLaps++;
    const lapTime = this.raceTime - this.lastLapTime;
    this.lapTimes.push(lapTime);
    if (this.bestLap === 0 || lapTime < this.bestLap) this.bestLap = lapTime;
    this.lastLapTime = this.raceTime;
    if (this.playerLaps >= this.eventLaps) {
      this.finished = true;
      const pos = this.playerPosition();
      this.hud.message(pos === 1 ? 'WINNER! P1' : `FINISHED P${pos}`, 5);
      this.audio.win();
      // prize money scales with the finishing position
      const factor = pos === 1 ? 1 : pos === 2 ? 0.6 : pos === 3 ? 0.35 : 0.15;
      const prize = Math.round(this.resultsPrize * factor);
      this.shell?.award(prize, pos === 1, this.bestLap > 0 ? this.bestLap : null);
      this.showResults(pos, prize);
      // hand the camera to the cinematic replay sweep while the results are up
      this.camMode = 'replay';
      this.camRig?.setMode('replay', {
        pos: this.car.pos, forward: this.car.forward(), speed: 0, boosting: 0,
        drifting: false, offTrack: false, yaw: this.car.yaw,
      });
      this.resultsAt = Date.now() + FEEL.resultsHold * 1000;
      this.resultsShown = true;
    } else {
      this.hud.message(`LAP ${this.playerLaps + 1} / ${this.eventLaps}  ·  ${lapTime.toFixed(2)}s`, 2.2);
      this.audio.chime();
    }
  }

  private playerPosition(): number {
    const standings = this.opponents.standings({ dist: this.playerDist, finished: this.finished });
    return standings.findIndex((s2) => s2.isPlayer) + 1;
  }

  private updateCamera(dt: number) {
    const car = this.car;
    this.shake = Math.max(0, this.shake - dt * 1.8);
    if (this.camRig) {
      // CinematicCamera owns damping, FOV, shake and collision avoidance
      const orb = this.input.takeOrbit();
      if (Math.abs(orb.yaw) > 0 || Math.abs(orb.pitch) > 0 || Math.abs(orb.zoom) > 0) {
        this.camRig.dragOrbit(orb.yaw, orb.pitch, orb.zoom);
      }
      // holding the pointer pauses auto-recentre; letting go starts the timer
      this.camRig.lookHeld = this.input.orbitDragging;
      if (this.input.orbitDragging) this.camRig.orbitIdle = 0;
      else if (this.camRig.mode === 'free') this.camRig.orbitIdle += dt;
      this.camRig.addShake(this.shake);
      this.camRig.update(dt, {
        pos: car.pos, forward: car.forward(), speed: car.speed,
        boosting: car.boostAmount, drifting: car.drifting, offTrack: car.offTrack, yaw: car.yaw,
      }, this.photoMode || this.camMode === 'replay');
      this.fovNow = this.camRig.fovDegrees;
      this.camPos.copyFrom(this.camera.position);
      return;
    }
    // (fallback path kept for the very first frames before the rig exists)
    const fwd = car.forward();
    const speed01 = Math.min(1, Math.abs(car.speed) / CAR.maxSpeed);
    const targetFov = BABYLON.Scalar.Lerp(CAMERA.fov, CAMERA.fovMax, speed01) + this.car.boostAmount * NITRO.fovKick;
    this.fovNow = BABYLON.Scalar.Lerp(this.fovNow, targetFov, Math.min(1, dt * CAMERA.fovLerp));
    this.camera.fov = this.fovNow * (Math.PI / 180);
    const lookAt = car.pos.add(new BABYLON.Vector3(0, 1.05, 0));
    const dist = CAMERA.chaseDist + speed01 * CAMERA.speedPullBack;
    const target = car.pos.subtract(fwd.scale(dist)).add(new BABYLON.Vector3(0, CAMERA.chaseHeight, 0));
    this.camPos = BABYLON.Vector3.Lerp(this.camPos, target, 1 - Math.exp(-CAMERA.lerp * dt));
    this.camera.position.copyFrom(this.camPos);
    this.camera.setTarget(lookAt);
  }

  /** showroom camera: slow orbit around the parked car, drag to look */
  private updateMenuCamera(dt: number) {
    const car = this.car;
    // the player can drag to spin around the car and use the wheel to zoom
    const orb = this.input.takeOrbit();
    if (Math.abs(orb.yaw) > 0 || Math.abs(orb.pitch) > 0 || Math.abs(orb.zoom) > 0) {
      this.uiOrbitYaw += orb.yaw;
      this.uiOrbitPitch = Math.max(0.02, Math.min(0.85, this.uiOrbitPitch + orb.pitch));
      const near = this.car.length * 1.05, far = this.car.length * 3.1;
      this.uiOrbitDist = Math.max(near, Math.min(far, this.uiOrbitDist + orb.zoom));
      this.uiOrbitIdle = 0;
    } else {
      this.uiOrbitIdle += dt;
    }
    // gentle turntable when idle
    if (this.uiOrbitIdle > 3) this.uiOrbitYaw += 0.11 * dt;
    const cy = Math.cos(this.uiOrbitPitch);
    const dist = this.uiOrbitDist;
    const want = new BABYLON.Vector3(
      car.pos.x + Math.sin(this.uiOrbitYaw) * dist * cy,
      0.9 + Math.sin(this.uiOrbitPitch) * dist,
      car.pos.z + Math.cos(this.uiOrbitYaw) * dist * cy,
    );
    this.camPos = BABYLON.Vector3.Lerp(this.camPos, want, 1 - Math.exp(-6 * dt));
    this.camera.position.copyFrom(this.camPos);
    this.camera.setTarget(new BABYLON.Vector3(car.pos.x, 0.82, car.pos.z));
    this.camera.fov = (46 * Math.PI) / 180;
  }

  dispose() {
    this.disposed = true;
    this.input.dispose();
    this.engine.dispose();
  }
}
