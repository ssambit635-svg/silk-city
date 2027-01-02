# Phase 5 — the front-end: menu, garage, customisation, dealership, events

The game finally has a real shell. Before this phase there was one title card
and a four-card car picker; there was no save file, no money, no garage, no
customisation and no way to change a car's parts.

Everything below is playable from the preview (`npm run dev`), persists to
`localStorage`, and is covered by the test suite.

## What shipped

| System | File | What it does |
|---|---|---|
| Persistent profile | `src/game/Save.ts` | Versioned `localStorage` save: credits, owned cars, per-car customisation, purchased parts, wins, best lap, settings. A corrupted/partial save is sanitised field by field — it can never stop the game booting. |
| Dealership data | `src/game/Catalog.ts` | 4 cars × (category, price, power/torque/weight/top speed/0-100, unlock requirement) + 4 championship events with laps, rival skill, weather and prize money. |
| Customisation | `src/game/Customisation.ts` | 8 slots × 3–8 parts. Parts are **real geometry and real materials** fitted to the live model, and the performance parts feed the physics (see below). |
| Showroom | `src/game/Showroom.ts` | Reflective studio floor, machined turntable with a light ring, painted cyclorama, 5 emissive softbox panels, 3-point light rig, 4 lighting presets (daylight / golden hour / night / carbon vault). |
| Front-end UI | `src/game/Menu.ts`, `shell.css` | Main menu, garage, customisation, events, car collection, dealership, settings. Keyboard + pointer, responsive down to phone widths. |
| Game wiring | `src/game/Game.ts` | Showroom staging, save/restore, event entry, prize payout, replay camera on the results screen, best-lap + win tracking. |

### Main menu

The menu is no longer an overlay on a frozen race — the car is parked on a
showroom turntable at a private stage 1.7 km from the circuit (the whole race
world is hidden while the front-end is up, so nothing bleeds into the shot),
and the camera orbits it: slow turntable when idle, drag to spin, wheel to
zoom.

* Left rail: brand mark, tagline, **active vehicle** name + powertrain, hint.
* Right: credit balance and `n / 4 OWNED`.
* Actions: **START ENGINE / RESUME SESSION**, Garage, Customisation, Events,
  Car Collection, Dealership, Settings.
* `‹ ›` steps through the cars you own (the active car swaps GLB live, no
  reload).

### Garage

Spec readout (power, torque, weight, 0-100, top speed, drivetrain, rating) that
**recalculates from the fitted parts**, four lighting presets, and the list of
owned vehicles to swap between.

### Customisation — the part that touches the model

Eight slots. Every option is applied to the live Babylon vehicle immediately:

| Slot | Visual change | Physics |
|---|---|---|
| Paint | full multi-layer metallic re-colour, 8 colours | — |
| Wheels | rim material swap | `mass` ×0.92–0.96, `grip` ×1.06–1.10 |
| Rim finish | machined / satin graphite / gold / chrome | — |
| Spoiler | deck lip, GT wing, race wing (carbon blade, pylons, end plates) | `drag` up to ×1.09, `grip` ×1.12, small mass |
| Splitter | dry-carbon lip or full track splitter with end fences | `drag` down to ×0.96, `grip` ×1.03 |
| Exhaust | titanium / race / quad tailpipes | `power` ×1.03–1.06 |
| Decals | twin stripe, race number panels, factory livery | — |
| Interior | leather dash + seats, alcantara, stripped + roll cage | `mass` ×0.96 (stripped) |

Geometry is fitted from the **GLB bodywork's own bounding box** (computed in
the body's local space, so it works wherever the car is parked), which is why
the splitter, wing and tailpipes sit on the bodywork instead of at the world
origin. Parts are disposed and rebuilt on every change — no leaks, no stale
meshes.

Performance multipliers land in `Vehicle.mods` and are read every physics step
(`engineForce × powerMul`, `grip × gripMul`, `mass × massMul`,
`dragA × dragMul`). **Stock parts are exactly 1.0 across the board, so the
stock car's handling and lap times are bit-for-bit unchanged** — a test asserts
this.

State: paint/rim finish are free; everything else is bought with credits, owned
per car, and restored from the save.

### Dealership

Category filter (GT / TURBO / HYBRID / HYPERCAR), 4 cards with description and
six spec numbers, price, unlock requirement in race wins, `OWNED` state.
Hovering a card previews that car in the showroom; buying deducts credits,
adds it to the garage permanently and makes it active. Insufficient credits or
unmet unlock requirement → denied with an audio cue.

### Events

4 championship rounds: Horizon Grand Prix (3 laps, golden hour, ₡12,000), Dusk
Sprint (5 laps, overcast, ₡20,000), Storm Challenge (4 laps, heavy rain,
₡26,000), Midnight Run (6 laps, night, ₡34,000). Each sets lap count, rival
skill, weather and prize. Rounds 2–4 unlock with race wins.

Finishing pays a position-scaled prize (100% / 60% / 35% / 15%), the win count
increments on P1, the best lap is stored, and the results screen hands the
camera to the **replay sweep** while it is up. When it closes you are back in
the showroom, not on the grid.

### Settings

Graphics preset (cinematic / ultra / high / balanced), weather, music on/off,
engine + SFX, best lap, win count, and a two-step reset-save button. All of it
persists and is re-applied on boot.

## New weather preset: MIDNIGHT

`night` — a real night lighting setup, not a darkened golden hour: sun
intensity 0.34 (a cool moon key), sky 0.10/0.13/0.22, fog density 0.0044 in
deep blue, exposure 1.12, contrast 1.12, vignette 1.3, bloom threshold 0.72 so
the headlights and streetlights bloom, environment intensity 0.22. The sky
painter gets 1,400 stars and a moon disc for this preset only.

## Visual work in this phase (the list you sent)

| Asked for | Status |
|---|---|
| Micro-surface swirl marks in the clear coat | **was already in** (`CarMaterials` 520 swirl arcs + stone chips on `clearCoat.bumpTexture`) |
| Orange-peel paint texture | **was already in** (flake map drives micro roughness, `clearCoat.bumpTexture`) |
| Multi-stage metallic clear-coat shader | **was already in** (`clearCoat` + sheen + flake) |
| Anisotropic brushed rotors with heat glow | **was already in** (`makeBrakeDisc` brushed bump, `setBrakeHeat` emissive) |
| Carbon fibre splitters / aero | **was already in**, and now also a customisation part |
| Fresnel-reflective tinted glass | **was already in** (`makeCarGlass`, IOR 1.52, clear coat 1.0) |
| Tyre tread depth + sidewall lettering | **ADDED this phase** — every wheel now gets a machined rim barrel, 5 spokes, centre cap, tread ring with 4 grooves + angled blocks, and a sidewall ring with moulded `HORIZON SPORT · 305/30 ZR20` lettering. Before this the wheels were black discs. |
| Skid marks on the asphalt | **expanded this phase** — two dense lapped rubber bands (70 strokes each), centre scatter, 16 braking-zone rubber patches, 26 oil/coolant stains |
| Micro-crack normal maps on the road | **ADDED this phase** — 340 fracture webs + long cracks in the asphalt map, bump level 0.75 → 1.35 |
| Loose gravel along the shoulders | **ADDED this phase** — procedural packed-gravel texture on the run-off plus **620 instanced pebbles** scattered densest at the shoulder |
| Thin rainwater puddles with specular reflections | **upgraded this phase** — 46 real standing-water sheets on the racing line (masked blobs, PBR roughness 0.03–0.055, environment intensity 1.9) that are always faintly present and grow with wetness; previously there were only ripple particles |
| ACES Filmic tone mapping | **was already in** |
| Subtle chromatic aberration at frame edges | **was already in** (`radialIntensity 0.8`) |
| Zero artificial bloom / no oversaturation | **tightened** — bloom is now switched off entirely in the showroom; night preset keeps a low threshold so only lamps bloom |
| Shallow depth of field | **was already in** (`F` photo mode) |
| Per-object rotational motion blur on wheels | **partial** — the camera motion-blur pass is in; per-object wheel blur is not (Babylon's `isObjectBased` path was not enabled because it smears the whole grid at low frame rates) |
| "Lumen"-style real-time GI | **not done** (no GI/light probe: single hemispheric fill + IBL cubemap + SSAO) |
| "Nanite"-style virtualised geometry | **not done** (no LOD or virtualised geometry system) |
| Volumetric light shafts | **not done** (no god-rays) |
| Ray-traced reflections | **not done** (no RT/planar reflections; IBL cubemap + PBR) |
| Photogrammetry-scanned asphalt | **not done** — the road maps are procedural, not scanned |

Honest summary of that list: the *paint*, *rubber*, *glass*, *carbon*,
*brake/rotor* and *post-processing* lines were already implemented in earlier
phases; this phase added the **tyre/rim construction**, the **skid-mark and
crack detail**, **loose gravel**, **standing water** and the **night preset**.
GI, virtualised geometry, ray tracing, god-rays and scanned textures are still
open.

## Bugs found and fixed while building this

1. **Bolt-on parts landed at the world origin.** Part placement used
   `boundingBox.minimumWorld`, but the showroom parks the car at (−1250,
   −1250). Bounds are now computed by transforming the world-space corners back
   into the body's local space, and only from the GLB bodywork (the added
   lamps/aero/wheels were inflating the box by 0.8 m at the rear).
2. **The race world bled into the showroom.** The stage was placed at the grid,
   so the asphalt, kerbs, gantry, trees and the weather label were all in shot.
   The showroom now has its own private stage and hides every non-showroom
   mesh while it is open.
3. **The sky came back dark after the menu.** The showroom hid the sky dome
   *before* the hide-list was captured, so restoring it skipped those meshes —
   the race view came back night-dark at golden hour. Caught with a state dump
   (`skyDome: false` after entering an event) and fixed by leaving the hiding
   entirely to `hideWorldForShowroom()`.
4. **The floor mirrored the race panorama.** `scene.environmentIntensity` is
   now dialled down to 0.28 in the showroom, and the cyclorama is graded as a
   painted backdrop rather than a light source.
5. Dead `speedLines` builder/update (unused since the Phase 4 motion-blur
   rewrite) removed.

## Verification

* `npx tsc --noEmit` clean, `npm run build` clean (`✓ built in 19 s`).
* `npm test` — **35 / 35** (was 26). New: stock parts leave physics at 1.0,
  race parts really change power/grip/mass, every slot has options, a corrupted
  save still boots, starter car always owned, dealership prices rise, events
  escalate, showroom presets valid.
* Headless browser runs (software renderer): menu shows the staged car, the
  lighting presets switch, the customisation screen buys and fits a full kit
  (17 part meshes created, `power x1.06 / grip x1.27 / mass x0.87`), the
  dealership renders and charges credits (₡ 45,000 → ₡ 37,500 after a purchase),
  events list renders, `START ENGINE` enters the event with the world restored
  (`hiddenWorld 0`, `skyDome enabled`), and `setWeather('night')` produces a
  real night scene with lit headlights. No page errors in any run.

## Screenshots

`docs/screenshots/phase5/`

| File | Shows |
|---|---|
| `01-main-menu.png` | Main menu over the showroom turntable |
| `02-dealership.png` | Horizon Motorworks with categories, specs, unlock states |
| `03-customisation.png` | Customisation screen, slot tabs + live mod summary |
| `04-custom-kit-fitted.png` | Full aftermarket kit on the live model (green paint, race wing, track splitter, quad exit, livery) |
| `05-events.png` | Championship event cards |
| `06-garage.png` | Garage: specs + lighting presets + owned vehicles |
| `07-night-event.png` | MIDNIGHT preset on the circuit, headlights lit |

## Still open

* No per-object wheel motion blur, no GI/light probe, no volumetric light
  shafts, no ray-traced or planar reflections, no LOD/virtualised geometry,
  road maps are procedural rather than scanned.
* Grandstands and pit buildings are still boxes; trees are still spheres.
* Bugatti / Polestar GLBs have no rigged wheel nodes, so their wheels do not
  spin (only the Corvette has the full lamp/aero/brake hardware).
* HUD (speedometer, tower, minimap) is still pre-token styling.
* Photo mode and the new shell do not yet expose a camera-roll / lens control.
