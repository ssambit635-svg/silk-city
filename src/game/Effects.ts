import * as BABYLON from '@babylonjs/core';

/*
 * Particle effects: tyre smoke while drifting, blue nitro flame trail, and
 * orange sparks when the car scrapes a barrier. All textures are procedural so
 * there are no external assets and the systems stay cheap (one system each).
 */

function softDotTexture(scene: BABYLON.Scene): BABYLON.DynamicTexture {
  const tex = new BABYLON.DynamicTexture('fxDot', { width: 128, height: 128 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.65)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  tex.update();
  tex.hasAlpha = true;
  return tex;
}

function sparkTexture(scene: BABYLON.Scene): BABYLON.DynamicTexture {
  const tex = new BABYLON.DynamicTexture('fxSpark', { width: 64, height: 64 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,230,1)');
  g.addColorStop(0.3, 'rgba(255,190,80,0.9)');
  g.addColorStop(1, 'rgba(255,120,20,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  tex.update();
  tex.hasAlpha = true;
  return tex;
}

export class Effects {
  private scene: BABYLON.Scene;
  private smoke: BABYLON.ParticleSystem;
  private nitro: BABYLON.ParticleSystem;
  private sparks: BABYLON.ParticleSystem;
  private smokeEmit: BABYLON.Vector3 = new BABYLON.Vector3();
  private nitroEmit: BABYLON.Vector3 = new BABYLON.Vector3();
  private sparkEmit: BABYLON.Vector3 = new BABYLON.Vector3();

  constructor(scene: BABYLON.Scene) {
    this.scene = scene;
    const dot = softDotTexture(scene);
    const spark = sparkTexture(scene);

    // ---- tyre smoke --------------------------------------------------------
    const smoke = new BABYLON.ParticleSystem('tyreSmoke', 420, scene);
    smoke.particleTexture = dot;
    smoke.emitter = this.smokeEmit;
    smoke.minEmitBox = new BABYLON.Vector3(-0.9, 0.05, -1.2);
    smoke.maxEmitBox = new BABYLON.Vector3(0.9, 0.25, 1.2);
    smoke.color1 = new BABYLON.Color4(0.85, 0.84, 0.82, 0.42);
    smoke.color2 = new BABYLON.Color4(0.68, 0.66, 0.64, 0.35);
    smoke.colorDead = new BABYLON.Color4(0.5, 0.5, 0.5, 0);
    smoke.minSize = 1.1;
    smoke.maxSize = 2.8;
    smoke.minLifeTime = 0.7;
    smoke.maxLifeTime = 1.9;
    smoke.emitRate = 0;
    smoke.blendMode = BABYLON.ParticleSystem.BLENDMODE_STANDARD;
    smoke.gravity = new BABYLON.Vector3(0, 1.1, 0);
    smoke.direction1 = new BABYLON.Vector3(-1.2, 1.0, -1.2);
    smoke.direction2 = new BABYLON.Vector3(1.2, 2.1, 1.2);
    smoke.minAngularSpeed = -1.2;
    smoke.maxAngularSpeed = 1.2;
    smoke.minEmitPower = 1.0;
    smoke.maxEmitPower = 3.0;
    smoke.updateSpeed = 0.012;
    smoke.addSizeGradient(0, 0.6);
    smoke.addSizeGradient(1, 1.6);
    smoke.start();
    this.smoke = smoke;

    // ---- nitro flame trail -------------------------------------------------
    const nitro = new BABYLON.ParticleSystem('nitroTrail', 360, scene);
    nitro.particleTexture = dot;
    nitro.emitter = this.nitroEmit;
    nitro.minEmitBox = new BABYLON.Vector3(-0.35, 0.28, -0.1);
    nitro.maxEmitBox = new BABYLON.Vector3(0.35, 0.42, 0.1);
    nitro.color1 = new BABYLON.Color4(0.55, 0.85, 1.0, 0.95);
    nitro.color2 = new BABYLON.Color4(0.25, 0.5, 1.0, 0.85);
    nitro.colorDead = new BABYLON.Color4(0.4, 0.1, 0.9, 0);
    nitro.minSize = 0.45;
    nitro.maxSize = 1.35;
    nitro.minLifeTime = 0.22;
    nitro.maxLifeTime = 0.6;
    nitro.emitRate = 0;
    nitro.blendMode = BABYLON.ParticleSystem.BLENDMODE_ADD;
    nitro.gravity = new BABYLON.Vector3(0, 0.6, 0);
    nitro.direction1 = new BABYLON.Vector3(-0.5, 0.2, -5.5);
    nitro.direction2 = new BABYLON.Vector3(0.5, 0.8, -9.5);
    nitro.minEmitPower = 1;
    nitro.maxEmitPower = 1.4;
    nitro.addSizeGradient(0, 1.1);
    nitro.addSizeGradient(1, 0.15);
    nitro.addColorGradient(0, new BABYLON.Color4(0.7, 0.92, 1, 0.95));
    nitro.addColorGradient(0.5, new BABYLON.Color4(0.3, 0.55, 1, 0.7));
    nitro.addColorGradient(1, new BABYLON.Color4(0.35, 0.1, 0.9, 0));
    nitro.start();
    this.nitro = nitro;

    // ---- barrier sparks ----------------------------------------------------
    const sparks = new BABYLON.ParticleSystem('wallSparks', 260, scene);
    sparks.particleTexture = spark;
    sparks.emitter = this.sparkEmit;
    sparks.minEmitBox = new BABYLON.Vector3(-0.5, 0.15, -0.5);
    sparks.maxEmitBox = new BABYLON.Vector3(0.5, 0.7, 0.5);
    sparks.color1 = new BABYLON.Color4(1.0, 0.78, 0.35, 1);
    sparks.color2 = new BABYLON.Color4(1.0, 0.45, 0.15, 1);
    sparks.colorDead = new BABYLON.Color4(0.4, 0.1, 0.02, 0);
    sparks.minSize = 0.12;
    sparks.maxSize = 0.45;
    sparks.minLifeTime = 0.18;
    sparks.maxLifeTime = 0.55;
    sparks.emitRate = 0;
    sparks.blendMode = BABYLON.ParticleSystem.BLENDMODE_ADD;
    sparks.gravity = new BABYLON.Vector3(0, -9.5, 0);
    sparks.direction1 = new BABYLON.Vector3(-3.2, 1.5, -3.2);
    sparks.direction2 = new BABYLON.Vector3(3.2, 4.2, 3.2);
    sparks.minEmitPower = 1.2;
    sparks.maxEmitPower = 3.2;
    sparks.updateSpeed = 0.016;
    sparks.start();
    this.sparks = sparks;
  }

  /** call every frame with the player's state */
  update(dt: number, car: {
    pos: BABYLON.Vector3;
    forward: BABYLON.Vector3;
    speed: number;
    drifting: boolean;
    offTrack: boolean;
    boostAmount: number;
    lastCrash: { hit: boolean; impact: number; nx: number; nz: number };
  }) {
    const spd = Math.abs(car.speed);
    const fwd = car.forward;

    // tyre smoke: drifting hard, or powering away from a stop
    const driftAmount = car.drifting ? 1 : 0;
    const launchSmoke = spd < 14 && spd > 2 ? 0.35 : 0;
    const smokeRate = (driftAmount * 140 + launchSmoke * 60) * (car.offTrack ? 1.3 : 1);
    this.smoke.emitRate = smokeRate;
    this.smokeEmit.set(
      car.pos.x - fwd.x * 1.35,
      0.12,
      car.pos.z - fwd.z * 1.35,
    );

    // nitro: twin exhaust plume behind the car
    const boost = car.boostAmount;
    this.nitro.emitRate = boost > 0.05 ? 320 * boost : 0;
    this.nitroEmit.set(
      car.pos.x - fwd.x * 2.25,
      0.42,
      car.pos.z - fwd.z * 2.25,
    );
    // point the plume backwards along the car's heading
    const bx = -fwd.x * 6;
    const bz = -fwd.z * 6;
    this.nitro.direction1.set(bx - 0.5, 0.2, bz - 0.5);
    this.nitro.direction2.set(bx + 0.5, 0.9, bz + 0.5);

    // sparks: each wall hit throws a quick burst
    if (car.lastCrash.hit && car.lastCrash.impact > 2.5) {
      this.sparkEmit.set(
        car.pos.x - car.lastCrash.nx * 0.9,
        0.5,
        car.pos.z - car.lastCrash.nz * 0.9,
      );
      this.sparks.manualEmitCount = Math.min(90, Math.round(12 + car.lastCrash.impact * 3.5));
    } else if (this.sparks.manualEmitCount === 0) {
      this.sparks.emitRate = 0;
    }
    void dt;
    void this.scene;
  }

  /** stop everything when the player resets */
  reset() {
    this.smoke.reset();
    this.nitro.reset();
    this.sparks.reset();
    this.smoke.emitRate = 0;
    this.nitro.emitRate = 0;
    this.sparks.emitRate = 0;
    this.sparks.manualEmitCount = 0;
  }
}
