# Horizon X

A 3D open-world-style racing game that runs entirely in the browser — **Babylon.js 7**,
hand-written vehicle physics (no Unity, no Unreal, no physics engine) and four real
3D cars you can buy, paint, fit out and race.

**Play it live: [silk-city.vercel.app](https://silk-city.vercel.app)**

![Horizon X — race start at golden hour](docs/media/hero-race.png)

> **Built with Arena.** This game was designed, coded, debugged and polished
> end-to-end with **Arena's AI coding agent** — from the very first line of
> `package.json` to the models, shaders, physics and the UI. The human direction
> was the design brief, play-testing and taste; the implementation was the model's.

---

## The short version

- **4 real 3D cars** — Corvette Stingray, Car-X 20, Polestar One K,
  Atlantis hypercar — each converted from a real USDZ model to a game-ready GLB
  (80k–150k triangles), with rigged wheels, clear-coated paint, glass, rubber and
  brake hardware.
- **A 2.8 km circuit** with kerbs, run-off, barriers, grandstands, a gantry, light
  poles, trees, distant mountains and a weather system that changes everything at
  once (sky, sun, fog, reflections, colour grade).
- **5 AI rivals** that follow the racing line, brake for corners and fight you.
- **An entire front-end** — showroom main menu, garage, customisation, dealership,
  events and a save file that remembers your progress.
- **Customisation that is real geometry** — spoilers, splitters, exhausts, decals
  and interiors are built onto the live model, not painted onto a UI card.
- **A camera that answers the mouse** — drag anywhere to swing the camera around
  the car in 360°, wheel to zoom, with boom collision so it never clips a wall.

![Main menu / showroom](docs/media/menu-showroom.png)

---

## What you can do

| Screen | What it does |
|---|---|
| **Showroom menu** | Your active car on a lit turntable. Drag to orbit, scroll to zoom. Start engine, or jump to any screen. |
| **Garage** | Spec sheet (power, torque, weight, 0–100, top speed, rating) recalculated from the parts actually fitted; 4 showroom lighting presets; owned-car list. |
| **Customisation** | 8 slots — paint, wheels, rim finish, spoiler, splitter, exhaust, decals, interior. Parts are bought with credits and change the car you see and the physics you feel. |
| **Events** | 4 championship rounds with different lap counts, weather and rival strength. Win to unlock the faster cars. |
| **Car Collection** | Read-only inventory: what you own, what is active, what is locked and how many wins it needs. |
| **Dealership** | 4 cars with specs, prices, credit balance and win-based unlocks. Buying adds the car to your garage and makes it active. |
| **Settings** | Graphics preset (Cinematic / Ultra / High / Balanced), weather, music, engine/SFX volume, best lap, wins, reset save. |

Progress is saved to `localStorage` (credits, cars, per-car customisation,
purchased parts, wins, best lap, settings) and restored on the next visit. A
corrupt or partial save is sanitised field by field — it can never stop the
game booting.

![Customisation](docs/media/customisation.png)

---

## Driving

| Key | Action |
|---|---|
| `W` / `↑` | Accelerate |
| `S` / `↓` | Brake / reverse |
| `A` `D` / `←` `→` | Steer |
| `Space` | Handbrake — drift |
| **double-tap `Space`** | **NITRO** (3.6 s, exhaust flame, FOV kick, speed lines) |
| `C` | Camera: chase → **360° orbit** → far → hood |
| **drag the mouse** | Look around. The chase camera swings around the car; wheel zooms in the 360 cam |
| `R` | Back to the grid |
| `Esc` / `P` | Pause |
| `F` | Photo mode (orbit + depth of field) |
| `G` | Graphics preset |
| `T` | Weather preset |
| `M` | Music on/off |
| `` ` `` | Debug overlay |

Touch devices get on-screen GAS / BRK / DRIFT / NITRO / CAM buttons and
drag-to-orbit — no keyboard required.

**Feel:** 0–100 km/h in ~1.7 s, 0–200 in ~5.9 s, ~250 km/h flat out, ~310 km/h
on nitro. Real aero drag (`−k·v²`), downforce, a grip/drift model, brake dive,
power squat and body roll. The camera widens its field of view 62° → 82° with
speed, pulls back slightly, and adds a subtle rumble.

---

## Under the hood

Everything is generated at runtime — **no texture or sound files are downloaded**
except the four car models.

| Layer | What it does |
|---|---|
| **Physics** (`Vehicle.ts`) | Custom arcade-sim: engine force, aero drag, downforce, lateral grip vs. drift, steering speed sensitivity, wall bounce with impact response. |
| **Track** (`Track.ts`) | A closed spline sampled every 2 m: tangents, curvature, lateral offset maths, racing line, lap progress. |
| **World** (`World.ts`) | Ground, asphalt ribbon, kerbs, run-off, barriers, grandstands, gantry, street lights, collision boundaries. |
| **Atmosphere** (`Atmosphere.ts`, `Sky.ts`) | One weather preset drives a painted 2048×1024 sky dome, sun, exponential fog, image-based lighting (a 128² cubemap generated from that sky) and the colour grade. |
| **Car materials** (`CarMaterials.ts`) | Every GLB material is re-authored at load: clear-coated metallic paint with a procedural flake roughness map and swirl clear-coat bump, tinted glass, grained rubber, machined rims, brushed rotors, carbon weave. |
| **Lights** (`CarLights.ts`) | Emissive lenses plus two real spot lights **for the player car only**; brake lamps ramp, brake glow, indicators, reverse lamps, hazards after a crash, and additive beam cones that strengthen in fog. |
| **Rain** (`RainSystem.ts`, `CarRain.ts`) | Drops, splashes, tyre spray, road mist, puddle ripples, lens droplets, plus water beading on the car's glass and paint. |
| **Audio** (`AudioEngine.ts`) | Per-powertrain WebAudio synthesis — firing frequency from rpm × cylinder count, exhaust resonance, gear cut, turbo/supercharger whine, tyre scrub, wind. Two fully synthesised soundtracks. |
| **Cameras** (`Cameras.ts`) | Chase / free 360 / far / hood / replay. Spring-damped follow, boom sphere-cast collision, frame-rate independent smoothing, ±180° orbit, pitch clamp, speed + nitro FOV. |
| **Post** (`PostFx.ts`) | ACES tone mapping, bloom, motion blur, film grain, chromatic aberration, photo-mode depth of field; automatic quality drop if the frame rate falls. |
| **Front-end** (`Menu.ts`, `index.html`) | The showroom shell and every panel, built with no framework — a small DOM helper and plain CSS. |

### The four cars

| Car | Engine | Layout | Price | Unlock |
|---|---|---|---|---|
| **Stingray** | 6.2 L V8 | RWD | free (starter) | — |
| **Car-X 20** | 2.0 L I4 turbo | RWD | ₡ 32,000 | — |
| **Polestar One K** | 2.0 L I4 hybrid | AWD | ₡ 48,000 | 1 win |
| **Atlantis** | 8.0 L W16 quad-turbo | AWD | ₡ 160,000 | 2 wins |

The three imported models are a single welded mesh, so each car's axles are
**measured from its own geometry** (the tyre's ground-contact patch) to place the
brake discs and calipers inside the wheels. The Corvette keeps its rigged wheel
nodes.

---

## Run it

Requires Node 18+.

```bash
npm install
npm run dev      # development server → http://localhost:5173
npm test         # 44 headless assertions (track, physics, camera, save, dealership)
npm run build    # type-check + production bundle into dist/
npm run preview  # serve the production build → http://localhost:4173
```

Deploying: the repo is a Vite static site. Vercel builds it with
`npm run build` and serves `dist/`. Production is live at
**[silk-city.vercel.app](https://silk-city.vercel.app)**.

### Project layout

```
src/
  main.ts                boot
  audioExport.ts         renders the engine profiles offline
  game/
    config.ts            every tuning number: track, car, camera, race rules
    Catalog.ts           dealership inventory + event calendar
    Save.ts              versioned localStorage profile
    Track.ts  World.ts   circuit spline, scene, collisions
    Vehicle.ts           the player car
    Opponents.ts         the 5 AI rivals
    Car*.ts              materials, lights, wheels, rain, dress layer
    Cameras.ts  PostFx.ts  Scenery.ts  Atmosphere.ts  Sky.ts
    Menu.ts    HUD.ts    Input.ts    Effects.ts    Minimap.ts
    Game.ts              the race loop and glue
test/physics.test.ts     headless assertions (no browser needed)
public/models/           the four game-ready GLBs
raw/models/              the source USDZ models they were converted from
art/refs/                reference images
docs/                    build log, phase reports, screenshots, audio renders
```

---

## Status & known limits

This is a real, playable game — not a mock. It is also an honest work-in-progress:

- **Working:** all four cars, the full 2.8 km circuit, the whole front-end, customisation,
  dealership, events, save/resume, weather (golden / day / overcast / rain / winter /
  night), all camera modes, nitro, audio, pause / photo mode, touch controls.
- **Not done yet:** the Car-X / Polestar / Atlantis wheels are part of the welded body
  mesh, so their **tyres do not spin visually** (their brake discs and calipers do).
  Generic bolt-on parts attach to every model rather than being bespoke per car.
  No multiplayer, no split-screen, no AI names beyond the five rivals.
- **Performance:** built for a discrete GPU (tested on a GTX 3050-class card);
  the Cinematic preset will hurt on integrated graphics — use **G** to drop it.
- **Graphics ambition:** physics-based materials, IBL, shadows, bloom, DOF and
  volumetric-feel beams are in; global illumination, LODs and ray tracing are not.

---

## License & credits

- **Code & design** — this repository. You are free to read, run and learn from it;
  please credit *Horizon X* and *Arena* if you reuse it.
- **3D models** — the four USDZ models in `raw/models/` came from Sketchfab
  uploads of the original car designs. The car names and designs belong to their
  respective manufacturers; this is a non-commercial fan project. If you are a
  rights holder and want a model removed, open an issue.
- **Everything else** — sky, textures, audio, physics and UI are generated in code
  in this repository.
- **Built with Arena's AI coding agent.**
