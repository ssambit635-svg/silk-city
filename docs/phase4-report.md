# Phase 4 — cinematic presentation, post-processing, performance, QA

## What shipped

| Area | File | Notes |
|---|---|---|
| Cinematic camera | `src/game/Cameras.ts` | 5 modes (chase / free 360° / far / hood / replay). Damped follow, speed-driven FOV 62°→82°, nitro FOV kick, speed+surface shake, boom collision avoidance via `pickWithRay`. |
| Post stack | `src/game/PostFx.ts` | Motion blur (`MotionBlurPostProcess`, clamped), depth of field for photo mode, film grain, chromatic aberration, MSAA/FXAA, 4 quality presets on **G**. |
| Environment | `src/game/Scenery.ts` | Wind-swayed tree instances, drifting cloud sprites, 44 streetlights that light up as the preset darkens, 190-block distant skyline, speed dust motes. |
| Garage | `src/game/CarSelect.ts`, `index.html` | LibreCorsa-token vehicle selector. 4 cars × 4 powertrains. Keyboard `↑↓ Enter Esc`, `role="listbox"`. |
| Design system | `docs/design-system.md` | Tokens lifted from the LibreCorsa docs palette. |

### Main-camera mouse look

The camera you drive with now responds to the mouse too — not just the 360 cam:

* **drag with any mouse button in chase / far / hood** turns your head: the boom
  swings around the car up to ±2.4 rad (±137°) yaw and −0.5…+0.78 rad pitch
  (camera rises up to ~5 m above the car when looking "up").
* **It recentres itself** ~1.4 s after the mouse stops, easing back with
  `1-exp(-3.5·dt)`, so a quick glance never leaves you staring sideways.
* Changing camera mode clears the offsets instantly.
* In the 360 free cam the same drag orbits and the wheel zooms, as before.
* Tested headlessly **and** in the unit suite (5 new assertions): the chase
  camera bearing moved 1.50 rad for a 1.50 rad drag, returned to 0.000 rad
  after idling, and `setMode('hood')` zeroed both offsets.

`docs/screenshots/phase4/10-mouse-look-chase.png` — looking back at the car
mid-race; `11-mouse-look-recentred.png` — the same car 12 s later, camera
eased back behind it.

### Free camera — the thing you said was missing

It existed but was bound to **right-mouse-drag only**, so it looked absent. Now:

- **left OR right drag anywhere** = orbit the car 360°
- **wheel** = zoom (3.4 m → 15 m)
- `C` cycles chase → **FREE** → far → hood
- `F` = photo mode (free cam + depth of field)
- touch drag works too

Verified headlessly: left-button drag moved the orbit yaw 6.28 → 5.20 rad.

## Graphics presets (press **G**)

| Preset | MSAA | SSAO | Shadow map | Motion blur samples | Bloom scale | Render scale |
|---|---|---|---|---|---|---|
| Cinematic | 8× | 1.0 | 4096 | 16 | 1.00 | 1.00 |
| Ultra (default) | 4× | 0.75 | 2048 | 12 | 0.85 | 1.00 |
| High | 4× | 0.5 | 2048 | 8 | 0.70 | 1.00 |
| Balanced | 2× | off | 1024 | 4 | 0.50 | 1.15 |

## Bugs found and fixed this phase

1. **Motion blur was a full-frame smear.** Babylon's camera motion blur multiplies the view-matrix delta by `motionStrength`; with a large frame delta (headless/stuttering) it streaks everything. Clamped dt to 1/30 and capped `motionStrength` at 0.45 with a 0.35 gameplay gain. Now it only reads at the frame edges.
2. **Free camera unreachable** — only right-drag. Fixed (above), and the
   *main* camera now answers the mouse as well (see above).
3. **Rain preset washed out** — exposure 1.3 + saturation 0.72 + heavy fog turned the frame grey. Re-graded: exposure 1.02, contrast 1.06, saturation 0.88, fog density 0.0038, darker fog colour. Now it reads as a real heavy-rain dusk with lit streetlights.
4. **Constructor-order crash** — `applyWetness()` ran before `this.car` existed, aborting the rain system construction. Guarded.
5. **Skyline too bright** — 190 white blocks looked like a wall; darkened albedo/emissive.
6. **`CarDress` paint targeting** — the 4 models use different paint material names; added a per-model `paintMat` regex so model swaps repaint correctly.

## Performance notes

- `scene.skipPointerMovePicking = true` — nothing on screen uses hover picking; removes per-frame raycasts against ~1800 meshes.
- Quality preset drives `setHardwareScalingLevel`, shadow map size, MSAA samples, SSAO ratio, bloom scale.
- Instanced scenery: 340 trees = 2 draw calls, 220 bushes = 1, 190 skyline = 1, 44 lamps × 3 = 3.
- Test machine (headless SwiftShader, no GPU): ~10 fps — **not** a meaningful number. On real GPU hardware the frame cost is dominated by SSAO + 2048 shadow map + MSAA 4×, all of which scale with the preset.

## QA matrix (all conditions tested)

`docs/screenshots/phase4/`

| Shot | Condition |
|---|---|
| `01-golden-hour.png` | golden hour, driving |
| `02-daytime.png` | clear day, driving |
| `03-heavy-rain.png` | heavy rain, driving, lamps on |
| `04-winter-fog.png` | winter fog, snow |
| `05-garage.png` | vehicle selector over showroom framing |
| `06-high-speed.png` | 68 m/s chase run |
| `07-closeup-stationary.png` | stationary car closeup |
| `08-photo-mode-dof.png` | photo mode with depth of field |
| `09-bugatti-swap.png` | model swap to the Bugatti Atlantic |

All captures: **0 console errors**.

## Honest comparison vs Forza Horizon 5 / Gran Turismo 7

I am **not** claiming parity — the evidence says otherwise. Concretely:

| Axis | Horizon X status |
|---|---|
| Car material realism | Close-ups hold up (clear-coated paint with flake, tinted glass, alloy rims). The **Bugatti/Polestar GLBs are higher-poly than the Corvette** and will carry more of this. |
| Lighting | Good sky + IBL + ACES + SSAO + shadows. No global illumination, no light probes, no ray-traced reflections — FH5/GT7 have baked GI and RT. |
| Environmental detail | **Weakest area.** Grandstands are boxes, trees are spheres, mountains are smooth blobs, no crowd, no trackside props, no kerb texture variation. This is the gap that still reads "indie". |
| Reflections | Single baked sky cubemap; no per-object probes, no planar reflections on wet asphalt. |
| Weather | Rain, wet asphalt, snow, fog, particles — solid. No volumetric god rays, no depth-based fog scattering, no water spray interaction with geometry. |
| Camera | Free 360°, 5 modes, damped chase, FOV kick, shake, collision avoidance, photo DOF. Very close to FH5's camera feature set. |

### Remaining limitations

1. Tree foliage is untextured spheres; needs billboard clusters or leaf cards.
2. Grandstands / pit building / gantry are primitive boxes.
3. No global illumination, screen-space reflections or light probes in this engine bundle.
4. Bugatti/Polestar wheel nodes aren't rigged (their GLBs have a single `car` node) — `CarDress` still paints them but they won't spin.
5. No LOD system or occlusion culling beyond engine frustum culling.
6. Headless profiling can't produce meaningful GPU numbers; needs a real-GPU run.
7. Only the Corvette has the full lamp/aero/brake-hardware treatment; the other three reuse body geometry with per-model paint only.
