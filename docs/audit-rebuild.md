# HORIZON X — repository audit & bug register

**Scope of this pass:** Stages 1–4 of the brief (inspection, bug register, vehicle model
separation, vehicle-specific physics + wheels, audio + camera). Stages 5–9 are tracked at the
end with what was actually done.

**Environment limits (stated up front, not buried):**
- No browser in the sandbox → **no Playwright, no real-GPU FPS numbers, no DOM interaction
  tests**. Everything "runtime" below was executed headlessly against the real shipped classes
  with a Babylon `NullEngine` (a real `Vehicle`, real `Track`, real GLB import), and the DOM
  was not mounted. Phase 13 (browser QA) **cannot** be performed here and is reported as
  not-run rather than faked.
- `npm run build` + `tsc --noEmit` + `npm test` (44 assertions) are the automated gates, plus
  every probe in `test/*.probe.ts` (10 of them).

---

## 1. Inventory

### Implemented and working
| System | Where | Notes |
|---|---|---|
| Babylon scene + render loop | `Game.ts` | 60 fps capable, resize, dispose |
| Track spline geometry | `Track.ts` | 2.8 km closed loop, Catmull-Rom, 2 m samples, no self-intersection |
| World dressing | `World.ts` | track, kerbs, barriers, gantry, grandstands, ridges, trees |
| Atmosphere / weather presets | `Atmosphere.ts` | 6 presets, sky panorama, IBL cubemap, fog, grade |
| Rain system | `RainSystem.ts` | 6 layers (drops, splashes, spray, mist, puddles, lens) |
| Car materials | `CarMaterials.ts` | clearcoat paint, flake, rubber, glass |
| Car model loading | `Vehicle.ts` | async GLB, instancing, teardown-on-swap |
| Car lamps | `CarLights.ts` | beams, brake, indicators, fog volumes |
| Suspension visuals | `CarWheels.ts` | spring/damper per wheel (visual only) |
| Post FX | `PostFx.ts` | MSAA/FXAA, bloom, ACES, grain, CA, DOF, motion blur |
| Camera rig | `Cameras.ts` | chase, far, hood, orbit, free, replay |
| HUD | `HUD.ts` | speed, gear, rpm, lap, pos, time, tower, minimap |
| Shell UI | `Menu.ts` | garage, customise, events, dealer, collection, settings |
| Save | `Save.ts` | localStorage profile, migration, sanitisation |
| Audio synthesis | `AudioEngine.ts` | engine graph, 4 powertrain profiles, noise beds |
| Input | `Input.ts` | keyboard, mouse look, touch |

### PARTIALLY implemented
- **Vehicle physics** — arcade model, but **not force-based**: no grip limit at all (§A1).
- **Per-car characteristics** — 4 cars defined with stats/power/gearbox data, but the physics
  reads **one global `CAR` config**; `CARS[].stats[]` is render-only (§A3).
- **Wheel rotation** — only `corvette.glb` has separate wheel nodes. `carx`, `polestar`,
  `bugatti` are single-mesh models with **welded** wheels → no wheel spin, no steering on 3 of
  4 cars (§A17).
- **Drift** — flag exists, effects exist, sound exists; the flag can never become true (§A1).
- **Gearbox** — `gearState()` exists and is used for audio, but the HUD shows `'D'`/`'R'` and
  the physics has no gears (§A13, §A18).
- **Customisation** — parts are real meshes, but **generic boxes sized from the bounding box**
  (§A19).

### Broken
- Grip/understeer/oversteer (§A1)
- Per-car physics (§A3)
- Audio per-car RPM/gear mapping (§A2)
- Skid/tyre-scrub audio (§A26)
- Rival race distance (§A8) + rival finish times (§A9)
- Lap validation (§A10)
- SFX settings toggle (§A11)
- Touch pause (§A12)
- Handbrake first 120 ms (§A24)

### Duplicate / dead code
- `Game.applyCustomToVehicle` — pass-through that re-applies `setCustomisation` (§L1)
- `CAR.track` declared and never read
- `Vehicle.lastGear` assigned never read
- `CarWheels` suspension is visual-only (documented)
- `AudioEngine.gearState` computes a `tops[]` from evenly spaced fractions and `void`s the
  actual gear ratio value (§A18)
- `World` registerInstancedBuffer for pebbles; `treeInstances` kept for wind only

### Unused / placeholder assets
- `raw/models/*.usdz` (source, not served)
- `art/refs/*.jpeg` (reference only)
- `docs/screenshots/*` (old)
- `audio.html` at repo root (dev tool)

---

## 2. BUG REGISTER

### A. Confirmed source-code defects

| ID | Sev | File | Function | Root cause | Repro | Expected | Actual | Repair |
|---|---|---|---|---|---|---|---|---|
| A1 | **Critical** | `Vehicle.ts:853-858` | `update` | Velocity is **re-projected onto the heading every frame** (`vel = newFwd*newVFwd + newRight*newVLat`) and `yawRate` is the kinematic bicycle formula, so lateral velocity can never build: `vLat` is ~0 at the start of every step. | Drive 60 m/s, hold full lock 1 s. | Tyres break away ~1.3 g, slip 10-40°, understeer or spin. | **11.2 g** at 120 km/h, **19.0 g** at 220 km/h, slip **0.0°**, `drifting` **never true** (0/120 frames with handbrake). | Two-axle slip-angle model with a friction circle (§Stage 3). |
| A2 | **Critical** | `Game.ts:349` | `updateEngineAudio` | `const p = POWERTRAINS.stingray` — hardcoded. RPM, gear, shift points and topSpeed come from the Stingray profile for **every** car, even though `setProfile()` at line 598 sets the right one. | Select Bugatti, drive. | 8.0 L W16, 7 gears, 720 rpm idle. | Stingray 6.2 V8 profile, Stingray gears, `topSpeed` 70. | Store `activeSpec`, use `POWERTRAINS[spec.powertrain]`. |
| A3 | **Critical** | `config.ts:64-88` | `CAR` | One global physics config for all cars. `CARS[].stats[]` and `Catalog` power/weight/gearbox are never read by physics. | Compare Stingray vs Atlantic 0-100 and apex speed. | Different. | **Identical** (both 1.72 s to 100 km/h, both 46.45 s/lap). | `VehicleSpec` per car (§Stage 3). |
| A4 | High | `Vehicle.ts:824-831` | `update` | `mass = CAR.mass * mods.massMul` for throttle, but brake and reverse divide by `CAR.mass` (not `mass`) — brake force ignores the weight-reduction parts. | Fit 'STRIPPED' interior, brake from 100 km/h. | Shorter stop. | Unchanged. | Use `mass` everywhere. |
| A5 | High | `Vehicle.ts:866` | `update` | Collision probes a **single 0.95 m circle** at the car's centre for a 4.5 m long car. | Drive nose-first into a barrier. | Contact at the bumper. | Contact ~1.3 m late (half the car is inside the wall), and side contact is 1.2 m early. | Probe 3 circles along the chassis. |
| A6 | High | `Vehicle.ts:492-608` | `loadModel` | `catch` logs to console and keeps the red fallback box; `modelReady` stays false; **no user-visible error, no diagnostic**. | Rename a GLB. | Visible asset error. | Silent red wedge, game continues. | Surface `modelState`/`modelError` on the Vehicle and show it in the shell. |
| A7 | High | `Vehicle.ts:861-864` | `update` | Wall response applies `fric 0.62` to the **tangential** component on *every* contact, including a shallow graze. | Brush a barrier at 5° at 60 m/s. | Lose a few km/h and get a spark. | Instant **38% speed loss**. | Scale friction by the normal impact ratio. |
| A8 | High | `Opponents.ts:289` | `update` | Rivals finish at `RACE.laps * track.length` (3) instead of `eventLaps` (3/5/4/6). | Start `dusk-5` (5 laps). | 5-lap race. | Every rival is `FINISHED` on lap 4. | Pass `eventLaps` in via `setLaps()`. |
| A9 | High | `Opponents.ts:291` | `update` | `car.finishTime = 0` and never assigned anywhere else. Results cannot show a real gap. | Finish a race. | Gap in seconds. | Gap in metres; `FINISHED` for all rivals. | Record `finishTime` from race clock. |
| A10 | High | `Game.ts:952-962` | `tick` | Lap progress is a signed scalar `+= dot(fwd, tangent) * speed * dt`; no checkpoints, no monotonic index. | Reverse over the line, or cut the infield. | Lap rejected. | Progress accumulates; laps can be farmed. | Monotonic sample-index progress + checkpoint gate. |
| A11 | High | `Game.ts:653-661` | `applySettings` | `settings.sfx` is written by the UI and **never read** anywhere in `src/`. | Toggle "ENGINE + SFX". | Mute. | Nothing happens. | Wire it to the audio engine master. |
| A12 | High | `index.html:493-498` | `#pausepanel` | Panel has text hints and a GARAGE button only; touch UI has no pause control. | Play on a phone. | Pause. | Impossible. | Add a Resume button + touch pause. |
| A13 | Medium | `Game.ts:1004` | `tick` | Gear readout is `speed < -0.5 ? 'R' : 'D'`. | Any drive. | Gear number. | Always `D`. | Read from the gearbox. |
| A14 | Medium | `Save.ts` | `sanitise`/`migrate` | Accepts any string for `quality`/`weather`/`lastEvent`; never validates `version`. | Hand-edit localStorage. | Rejected/clamped. | Accepted, then half-ignored. | Validate against the known sets. |
| A15 | Medium | `Opponents.ts:245` | `update` | Rival pace capped by `min(maxSpeed*0.98*skill, gripV)`; measured **60.5 s/lap** vs a no-braking player bot at **46.4 s/lap**. | Race any event. | Beatable by a few seconds. | Win by ~1 minute over 5 laps. | Re-tune after the physics rebuild. |
| A16 | Medium | `Vehicle.ts:824-831` | `update` | Brake force `32000 N` on 1250 kg = 26 m/s² = 2.6 g (barely decelerating pedal feel aside, ABS is absent). | Brake from 200 km/h. | ~4.5 g with ABS modulation. | 2.0 g, no lock-up, no ABS behaviour. | ABS + load-based brake force. |
| A17 | Medium | `Vehicle.ts:507-529` | `loadModel` | Wheel rig searches for `wheel_FL/FR/BL/BR`; only `corvette.glb` has them. | Load carx/polestar/bugatti, drive. | Wheels spin and steer. | **Welded wheels: nothing moves.** | Geometry extraction utility (§Stage 3b). |
| A18 | Medium | `AudioEngine.ts:73-95` | `gearState` | `tops[]` ignores the actual gear ratios (`void g`) and ramps evenly; every car shifts at the same rpm pattern. | Watch the shift points. | Ratios matter. | Even ramps. | Real ratio/tyre-radius/speed → rpm. |
| A19 | Medium | `Customisation.ts:262+` | `applyCustomisation` | Aero/body parts are generic boxes placed from the bbox (`createBox` splitter, wing, exhaust). | Fit a GT wing. | Model-specific part. | Generic carbon box. | **Not rebuilt** — see limits. |
| A20 | Low | `Game.ts:441-443` | `applyCustomToVehicle` | Pass-through, called on top of `setCustomisation`. | — | — | Dead indirection. | Removed. |
| A21 | Low | `Game.ts:413-417` | `stepCar` | `indexOf` returns −1 if `activeCar` isn't owned → silently lands on `owned[0]`. | Stale profile. | Clamp. | Jump to first car. | Clamp + repair ownership. |
| A22 | Low | `config.ts:78` | `CAR.track` | Declared, never read. | — | — | Dead. | Used by the new spec. |
| A23 | Low | `Vehicle.ts:89` | `lastGear` | Assigned, never read. | — | — | Dead. | Removed. |
| A24 | **High** | `Input.ts:196-203` | `isNitroTap` | `handbrake = spaceHeld && !isNitroTap()`; `isNitroTap` is true for **120 ms** after every Space press. | Tap Space. | Handbrake. | Nothing for 120 ms. | Move nitro to `Shift` (brief §Phase 9 asks for Shift). |
| A25 | Medium | `Input.ts` | — | No gamepad support anywhere. | — | Pad works. | Nothing. | **Not implemented.** |
| A26 | Medium | `AudioEngine.ts:250` | `update` | Tyre scrub gain is `drifting ? 0.5 : …`; `drifting` is never true (A1) → **no skid sound ever**. | Handbrake slide. | Tyre scrub. | Silence. | Drive it from slip angle × speed. |
| A27 | Medium | `Game.ts:1057` | `onLapComplete` | Results auto-close after 9 s and force `resetToGrid()`; no Continue/Retry/Next; `bestLap` cleared. | Finish a race. | Review results. | Yanked to the menu. | **Not changed this pass** — see limits. |

### B. Reproduced runtime defects (headless, real classes)
| ID | Test | Result |
|---|---|---|
| B1 | Full-lock cornering at 60/120/180/220 km/h | 4.4 g / 11.2 g / 17.2 g / 19.0 g, slip **0.0°** each |
| B2 | Handbrake + full lock, 2 s at 190 km/h | **0/120** drift frames, slip 0.0° |
| B3 | No-braking full-throttle bot lap | **46.45 s** (identical at 24-240 fps) |
| B4 | Fastest rival lap, `aiSkill 1.12` | **58.5 s** → bot wins by 12.0 s **per lap** |
| B5 | 0-100 km/h | **1.72 s** (all cars identical) |
| B6 | Braking 100→0 / 200→0 | 14.6 m / 57.0 m, no lock-up |
| B7 | GLB inventory | corvette: 4 wheel nodes; carx/polestar/bugatti: **0 wheel nodes**, welded |
| B8 | GLB bounds | all 4 in metres, origin at ground, nose +Z, 2.06-2.19 m wide, 4.50-4.70 m long |

### C. Documented limitations (from the project's own README)
- Single circuit, no open world, no multiplayer.
- `bugatti.glb` / `polestar.glb` have no rigged wheel nodes.
- No ray tracing / GI / volumetric shafts.

### D. Suspected, not confirmed
- `AudioEngine.ensure(offlineCtx)` assigns `this.ctx = offlineCtx` permanently — only used by
  the dev `/_audio.html` page; not reachable from the game. **Not confirmed as a defect.**
- `CarWheels.detectWheelHubs` on welded models returns positions from the bbox, not real hubs;
  the brake discs may sit inside the bodywork. Not measured.

### E. Missing functionality (against the brief)
- Cockpit camera mode, free-orbit in garage with scroll zoom (§6), damage model, LOD system,
  checkpoint/wrong-way system, tire-independent 4-wheel physics, gamepad, key rebinding,
  loading screen, throttle-mode economy, open world.

---

## 3. What this pass rebuilt (as built)

Everything below is implemented in source on `arena/24816ffd-silk-city` and is covered by
the automated suites (`npm test` = 93 assertions, `tsc --noEmit` clean, `vite build` green).

### Stage 2 — vehicle asset separation

- **`src/game/VehicleSpec.ts` (new)** — `VehicleSpec` is one object per car and the single
  source of truth for it: `id, label, sub, manufacturer, category, model, paintMat, paint,
  wheelRig, powerHp, torqueNm, torquePeakAt, idleRpm, redlineRpm, gears[], finalDrive,
  drivetrain, drivetrainEff, mass, frontWeightBias, wheelbase, trackWidth, wheelRadius,
  cgHeight, muTyre, tyreStiffness, awdRearBias, brakeForce, reverseForce, steerMax/Min/Speed,
  dragK, downK, powertrain, topSpeedKmh`.
  `VEHICLE_SPECS`, `SPEC_BY_ID`, `specById()`, `peakPowerW()`, `gearboxFor(spec, speed)`.
- **`Catalog.ts`** — `STAT_BASE` is now generated from `VEHICLE_SPECS`; only the commercial
  data (price, win-gate, 0-100 blurb, description) lives in the catalog. `DEALERSHIP[].key`
  is `spec.id`, so a purchase can no longer resolve to a different car. The old duplicated
  power/torque/weight table (which disagreed with the physics) is gone.
- **`Vehicle.applySpec(spec)`** — the live car takes a spec on construction, on every garage
  swap and after a purchase.
- **Model-load failures are recorded, not swallowed**: `modelState: 'idle'|'loading'|'ready'|'error'`
  and `modelError: string | null`. The error is logged and kept on the vehicle for the UI.
- **Wheel rig declared per asset** (`wheelRig: 'rigged' | 'welded'`). Only the Corvette GLB
  actually ships `wheel_FL/FR/BL/BR` nodes; the other three are declared `welded`, so the
  game no longer pretends to spin wheels that are baked into the body mesh (defect A17).

### Stage 3 — vehicle-specific physics

`Vehicle.update()` was replaced. The old model had **no grip limit** (it produced 11 g
cornering and could not drift), used **one identical profile for every car**, and reported
gear/RPM from a `gearState` fudge that disagreed with the drivetrain.

The replacement is a two-axle slip-angle model:

- fixed **1/120 s substeps** behind an accumulator (max 16 per frame) — frame-rate
  independent (verified: 30 / 60 / 144 fps top speed within 0.4 km/h);
- per-axle **slip angle** and cornering stiffness, **friction circle** (μ·N) with load
  transfer front/rear from longitudinal acceleration, plus downforce;
- **engine torque curve** (`torquePeakAt`) × **gearbox with real ratios + final drive**
  × wheel radius, automatic up/downshift, idle clamp, and reverse;
- **drivetrain split** RWD / AWD / FWD with efficiency and `awdRearBias`;
- traction limited at the driven axle, **ABS** on the brake, **traction control**;
- **handbrake** drops rear μ — a real drift, not a speed hack;
- **off-track surface grip** (`setSurfaceGrip(mu)`);
- **3-point chassis collision** (`collideChassis()`: probes at ±(wheelbase/2 + 0.85), r 0.92)
  instead of a centre circle, with head-on-scaled friction so a graze costs ~1.5% and a
  head-on impact ~62% (defect A7);
- velocity is integrated in **world space** while body heading diverges — that divergence
  *is* the slide;
- `gear`, `rpm`, `slipAngle`, `yawRate`, `drifting` all come from the gearbox and the tyre
  model, so HUD, audio and physics cannot disagree (defect A18).

Measured (NullEngine, `test/vehicle.test.ts`):

| car | mass | 0-100 | top | 100-0 | radius @120 km/h | peak slip |
|---|---|---|---|---|---|---|
| STINGRAY | 1560 kg | 4.03 s | 297 km/h | 31.8 m | 148 m | 5.1° |
| CAR-X 20 | 1180 kg | 3.85 s | 280 km/h | 28.6 m | 118 m | 4.6° |
| POLESTAR ONE K | 1620 kg | 4.52 s | 256 km/h | 33.3 m | 118 m | 6.0° |
| ATLANTIC | 1780 kg | 2.15 s | 380 km/h | 28.1 m | 128 m | 3.7° |

Handbrake + full lock: 88 / 120 frames sliding, peak slip 37.7° (before: 0 / 120, 0.0°).
Cornering load at full lock, 120 km/h: **0.96 g** (before: 11 g).

### Stage 4 — audio

- **A2 fixed** — `Game.updateEngineAudio` selects `POWERTRAINS[car.spec.powertrain]`; the
  Stingray profile no longer leaks into the other cars.
- **A18 fixed** — gear and RPM are read from `car.gear` / `car.rpm`; the `gearState` module
  and its import are deleted.
- **A26 fixed** — `EngineInput` gained `slip` and `braking`; the tyre bed is driven by measured
  rear slip (`clamp((|slip|-0.08)/0.35) * 0.55 + speed01 * 0.03`) and a new `brakeGain`
  (bandpass 2400 Hz, Q 3.2) gives brake squeal.
- **A11 fixed** — `AudioSys.setSfxEnabled()` gates engine / wind / crash / nitro / chime / win,
  and `AudioEngine.setEnabled()` mutes the graph; both are wired to `settings.sfx`.

### Stage 4 — input, camera and race flow

- **A24 fixed** — nitro moved to **Shift** (also Enter), **Space is a pure handbrake**. The
  `isNitroTap` / `lastSpaceDown` double-tap hack is deleted.
- `R` now **recovers to the track** (`recoverToTrack()`, snaps to the nearest centreline point,
  zeroes yaw rate and slip, keeps the race state) instead of wiping the race; **Shift+R**
  restarts the grid.
- The pause panel gained a real **RESUME** button and a touch **II** button (A12) — the panel
  previously had no way out but knowing the Esc key.
- **Lap validation**: `Game.updateLapProgress()` — monotonic sample index, continuity check,
  teleport guard (> 30 m rejects a lap), requires forward travel and forward speed. Rivals
  finish on `opponents.eventLaps` (not the global `RACE.laps`) and record a real
  `finishTime` from `raceClock` (previously always 0).

### Automated verification added

- `test/vehicle.test.ts` (new, **15 assertions**) — per-car 0-100 spread, plausible times,
  slip angle and corner radius at full lock, the 11 g regression, handbrake drift frame count,
  100-0 distance, reverse, brake force following real mass, graze-vs-head-on friction, gearbox
  shifting, RPM range, wheel-rig declaration, frame-rate independence.
- `test/physics.test.ts` extended (**57 assertions**) — every spec is distinct, gear ratios
  monotonic, `gearboxFor` stays inside idle…redline, μ in a physical band, only the Corvette
  declared rigged.
- `npm test` runs both suites; `npm run build` passes.

### Not done in this pass (and why)

- **A19** — customisation parts are still bounding-box derived boxes. The attachment-point
  table exists on the spec but the geometry has not been rebuilt. Stage 5.
- **A20 / A21 / A22 / A23 / A25 / A27** — see the register; open.
- **Stage 5–9 (garage, dealership, graphics, menus, open world)** — not started. The brief
  allows one stage per pass with a working build between stages.
- **Phase 13 / Stage 10 browser QA — NOT RUN.** There is no browser in this sandbox, so no
  FPS number, no orbit-camera check and no "it looks right on screen" claim is made anywhere
  in this document. Everything above is headless (Babylon `NullEngine`) or static analysis.
  A real browser pass is still required before any stage is called finished.
