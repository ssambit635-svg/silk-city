import * as BABYLON from '@babylonjs/core';
import { CAMERA, RACE, TRACK, CAR, NITRO, FEEL, RIVALS, CARS } from './config';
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
import { AudioEngine, POWERTRAINS, gearState } from './AudioEngine';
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
  private lastLapTime = 0;
  private bestLap = 0;
  private finished = false;
  private intro = 0;
  private towerEl: HTMLElement;
  private ssao: BABYLON.SSAO2RenderingPipeline | null = null;
  private fpsSamples = 0;
  private fpsAccum = 0;
  private qualityDropped = false;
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

  constructor(canvas: HTMLCanvasElement) {
    this.engine = new BABYLON.Engine(canvas, true, { stencil: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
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

    // Phase 4: cinematic post stack (motion blur, DOF, grain, CA, presets)
    try {
      this.postFx = new PostFx({ scene: this.scene, camera: this.camera, pipeline, shadowGen: sg0 }, this.quality);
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

    this.car = new Vehicle(this.scene);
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
    this.input.onReset = () => this.resetToGrid();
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
    window.addEventListener('resize', () => this.engine.resize());

    // ---- performance ------------------------------------------------------
    // Nothing on screen uses hover picking, and once the world + cars are
    // built almost every material is static. Blocking the dirty checks keeps
    // the per-frame CPU cost of 400+ materials down; we unblock around weather
    // switches (freezeMaterials(false)) so presets can still change them.
    this.scene.skipPointerMovePicking = true;
    this.scene.blockMaterialDirtyMechanism = false;
    this.engine.setHardwareScalingLevel(1);
  }

  /** per-car engine synthesis: rpm, gear shifts, induction, tyres, wind */
  private updateEngineAudio(dt: number, drive: { throttle: number; brake: number; steer: number; handbrake: boolean }) {
    const p = POWERTRAINS.stingray;
    const gs = gearState(p, this.car.speed);
    const rpmNow = Math.max(0.08, Math.min(1, Math.max(gs.rpm, this.car.rpm)));
    if (gs.gear !== this.audioGear) {
      this.engineAudio.shift(gs.gear > this.audioGear);
      this.audioGear = gs.gear;
    }
    this.engineAudio.update(dt, {
      rpm: rpmNow,
      speed01: Math.min(1, Math.abs(this.car.speed) / p.topSpeed),
      throttle: drive.throttle,
      gear: gs.gear,
      boosting: this.car.boosting,
      drifting: this.car.drifting,
      offTrack: this.car.offTrack,
      speed: this.car.speed,
    });
  }

  /**
   * Ambient occlusion is muted for the few frames of an environment-map swap by
   * detaching/attaching the camera — never by disposing the pipeline (see the
   * note in the constructor).
   */
  private syncSsao() {
    const ssao = this.ssao;
    if (!ssao) return;
    const want = !(this.atmo?.ssaoPaused ?? false);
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
  }

  private resetToGrid() {
    this.camRig?.snap();
    this.placePlayerOnGrid();
    this.playerDist = 0;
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
    try {
      const lt = this.store.data.settings.weather;
      void lt;
    } catch { /* ignore */ }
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
    this.engineAudio.setProfile(POWERTRAINS[c.powertrain]);
    this.car.custom = { ...custom };
    if (this.car.carModel !== c.model) {
      this.car.setModel(c.model, (custom.paint ?? c.paint) as never, c.paintMat);
    } else {
      this.car.carPaint = (custom.paint ?? c.paint) as never;
      this.car.setCustomisation(custom);
    }
    this.applyCustomToVehicle(custom);
  }

  /** customisation + physics modifiers, applied to whichever car is loaded */
  private applyCustomToVehicle(custom: Customisation) {
    this.car.setCustomisation(custom);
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
      this.postFx?.applyQuality(this.quality);
    }
    if (st.weather in WEATHER) this.setWeather(st.weather as WeatherKey);
    this.audio.setMusicEnabled?.(st.music);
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
    this.atmo?.refresh();
    this.syncBodyMode();
    document.body.classList.remove('menu');
    this.postFx?.setDof(false);
    // event weather + rival strength
    if (ev.weather in WEATHER) this.setWeather(ev.weather as WeatherKey);
    this.opponents.setSkill(ev.aiSkill);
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
    this.postFx?.applyQuality(this.quality);
    this.hud.message(`GRAPHICS: ${QUALITY[this.quality].label}`, 1.4);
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

    // adaptive quality: if the machine is struggling, shed the costliest effects
    if (!this.qualityDropped) {
      this.fpsAccum += dt;
      this.fpsSamples++;
      if (this.fpsAccum >= 2.5) {
        const fps = this.fpsSamples / this.fpsAccum;
        if (fps < 38) {
          this.qualityDropped = true;
          // Detach — do NOT dispose. Disposing an SSAO2 pipeline nulls its post
          // processes while the render effect still lists them, which makes
          // every following frame throw inside scene.render() after the clear
          // (the frame freezes on a flat field of the clear colour).
          try {
            this.scene.postProcessRenderPipelineManager
              .detachCamerasFromRenderPipeline('ssao', this.camera);
          } catch { /* ignore */ }
          this.ssaoAttached = false;
          this.ssao = null;
          this.scene.getEngine().setHardwareScalingLevel(1.25);
          console.warn(`[horizon-x] low fps (${fps.toFixed(0)}), quality lowered`);
        }
        this.fpsAccum = 0;
        this.fpsSamples = 0;
      }
    }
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

    // lap counting for the player
    if (canDrive) {
      // cumulative race distance along the racing line (monotonic -> no wrap bugs)
      const near = this.world.track.nearest(this.car.pos.x, this.car.pos.z);
      const cur = near.sample;
      const fwd = this.car.forward();
      const along = fwd.x * cur.tx + fwd.z * cur.tz;
      this.playerDist += along * this.car.speed * dt;
      while (this.playerDist >= (this.playerLaps + 1) * this.world.track.length) {
        this.onLapComplete();
      }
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
    this.world.followCar(this.car.pos);
    this.atmo?.update(dt, this.camera.position);

    // ---- Phase 4: cinematic post + environmental animation --------------
    const speed01 = Math.min(1, Math.abs(this.car.speed) / CAMERA.maxSpeedRef);
    this.postFx?.update(dt, speed01, this.car.boostAmount, this.photoMode || this.camMode === 'replay');
    this.sceneScenery?.update(dt, this.car.pos, this.car.speed);

    // ---- Phase 3: rain layers + car-specific audio ----------------------
    this.car.updateRain(dt);
    this.rainSys?.update(dt, this.car.pos, this.car.forward(), this.car.speed, {
      wet: 1, camPos: this.camera.position, camFwd: this.camera.getDirection(BABYLON.Axis.Z),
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
    const gear = this.car.speed < -0.5 ? 'R' : 'D';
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
