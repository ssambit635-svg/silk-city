> **Engineering log.** This file is the working technical notes kept while the game
> was built phase by phase. Some statements describe earlier states of the game
> (for example, the headlamp rig used to give every AI car two real spot lights;
> it no longer does). The authoritative top-level overview is [`../README.md`](../README.md).

# Horizon X — F1-style Circuit Racer

Browser 3D racing game built with **Babylon.js 7** and **custom vehicle physics**
(no Unity, no Unreal, no physics engine).

## What it is now

A flat, real **F1-style closed circuit** (2.825 km, 9 corners, kerbs, run-off,
barriers, grandstands, gantry, light poles, sunset sky, distant mountains).
Your car is the real **Corvette Stingray** model from the repo's Sketchfab
upload (`Corvette_Stingray.usdz`), converted to a game-ready GLB at
`public/models/corvette.glb` (4.3 MB, 147k tris, separate wheel nodes).
Five AI Corvettes race you for 3 laps.

There is **no procedural hill terrain any more** — the whole world is on one
flat plane at `y = 0`, so the car, kerbs, barriers and buildings can never
float or launch into the air.

## Atmosphere & lighting (Phase 2)

One weather preset drives sky, sun, fog, image-based lighting and colour grade together.
Cycle with **T** in game.

| Preset | Sun | Fog | Grade | Extras |
|---|---|---|---|---|
| `golden` | low warm key (0.29 elevation) | warm exponential haze | ACES, contrast 1.10, bloom 0.18 | long shadows, soft penumbra |
| `day` | high white key (3.4) | thin blue haze | neutral, bloom 0.10 | crisp short shadows |
| `overcast` | dim diffuse key | thick grey | low saturation, exposure +0.14 | flat wrap lighting |
| `rain` | weak cool key | very dense | desaturated, exposure 1.30 | 1700 drops/s, wet mirror asphalt, clear-coat water film |
| `winter` | low cold key | near-white dense | cool, low contrast | 620 flakes/s, frosted ground |

- **Sky** — a 2048×1024 equirectangular panorama is painted per preset (gradient, sun glow, layered clouds, horizon haze) and mapped on a camera-centred dome. The sun disc is placed from the preset's sun direction.
- **IBL** — the same panorama is converted with `PanoramaToCubeMapTools` into a 128² cubemap used as `scene.environmentTexture`, so PBR paint, chrome, glass and wet asphalt reflect the actual sky of the active preset.
- **Fog** — `FOGMODE_EXP2` with per-preset density and colour, plus matched `clearColor`.
- **Shadows** — 2048² filtered shadow map, penumbra blur and darkness tuned per preset.
- **Contact shadows** — a soft textured blob under every car grounds it independent of sun angle.
- **Grading** — ACES tone mapping, per-preset exposure/contrast/vignette/bloom, light edge sharpen.

Screenshots: `docs/screenshots/phase2-*.png` (golden hour, clear day, overcast, heavy rain, winter fog).

## Vehicle craft, rain and sound (Phase 3)

**Materials** (`CarMaterials.ts`) — the shipped GLB has 16 flat PBR materials and
no maps. Every one is re-authored at load: clear-coated metallic paint with a
procedural *flake* roughness map and a *scratch/swirl* clear-coat bump, tinted
dielectric glass, rubber with grain, machined alloy wheels, brushed brake
rotors, painted calipers, carbon-weave aero. All detail maps are generated on
a canvas — nothing is downloaded.

**Lamps** (`CarLights.ts`) — emissive lenses driven per frame plus two real
spot lights per car whose direction follows the car's yaw. Brake lamps ramp
3.6×, a brake-glow point light fires behind the car, indicators blink on hard
lock, reverse lamps light in reverse, hazards flash after a crash. Additive
"beam volume" cones fade in with fog density, so headlights *cut through* mist.

**Rain** (`RainSystem.ts`) — splashes where drops land, two tyre-spray plumes
thrown off the rear wheels (rate ∝ speed), a low road-mist sheet, animated
puddle ripple rings, and droplets that bead and slide across the camera lens.
The wet road gets a clear-coat water film and the car gets water on its glass
and paint (`CarRain.ts`).

**Audio** (`AudioEngine.ts`) — per-powertrain WebAudio synthesis: firing
frequency from rpm × cylinder count, exhaust resonance, gear-change cut,
turbo/supercharger whine, tyre scrub, road rumble, wind. Four distinct profiles:

| Profile | Engine | Redline | Induction |
|---|---|---|---|
| `stingray` | 6.2 L V8 cross-plane | 6800 | NA |
| `carx` | 2.0 L I4 | 7600 | turbo |
| `polestar` | 2.0 L I4 hybrid | 6000 | supercharged |
| `bugatti` | 8.0 L W16 | 6700 | quad-turbo |

Offline renders of each profile: `docs/audio/engine-*.wav`.
Live comparison page: `/audio.html`.

**Animation** (`CarWheels.ts`) — body roll, brake dive, power squat, per-wheel
suspension travel, steering, wheel spin and rotor heat glow, all on the visual
hierarchy so the physics is untouched.

## Cinematic presentation (Phase 4)

- **Cameras** (`Cameras.ts`) — chase / **free 360°** / far / hood / replay.
  Drag *anywhere* with the mouse or touch to orbit, wheel to zoom. Damped
  follow, speed FOV 62°→82°, nitro FOV kick, speed + surface shake, boom
  collision avoidance.
- **Post** (`PostFx.ts`) — clamped motion blur, depth of field in photo mode,
  film grain, chromatic aberration, MSAA/FXAA, ACES. Press **G** to cycle
  Cinematic → Ultra → High → Balanced.
- **Environment** (`Scenery.ts`) — wind-swayed trees, drifting cloud sprites,
  streetlights that switch on as the preset darkens, distant skyline, speed dust.
- **Garage** (`CarSelect.ts`) — pick between the four cars; each has its own
  powertrain and paint. `↑↓` select, `Enter` start.

Screenshots: `docs/screenshots/phase4/`. QA report: `docs/phase4-report.md`.

## Presentation features

- **Environment reflections** — a procedural sunset cubemap (generated on a canvas, converted with Babylon's panorama tool) drives `scene.environmentTexture`, so the Corvette's clear-coat paint, chrome and glass pick up real sky reflections.
- **SSAO contact shading** — soft ambient occlusion under the car, kerbs and barriers; automatically dropped (with a pixel-ratio step) if the frame rate falls below ~38 fps.
- **Particles** — tyre smoke on drift/launch, a blue twin nitro plume, and orange sparks each time the car hits a barrier.
- **Live minimap** — canvas-2D circuit outline with the player arrow and all five rivals.
- **Race results** — position, total time, best lap and every lap time, plus the full classification when the 3 laps are done.
- **Pause / photo mode / procedural music** — `Esc` or `P` pauses, `F` freezes into a 360 photo-mode orbit, `M` toggles a generated synthwave loop.
- **Instanced scenery** — 340 trees and 220 bushes render as 3 GPU instances instead of ~560 individual meshes.

## Front-end

The game now opens on a **showroom main menu**: the active car sits on a lit
turntable (drag to orbit, wheel to zoom) with credit balance and your garage
inventory on screen.

| Screen | What you can do |
|---|---|
| **Garage** | Spec sheet that recalculates from the parts fitted, 4 showroom lighting presets, owned-car list |
| **Customisation** | 8 slots × 3–8 parts — paint, wheels, rim finish, spoiler, splitter, exhaust, decals, interior. Parts are real geometry/material swaps on the live model; performance parts change the physics |
| **Events** | 4 championship rounds (laps, rivals, weather, prize, unlock requirement) |
| **Car Collection** | Owned / locked inventory |
| **Dealership** | 4 cars with specs, prices, credit balance and win-based unlocks |
| **Settings** | Graphics preset, weather, music, engine/SFX, best lap, wins, reset save |

Progress is saved to `localStorage` (credits, cars, customisation, purchased
parts, wins, best lap, settings) and restored on boot.

## Controls

| Key | Action |
| --- | --- |
| `W` / `↑` | Accelerate |
| `S` / `↓` | Brake / reverse |
| `A` `D` / `←` `→` | Steer |
| `Space` | Handbrake (drift) |
| **double-tap `Space`** | **NITRO boost** (exhaust flames + FOV kick + speed lines) |
| `C` | Camera: **chase → 360 orbit → far → hood** |
| **drag the mouse** (any camera) | Look around — the main camera swings around the car and recentres when you let go. Wheel zooms in the 360 cam (slow turntable when idle) |
| `R` | Back to the grid |
| `` ` `` | Debug overlay |

Touch devices get GAS / BRK / DRIFT / NITRO / CAM buttons plus drag-to-orbit.

Touch controls appear automatically on touch devices.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # track + physics + camera + save/dealer checks (35 assertions)
npm run build    # type-check + production bundle
```

## Speed & nitro

* Top speed ≈ **250 km/h**, 0–100 in ~1.7 s, 0–200 in ~5.9 s (real aero drag `-k·v²`).
* Nitro (`double Space`) adds +22000 N and raises the cap ×1.24 → **≈310 km/h**
  for 3.6 s, then refills over ~14 s.
* Speed sensation: FOV widens 62° → 82° with speed (+9° more on nitro),
  camera pulls back slightly, subtle high-speed rumble, radial speed lines,
  and the road now has alternating kerb markers, centre dashes, patches,
  skid marks and concrete seams so the surface rushes past.

## Cameras

* **Chase** — close and low (5.6 m back, 2.05 m high) so the car fills the frame.
* **Mouse look (chase / far / hood)** — move the mouse while dragging and the
  camera you are actually driving with orbits the car (up to ±140° yaw, look up
  / down), then eases back behind the car ~1.4 s after you stop moving.
* **360 orbit** — free camera that circles the car: drag (mouse, any button) or
  drag (touch) to orbit, wheel/pinch to zoom, slow auto-turntable when idle.
  Dragging also avoids the camera boom clipping walls, grandstands and terrain.
* **Far** — pulled-back broadcast view.
* **Hood** — bumper cam.

## Project layout

| File | Role |
| --- | --- |
| `src/game/config.ts` | All tuning: track control points, car stats, camera, race rules |
| `src/game/Track.ts` | Circuit spline: samples, tangents, curvature, lateral maths |
| `src/game/World.ts` | Sky/sun/fog, ground, asphalt ribbon, kerbs, barriers, scenery, collisions |
| `src/game/Vehicle.ts` | Player car: Corvette GLB rig, arcade physics, wall bounce |
| `src/game/Opponents.ts` | 5 AI grid cars: racing line, corner braking, contact crashes |
| `src/game/Game.ts` | Race loop, countdown, laps, standings, cameras, HUD wiring |
| `src/game/Input.ts` | Keyboard + touch input |
| `src/game/HUD.ts` | Speedo, lap/position/timer, race tower, messages |
| `src/game/Audio.ts` | Synthesised engine, wind, crash, chime |
| `test/physics.test.ts` | Headless checks for the track and car tune |

## Car model pipeline

`Corvette_Stingray.usdz` (Sketchfab download) → USD → glTF → clean GLB:

* welded + simplified 626k → 147k triangles
* split into `body` + `wheel_FL/FR/BL/BR` so wheels spin and steer
* real-world scale: 4.50 m long, wheelbase 2.727 m, wheel radius 0.355 m
* Y-up, forward `+z`, origin on the ground under the wheelbase centre
