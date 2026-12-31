# Wind Isle — Development Log

An **original** open-world action game inspired by the *feel* of Ghost of Tsushima:
a feudal-style island, a lone samurai-knight, horseback travel and wind-led
exploration. **No assets, names, UI or logos from any existing game are used.**
Everything here is procedural placeholder geometry until later phases.

## Stack

- **Vite 7 + TypeScript (strict) + Three.js 0.188**, vanilla TS entry (no framework).
- Runs in the browser: desktop first, touch controls on Android Chrome.
- `npm run dev` — explore. `npm run build` — `tsc --noEmit && vite build` must pass clean.

## Folder layout

```
src/
  config.ts            ALL tuning numbers (speeds, camera, gravity, day time...)
  main.ts              entry point, boots Game
  core/
    game.ts            renderer/scene, wiring, mount logic, frame loop
    input.ts           keyboard + mouse-look + touch feed → unified actions
    camera.ts          third-person follow camera (pulls back on horseback)
  world/
    heightfield.ts     procedural island: noise → baked grid → heightAt/normalAt/moistureAt
    terrain.ts         terrain mesh (biome vertex colours) + water plane
    props.ts           instanced trees/rocks, huts, circle obstacles
    sky.ts             sky dome shader, sun + hemisphere light, day/night, HDRI env, cloud decks
    heightfog.ts       height/valley/stream fog shader patch (world/heightfog; dormant without scene.fog)
  render/
    kit/               vendored realism kit (look.js used; sculpt/steel/person/car extracted for later phases)
    groundMaterials.ts shared scanned ground materials (one per surface type, whole world)
    post.ts            cinematic chain: bloom + grade + OutputPass, low-end auto-fallback
    chunks.ts          streaming outer world beyond the valley (256 m chunks, seeded)
  player/
    player.ts          placeholder samurai (capsule, straw hat, katana on back), on-foot movement
  horse/
    horse.ts           placeholder horse, sine gait, ride + recall AI
  ui/
    debug.ts           fps / speed / mounted / position overlay (toggle: `)
    touch.ts           virtual joystick, look area, JUMP / MOUNT / SPRINT buttons
index.html             canvas + HUD/touch markup + CSS
DEVELOPMENT.md         this file
```

## Controls

| Action | Desktop | Touch (Android) |
| --- | --- | --- |
| Move | WASD / arrows | left virtual joystick |
| Sprint (foot) / Gallop (horse) | Shift (hold) | SPRINT button (hold) |
| Jump (on foot) | Space | JUMP button |
| Whistle / mount / dismount | F | MOUNT button |
| Camera look | mouse (click canvas for pointer-lock, or drag) | drag right side of screen |
| Debug overlay toggle | `` ` `` (backquote) | — (always available via keyboard/dev tools) |

Horse gaits map from input magnitude: gentle joystick = walk, stick pushed = trot,
stick + SPRINT (or Shift+W) = gallop. On keyboard: W = trot, Shift+W = gallop.

**F behaviour** (the "whistle"): if the horse is far, it gallops/walks over to you
and stops beside you, facing you. Press F again near it to mount; press F while
riding to dismount (you step down on the horse's right).

## Design decisions

1. **One config file.** Every tuning number lives in `src/config.ts`. No magic
   numbers scattered in gameplay code.
2. **Actions, not keys.** `src/core/input.ts` exposes semantic actions
   (`moveX/moveY`, `sprint`, jump/mount presses, look deltas). Keyboard, mouse and
   touch all feed the same actions, so any future remapping is local to input.
3. **Baked heightfield grid.** The analytic island height (value-noise fBm + island
   falloff + NE ridge + flattened village plateau) is baked into a 257×257 grid.
   Terrain mesh, walking, horse, props and camera all sample the *same* grid —
   what you see is what you walk on. No floating props, no sunk feet.
4. **Biomes from fields.** Grassland / forest-edge / rocky hills / coastline emerge
   from height + slope + a moisture noise field, applied as terrain vertex colours
   and used for prop placement density. No hand-placed zones.
5. **Instancing for repeated props.** Trees/rocks are single `InstancedMesh` draws;
   huts are merged vertex-coloured geometry. Target: 60 fps desktop, 30 fps on a
   mid-range Android phone (instancing + capped pixel ratio + one shadow light).
6. **Weighty horse.** Acceleration is capped (~3 m/s²) and turn rate drops with
   speed (1.5 → 0.5 rad/s at gallop), so galloping feels massive, not twitchy.
   The gait is sine math: hip swing + knee flex with phase offsets blended between
   walk (4-beat) → trot (diagonal) → gallop (bounding) by speed, plus body pitch/bob.
7. **Placeholder readability over fidelity (Phase 1).** The samurai is a capsule
   with a straw hat and katana on his back; the horse is boxes/capsules with a
   saddle. Silhouettes must read instantly; real models come later, on purpose.
8. **Camera pulls back when mounted** (`config.camera.rideDistance` vs foot) and
   never clips below terrain (ground-clamped every frame).
9. **Day/night is one value.** `config.day.time` (0.25 sunrise, 0.5 noon,
   0.75 sunset) drives sun position/colour, sky gradient, hemisphere light and fog.
10. **Simple collisions in Phase 1.** Huts and big boulders register circle
    obstacles; actors (radius-aware) get pushed out. Full collision arrives with
    combat/interaction phases.

## Visual pass (Phase 1.5)

Controls, camera rig and HUD layout are unchanged in this pass (the debug
overlay gained one line: live draw calls). All changes are in `src/world`
plus `src/config.ts` values (`grass`, `atmosphere`).

- **Terrain**: multi-octave heightfield now has rolling hills, two ridges
  (NE + NW), a finer detail octave, and a broad shallow **valley** easing
  into the flat village green at spawn. Vertex colours blend smoothly by
  height/slope/moisture: seabed → sand → grass → forest floor → earth →
  rock → scree, with no hard band edges.
- **Grass**: one `InstancedMesh` pool of 9,000 tufts (`world/grass.ts`),
  denser near the player and thinning to the rim of an 85 m disc; re-scatters
  around the player as they travel. Tufts only land on grassy, gentle,
  above-water ground. Wind sway is a vertex-shader patch
  (`CONFIG.grass.windStrength` / `windSpeed`) phased per instance so gusts
  ripple instead of moving in lockstep.
- **Props**: trees are layered (4-tier pines, branched broadleaf) with
  per-instance tint + tilt; rocks spawn in clusters of 2–3; huts sit on the
  lowest sampled footprint corner with a stone footing and dirt apron —
  and all 7 huts merge into a single draw call.
- **Atmosphere/light**: exponential fog is **height-attenuated** on the
  ground-covering materials (`world/heightfog.ts`): valleys haze over,
  ridge tops stay clear. The sun arc is lowered (`sunElevationScale`)
  for longer shadows, the sun colour is warmed, hemisphere ground is
  cooler for contrast, and ACES tone mapping (`core/game.ts`) keeps
  colours from washing out. Sky dome gradient + sun glow unchanged in form.

**Draw calls (measured):** the whole scene is **51 meshes** (11 instanced:
6 tree variants, shrubs ×2, rocks, grass, flowers ≈ 10,500 instances,
plus merged cloud decks; ~1.3M triangles worst-case incl. hidden grass samples),
so a frame costs roughly **60–75 draw calls** for the scene itself in the
valley. The cinematic post chain adds its internal passes on top (Phase 1.8);
outer chunks add ~5 draws each (terrain, 2 tree LODs, rocks, near flowers) —
worst case ~35 loaded chunks keeps the total under ~400. Live numbers are in
the debug overlay (`DRAW`, `POST`, `CHUNKS` lines).
Read the exact live number in the debug overlay (`DRAW calls N`, backquote
toggles). Budget: 60 fps desktop, 30 fps mid-range Android.

## Scale rules (Phase 1.6 — grass / huts / terrain surface)

- **Player height = 1.8 units is the base reference.** Nothing is scaled
  from arbitrary numbers anymore.
- **Grass**: each tuft is 7 curved, segmented blades with per-blade tilt;
  blade heights 0.34–0.86 in geometry (world ≈0.3–0.9 after instance scale),
  dark base → lighter tips. Density is full within 60 m of the player,
  thins to zero at 80 m (`CONFIG.grass.denseRadius` / `radius`); bare near
  the path (2.8 m), huts, boulders and steep slopes. Wind bends blades via a
  layered-sine noise in the vertex shader, and blades brush aside within
  1.5 m of the player/horse. Ground moisture drives the instance tint
  (straw on dry ground, lush green when wet); ~46 static flower clumps.
- **Huts**: footprint 5×4 m, walls 3 m, total ≈5.4 m ≈ **3× player height**,
  roof overhangs walls by 0.8 m with a curved layered-thatch profile,
  stone base 0.3 m + dirt apron, light-brown vertical-plank walls,
  sliding door, warm paper windows, porch posts and a low fence.
  Clusters of 2–4 (village 4, forest 3, coast 2), ≥15 m from spawn, each
  rotated to face the dirt path; grounded on the lowest footprint corner.
- **Dirt path** (`world/path.ts`): one main route (south coast → village →
  forest huts → NW spur) + NE ridge and SE coast branches. Terrain vertex
  colours blend a soft dirt edge into a worn dark centre and the mesh sits
  ~0.08 m lower on the path. Grass keeps clear of it.
- **Terrain surface**: a second detail-noise layer adds dry-earth patches
  (arid) and dark moss (near water, wet), plus a repeating grain texture
  for walking-distance detail. Rock outcrops (2–3 per cluster) sit on
  steep slopes.

## Valley environment (Phase 1.7)

The island is now a **mountain valley ~1.5 km wide**, open to the south:
a gently undulating meadow floor (2–14 m, tilting down southward) with
ridges rising on the east, west and north to **200–300 m** (soft-capped),
five named peaks with rocky fbm breakup, and exposed rock faces above
~55 m (darker base, pale crest edges, scree fans at slope bottoms).
Heightfield peaks are masked off over the meadow core so their skirts
never flood the valley floor.

- **Stream + lake**: a carved channel winds from the north headwall
  through the meadow to a lake basin in the south (`world/heightfield.ts`
  `STREAM_POINTS` / `LAKE`). A reflective ribbon follows the channel and
  a disc fills the lake (`world/terrain.ts`).
- **Grass**: 9 curved blades per tuft (wider, lighter — reads as clumps,
  not spikes), 6,000 instances re-scattering around the player, full
  density to 70 m, thinning to zero at 120 m. Wind = layered-sine noise
  in the vertex shader; blades brush aside near the player/horse.
  Flower patches cluster on the detail-noise field and along the stream
  banks (blue / orange / white / red).
- **Trees & LOD**: zoned placement — broadleaf on the valley floor and
  along the stream, conifers on the mid-slopes, **nothing above the
  95 m rock line**. 4 detailed variants near the valley centre grade to
  2-piece simple variants beyond 520 m (distance-graded LOD, all
  instanced). Shrubs ring the mountain base; red-berry bushes favour
  the stream banks.
- **Instancing everywhere**: terrain 1 draw, water/stream/lake 3,
  trees 6, shrubs 2, rocks 1, grass 1, flowers 1, huts 1 (+1 windows).
  Player/horse/HUD/controls/camera untouched by this pass.

## Golden hour & cinematic grade (Phase 1.8)

Default time is now **golden hour** (`config.day.time = 0.70`, sun ≈15°
up, warm, long soft PCF shadows). Player character, camera rig and HUD
layout are unchanged (the debug overlay gained one POST cost line).
One controls bug was fixed on the way: the camera screen-right vector was
exactly negated, so D walked screen-left (and the horse turned left);
`rightXZ` is now forward×up. S was already camera-relative correct.

- **HDRI sky light**: `world/sky.ts` builds a 1024×512 half-float equirect
  env at boot (self-authored procedural gradient + hot sun disc — no
  downloaded asset, zero file weight) and installs its PMREM as
  `scene.environment`, so water/rock/props get real sky reflections and
  soft sky fill. Strength: `config.sky.environmentIntensity`.
- **Atmosphere**: height fog now also pools on the valley floor and along
  the stream corridor (per-fragment distance to `STREAM_POINTS`), thinning
  on the slopes and fading distant peaks to blue-grey. Soft cloud decks
  (one merged draw, alpha planes) drift slowly over the summits.
- **Materials**: terrain carries a repeating noise normal map; stream
  banks are wet rock — darker in the vertex colours and shinier via a
  roughness patch near the stream. Ocean/stream/lake are
  MeshPhysicalMaterial with clearcoat, env reflections and drifting
  normal detail. Props material is double-sided (thatch shells can no
  longer vanish from above).
- **Grade + bloom** (`world/post.ts`): RenderPass → UnrealBloom →
  cinematic ShaderPass (warm highlights, teal shadows, gentle contrast +
  saturation, soft vignette) → OutputPass (ACES + sRGB). Fully switchable
  from `config.post` (`enabled`, `strength`, `bloom`, thresholds…);
  `enabled:false` renders direct. The chain's ms cost is shown live in the
  debug overlay (`POST grade+bloom N ms`). On low-end devices (few cores /
  low memory / small coarse-pointer screens) bloom auto-disables and the
  pixel-ratio cap drops — grade only.
- **Grass**: 11 narrower, more-arched blades per tuft and near-white
  instance tints (7,200 tufts): reads as a soft meadow carpet in golden
  light instead of dark spikes.

## Streaming world expansion (Phase 1.9)

The valley is the centre of a much larger world. The central 2048 m square
keeps its legacy terrain mesh and all Phase 1.7 placement; beyond it the
world streams in **256 m chunks** (`world/chunks.ts`, `CONFIG.chunks`):

- **Chunking**: grid aligned to the central square (outer chunks butt
  against it with matching 8 m vertices). A chunk loads when its rect is
  within **800 m** of the player and unloads beyond **960 m** (hysteresis).
  At most **1 chunk builds per frame** (nearest first), so loading never
  freezes the game; height/stream fog covers the load seam.
- **Seeds**: each chunk's scatter is generated from
  `chunkSeed(cx, cz)` (world seed xor chunk coords, hashed) via mulberry32 —
  the same `(cx, cz)` always produces the same spots, trees and rocks.
- **Per chunk**: terrain mesh (biome colours from the same height/slope/
  moisture fields), instanced trees, instanced rocks, and instanced flower
  patches in the near band. Grass stays a single player-following instanced
  pool (7200 tufts, nothing beyond 120 m, smooth thinning): a static
  per-chunk scatter cannot hold walking-distance density at sane instance
  counts, and the pool works identically in the valley and the chunks.
- **Heightfield**: the baked grid now spans 4096 m at the same 8 m step
  (central points are bit-identical, so the valley is unchanged); beyond
  2048 m the analytic extension evaluates directly. South of the lake the
  meadow/stream corridor continues ~2 km to a distant ocean falloff, and
  the ridge masses continue east/west/north. Actor bound is now 2000 m.
- **Tree LOD (3 bands by distance)**: detailed (<300 m) → mid (<620 m,
  3-tier pines / 4-clump broadleaf) → simple (>620 m, 3-part silhouettes).
  Outer chunks rebuild their tree meshes when they cross a band; central
  trees use the same bands measured from the valley centre.
- **Horizon**: when chunks end (~800 m), a far ocean disc and a jagged
  silhouette-ridge ring (snapped to the chunk grid, follows the player)
  fill the view so there is never a visible world edge. The sky dome and
  cloud decks also follow the player.
- **Visual fixes**: grass blades are wider with a gradual taper and deeper
  tip flop (soft clumps, sway kept); trees grew fuller (6-tier pines with
  skirts, 8–9-clump broadleaf canopies on real branches, varied heights);
  sun bloom is tamed (threshold 1.0, strength 0.18, smaller sky-sun core)
  so the horizon keeps its colour; hut thatch is one clean ridge→eave
  gradient instead of alternating strand bands.
- **Debug overlay** gained loaded-chunk and visible-instance counts
  (`CHUNKS loaded N · instances M`).

## Realism kit pipeline (Phase 1.10)

Rendering/lighting only — player character, controls, camera rig logic,
HUD, game rules, physics and chunk/world code are untouched.

- **Kit vendored**: `src/render/kit/{look,sculpt,steel,person,car}.js` are the
  original files from github.com/junaedkhandakar/game-dev-skill (kit code free
  to use/modify commercially; Poly Haven/ambientCG scans CC0, three MIT),
  copied byte-for-byte — not retyped. Only `look.js` is wired in this pass
  (`look.d.ts` adds types). `docs/make-it-realistic.md` was not present in the
  repo at implementation time, so the kit was taken from its source repo.
- **Renderer**: `antialias:false` (Look's target carries 4× MSAA), pixel
  ratio ≤2 desktop / ≤1.5 mobile. The old grade/bloom EffectComposer chain
  (`CONFIG.post`) is replaced by kit `Look` (contact AO, volumetric height
  fog + shafts, bloom, flare, AgX out); cost shows as `POST look N ms`.
  Perf levers if slow, in order: shadow map size → Look steps → pixel ratio.
- **Sky/sun**: `sky('table_mountain_2_puresky', {to:-2.3562, sunPower:2.5,
  shadow:45})` — sun ~7° up in the photo, placed front-left (north-west) of
  the start view, matching measured shadows; `sun.follow(player)` every
  frame; gradient dome/sun-disc/procedural env/cloud decks removed. Scans
  load live from Poly Haven in dev; final build packs `assets.js` (<25 MB).
- **Ground**: kit `surface()` world-scale scans — `grass_ground` (meadow +
  all chunk terrain) and `farm_soil` (dirt-path triangles on the valley
  mesh), one shared material instance per type; biome vertex colours fade
  85% to white (≤15% tint) so grass stays dull, not saturated.
- **Look values**: exposure 1.05, contrast 1.25, saturation 1.0, bloom 0.12,
  flare 0.6, fog 0.0012, fogTop 40, fogColor '#fff', steps 12, ao 1,
  aoSize 0.7 (all in `CONFIG.look`).

**look.check status**: wired in `LookPost.render` — runs once after the
first frame against the player (`person:true`), logs to console and
exposes `window.__lookCheck`. It could not be executed in the build
sandbox (no WebGL browser; Poly Haven unreachable from the sandbox
network), so the browser result is pending first user run. Known items
to expect/verify there (kit rules say player 1.75 m; our frozen placeholder
is ~1.9 m with hat, and the start view sees its shaded back against the
front-left sun — if `HERO DULL`/`HERO TOO DARK` fires, round-2 fixes are
sun azimuth/exposure in `CONFIG.kit`/`CONFIG.look`, not character changes).
Offline, the sky falls back to a dim hemisphere fill and ground scans
simply stay untextured until the network returns.

**Blender note**: no Blender binary exists in the sandbox (checked), and
the instruction file's intended route is scanned assets, so the
environment is built from CC0 photogrammetry scans via the kit rather
than .blend files. A Blender bake (huts/hero rocks → GLB) remains possible
as a later phase without touching gameplay code.

## Phase 1.11 — realistic vegetation & rocks (trees/grass/rocks rebuild)

Replaced the cartoon primitives (icosahedron canopies, cone grass, smooth
sphere rocks) with original procedural components in `src/world/trees/`,
`src/world/grass/` (rewritten) and `src/world/rocks/`. Lighting/HDR sky/fog
and the kit `Look` pipeline are untouched, as are player, controls, camera
rig, HUD and game rules.

- **Trees**: tapered bent tube limbs (3 branching levels, kit `pine_bark`
  scan, dark twisted read). Blossom: ~400 crossed alpha-tested blossom
  cards per tree (original canvas texture, 12–20 five-petal flowers with
  darker pink centres on white/pale-pink, sparse at the rim so sky shows
  through). Weeping purple: 64 hanging strand ribbons (#8a4fc4→#c58ae0)
  with soft green leaf cards between. Pine: 16 drooping needle-card rings
  on a thin trunk. 3 variants per type, scale 0.7–1.4, random yaw. LODs:
  full / mid (fewer cards) / crossed silhouette billboards. Chunk bands are
  now player-distance: full <60 m, mid <150 m (`CONFIG.veg`); the static
  central-valley props keep their 300/620 m bands. Crown sway runs on a
  shared shader clock (`updateTreeWind`, driven from game.ts); trees use
  alpha-tested depth materials so card shadows aren't solid quads. No
  exposed spheres/cones — primitives are always covered by cards/limbs.
- **Grass**: 7,200 instanced tufts × 9 curved tapered 3-segment blades
  (0.55–1.15 m, straw-yellow tips over olive bases, occasional pale patch),
  pooled around the player in ONE InstancedMesh. Full density inside 25 m,
  dither-fade thinning to zero at 62 m in the shader; only tufts beyond
  48 m recycle (into the fade ring) as the player travels, so the ground
  underfoot never pops. Vertex-shader wind: travelling gust wave + fast
  local flutter; blades bend away from the player within ~1.5 m. White
  wildflower sprigs (3 thin stems, 5-petal heads, yellow centres) at ~1 per
  12 tufts = 600 instances, same wind/fade. Placement avoids the dirt path,
  water, steep slopes and obstacle footprints. A player-following pool is
  used instead of per-chunk instances on purpose: walking-density grass in
  static per-chunk scatters would need hundreds of thousands of instances;
  the pool guarantees the same density/fade rules everywhere, and tuft +
  flower counts are included in the debug overlay's instance total.
- **Rocks**: noise-displaced boulders at real size (1–3 m, half-sunk so
  ~1/3 is buried) with moss vertex-painted on upward faces and the kit
  `rock_face_03` CC0 scan; squashed far chunks for steep slope outcrops;
  2–4 small stones scattered at every boulder base. Deterministic
  procedural geometry is the baseline (no network dependency, identical in
  headless tests). The kit's scanned `model('boulder_01')` / `model('rock_07')`
  GLBs are deliberately NOT the baseline — they stream over the network and
  would break the offline deterministic build; swapping them in later is a
  drop-in at the rocks module if desired.

Deviation/constraint notes:
- No Blender binary in the sandbox (unchanged from the Phase 1.10 note):
  everything above is procedural Three.js geometry + original canvas
  textures + CC0 kit scans. No photo/screenshot/game asset was copied.
- `look.check(player, {person:true})` remains pending a real browser run
  (sandbox has no WebGL; Poly Haven unreachable from here). New pending
  browser checks from this phase: blossom/weeping silhouettes and grass
  readability at phone size, draw calls (target <400; the overlay shows
  live calls + instance totals), and 30 fps on mid-range Android.

Verified headless (tsx harness, 27/27): spawn height 2.20 m unchanged; all
3 tree kinds × 3 LODs build grouped, finite geometry (blossom full
11,625 verts ≈ 3.9k tris, weeping full 3 groups incl. leaves, pine rings
top out at 8.4 m); deterministic boulder/moss/stone geometry; tuft = 162
verts, maxY 0.95 m; wildflower sprig = 189 verts; central props build 15
tree instanced meshes + 9 rock/moss meshes, 122 obstacles; grass pool
recycles around a travelled focus; outer chunks at the south focus:
36 loaded / 7,056 instances / 205 chunk tree meshes. `tsc --noEmit`
clean, `npm run build` passes.

## Phase 1.12 — solid 3D trees (cards removed), denser world

User feedback on Phase 1.11: the card-based trees read as glitchy flat
quads up close (screenshot of a weeping tree: solid green squares, thin
confetti strands), the world felt sparse, and trees should be bigger.
The grass was explicitly approved and frozen.

**Asset note**: no 3D asset file actually arrived — the uploads folder
contained only PNG screenshots, and the vendored kit's `model()` map has
no tree slug. So instead of an external asset, all card trees were
removed and replaced with **solid 3D procedural trees** (below). If a
real GLB is uploaded later, it drops into `src/world/trees/index.ts` at
the builder functions without touching scatter/LOD code.

- **Trees rebuilt as pure 3D geometry** (canvas card textures, silhouette
  billboards and alpha-tested shadow hacks deleted):
  - Limbs: tapered bent tubes, 3 levels, kit `pine_bark` scan (unchanged).
  - Canopy: noise-displaced icosahedron puffs (detail-1 for full LOD,
    detail-0 for mid/far) with per-vertex shading — blossom clusters
    (72 puffs, white→pale-pink, darker pink cores, sparse rim, ~8k tris),
    weeping crown puffs (green) + 56 hanging chains of elongated purple
    3D puffs (#c58ae0→#8a4fc4), pine tier puffs (9 flattened tiers +
    drooping ring puffs, ~2k tris). Far LOD = coarse solid puffs on a
    simple skeleton (no billboard cards anywhere).
  - One shared vertex-coloured foliage material (height-weighted wind
    sway retained), groups [bark, foliage] for every kind.
  - **Bigger**: authored heights blossom ~9.6 m, pine 10.2 m, weeping
    canopy ~12 m wide; instance scale raised to 0.95–1.6 in both central
    props and chunks (heroes to ~16 m).
- **Denser world**: chunk trees 110→140 per chunk; `props.rocks`
  280→340. (Central `props.trees` was already 2200; bigger solid canopies
  fill the view now.)
- **Grass untouched** per instruction — same tuft geometry, shader,
  placement and fade. Only the pool count rose 7200→12000 for density;
  wildflowers auto-scale with the 1-per-12 rule (600→1000 instances).

Verified headless (27/27, expectations updated): all kinds × LODs are
2-group finite geometry (blossom full 24.1k verts, weeping full 27.0k,
pine full 6.1k, pine far 426); tuft geometry identical (162 verts,
maxY 0.95 m); grass pool 12,000 tufts recycles around a travelled focus;
36 outer chunks / 8,189 instances at the south focus. `tsc` clean,
`npm run build` passes.

Pending browser check: new canopy look at phone size, and fps/draw calls
with the denser scene (overlay) — if Android struggles, first lever is
central full-band radius (300 m), not the grass the user froze.

## Phase 1.13 — dense-card foliage v3 (puffs removed), asset-file clarification

User feedback on Phase 1.12: the solid puff trees read as cartoon balls
(screenshots: faceted white spheres, pink sausage strands). v2 approach
abandoned. Also clarified: despite the user's belief, **no 3D asset file
ever arrived** — `/tmp/arena-coding-uploads/` contains only PNG
screenshots (reference set + image-1..9), the repo has no `.glb`/`.obj`,
the kit `model()` map has no tree slug, and the two old zips in the repo
root are unrelated anime-character models (Goku FBX, Gojo Blend). If the
user re-attaches an actual `.glb`, it can be swapped into the three
builder functions in `src/world/trees/index.ts` (scatter/LOD/instancing
code unchanged) — GLTFLoader via `three/addons`, normalize to ~10 m,
tag meshes by kind/variant and hot-swap geometry/materials preserving
instance matrices.

Until then the trees use the established game-foliage technique at the
correct scale (the v1 failure was oversized, sparse-textured cards):

- **Blossom**: 850 crossed clusters (3 quads each) of 0.32–0.58 m cards;
  canvas texture packs ~125 small five-petal flowers + buds on a leafy
  backing with a soft, irregular alpha silhouette and sparse rim — crown
  reads as a soft photographic mass with sky gaps. Full ≈ 7.4k tris.
- **Weeping**: 72 anchors; each strand is two crossed tapered ribbons
  with a raceme canvas texture (~950 tiny purple blooms, lighter at top,
  deep violet at the tip, green flecks at the crown end) and pendulum
  wind (sway grows toward the tip); 420 dense leaf-cluster cards
  (textured, not solid quads) through the crown.
- **Pine**: 15 rings × 12 positions × crossed drooping needle-spray
  cards (420-stroke canvas texture).
- Limbs unchanged (tapered tubes + kit bark scan), trees kept big
  (authored 9–13 m wide canopies; instance scale 0.95–1.6 from 1.12).
  Far LODs remain coarse solid puffs (technique invisible at 150 m+).
- Grass untouched again (user-frozen): 12,000 tufts, same geometry/
  shader; wildflowers 1,000.

Verified headless (27/27): groups blossom/pine 2, weeping 3 (far 2);
blossom full 22,125 verts h=10.3 m, weeping full 10,845 h=9.2 w=13.3,
pine full 4,446 h=10.5; grass/tuft checks identical to 1.12; 36 chunks /
8,189 instances. `tsc` clean, build passes.

Pending (browser, user's phone): v3 canopy look close-up and density at
distance; fps/draw calls with 12k grass + dense trees. If close-up cards
still read flat, next lever is card count/size balance, NOT a return to
puffs.

## Phase 1.14 — pink trees removed; tall dense grass; valley filled

User feedback on Phase 1.13 (screenshot): the white blossom trees look
right and must not be touched, but the pink/purple weeping trees are
"too much" — remove them entirely. And instead of more tree experiments:
grass taller + denser everywhere (ground barely visible), and the whole
valley filled with trees as far as the eye can see.

- **Pink weeping trees deleted** — builder, raceme/leaf textures and
  materials removed from `src/world/trees/index.ts`; scatter assignments
  in `props.ts`/`chunks.ts` now grow blossom (or pine on high ground) at
  those spots. The blossom builder/scatter code is byte-identical
  (headless: blossom full still 22,125 verts) per instruction.
- **Grass taller/denser** (latest instruction supersedes the 1.12 freeze):
  blades 0.85–1.65 m (tuft maxY 1.37 m), 11 blades/tuft, pool 16,000
  tufts, full density to 42 m thinning to zero at 80 m; wildflowers
  auto-scale to ~1,333. Same wind/bend/fade shader family, same
  placement rules (path/water/slope/obstacle avoidance).
- **Valley filled**: central `props.trees` 2200→3000, chunk trees
  140→175 per chunk. Instance counts: 36 outer chunks / 9,415 instances
  at the south focus (was 8,189); central tree meshes 15→10 (weeping
  gone) at the same draw-call footprint.

Verified headless (23/23; weeping checks removed with the kind):
blossom/pine LODs unchanged, tuft 198 verts maxY 1.37 m, grass pool
16,000 recycles around a travelled focus, chunks stream with blossom +
pine only. `tsc` clean, build passes. Browser fps/draw calls to confirm
on the user's phone (screenshot showed 145 calls at 1.13 density).

## Phase 1.15 — quality presets (low/medium/high), auto-detect, live switch

Performance pass only — visuals/player/controls/camera/HUD/rules unchanged.
Preset table lives in `CONFIG.quality`; runtime state + GPU detection in
`src/core/quality.ts`. Auto-pick at startup from the WebGL renderer string
(Intel → low, NVIDIA/RTX/GeForce → high, else medium). **P key** cycles
low→medium→high live (debug overlay shows `LOW/MEDIUM/HIGH` next to fps,
plus frame ms; the POST line already shows Look ms).

| lever | low | medium | high (= current look) |
|---|---|---|---|
| pixel ratio | 1.0 | 1.25 | 1.5 |
| Look shaft steps | 8 | 12 | 16 |
| shadow map | 1024 | 2048 | 2048 |
| bloom resolution | 0.5× | 0.75× | 1.0× |
| grass tufts (pool) | 2,400 | 8,000 | 16,000 |
| grass blades/tuft | 7 | 9 | 11 |
| grass fade (full→zero) | 16→30 m | 30→45 m | 42→80 m |
| tree LOD (chunks) | full<40 m, billboards beyond | 60/150 m | 60/150 m |
| central valley bands | 40/70 m | 300/620 m | 300/620 m |
| chunk instance stride | every 3rd | 1 | 1 |
| blossom petals | off | on | on |

Implementation notes:
- Grass stays ONE InstancedMesh pool (never per-tuft meshes); capacity is
  the high budget (16,000) and presets set the active window + swap among
  three cached blade-count geometries + fade uniforms. A preset switch
  re-farms the active window around the player (one-off hitch on P press).
- Trees were already instanced per variant with shared materials
  (bark + one card material per kind). Low adds crossed silhouette
  **billboard** builds (`buildBlossomBillboard`/`buildPineBillboard`)
  for the far band, plus stride thinning of chunk tree/rock/stone spots
  and an immediate rebuild of loaded chunks + central props on switch.
- Look steps live-switch: the kit bakes STEPS as a shader define on its
  raymarch material (`mHalf`); we mutate the define + `needsUpdate`.
  Bloom scale is enforced after `Look.size()` (which early-returns when
  the buffer size is unchanged, so the scaled bloom persists).
- Foreground grass: tuft shader now multiplies the distance fade by
  `smoothstep(0.25, 1.5 m, camera distance)` — grass at the lens dissolves
  gradually instead of blocking the player.
- Blossom petals: new ambient `src/world/petals.ts` (260 instanced folded
  petals tumbling down around the player, one draw call, medium/high only).

Measured headless (tsx harness, 35/35; south focus, 36 chunks loaded):
high = grass 16,000 + flowers 1,333 + chunk instances 9,415 → **26,748**;
low = grass 2,400 + flowers 200 + chunk instances 3,264 → **5,864**
(under the 6,000 target). Pre-cull outer-scene draw groups are 572 on
both presets (stride cuts instances, not mesh count; on-screen calls are
frustum-culled per chunk and must be read from the overlay in-browser).
`tsc` clean, build passes.

**FPS verification pending on real hardware** (no WebGL/GPU in the
sandbox): targets are 30 fps on the dev laptop's Iris Xe at 1280×720 on
low (auto-selected there via the Intel string) and 60 fps on an RTX 3050
on high. To verify: open the game on the laptop, read FPS/ms + DRAW calls
in the overlay, press **P** to cycle presets and compare. If low still
misses 30 fps, next levers in order: shadow 1024→512, grass tufts
2400→1600, central bands 40/70→30/50, flowers off on low.

Deviation (deliberate): spec listed 12 blades / 60 m grass on high, but
"high must look the same as the current version" wins — high keeps the
current 11 blades and 42→80 m fade, only gaining steps 12→16 (≥ current
quality) and petals. The GoT art-direction notes (layered foliage,
palette, ground patch mix, ridge layers, ambient birds/dust) are a
separate future art pass; this step changed no look values.

## Phase 1.16 — visual regression undone; presets restricted to count/distance/shadow/PR

Phase 1.15's preset application changed the approved look on the user's
machine: GPU auto-detect picked LOW (Intel string), which silently meant
central LOD bands of 40/70 m (bare-branch trees near spawn), billboard
far trees (flat cut-outs at mid-distance), and 7-blade/2,400-tuft/30 m
grass (short, sparse, shore/water edge exposed as a glossy puddle).
Tree/grass/ground *generator code* from 1.14 was fine — the preset
wiring was the regression. (Verified: terrain/ground files were
byte-identical between fd62341 and 0c17667.)

**Saved reference**: the last approved commit is `fd62341` (Phase 1.14),
permanently in PR #2's history. This Arena session cannot create/push
other branches, so no `good-visuals-v1` branch was made from here —
branch from fd62341 on GitHub if a separate visual baseline is wanted.

Restore + rule enforcement:
- `trees/index.ts`, `grass.ts`, `props.ts`, `chunks.ts`, `post.ts`
  restored wholesale from fd62341 (billboard builders, blade-count
  swaps, petals system and the foreground camera fade from 1.15 are
  gone; `src/world/petals.ts` deleted).
- New preset rule: a preset may change **only** instance count, draw
  distance, shadow size, and pixel ratio. Tree LOD bands are fixed at
  the approved values on every preset (chunks 60/150 m, central
  300/620 m) — near trees always carry the full crown, and there is no
  billboard LOD anywhere. Grass tuft geometry is identical on all
  presets (11 blades, 0.85–1.65 m); presets change only the active
  tuft count and the fade radii. Look steps/bloom stay at the approved
  CONFIG.look values (12 steps, full bloom) on every preset.
- Kept from 1.15: preset table + auto-detect (Intel→low etc.), P-key
  live switch, sky shadow-size lever, chunk stride (density only),
  debug overlay preset/fps/ms display. FPS/instance numbers from 1.15
  remain recorded above and still hold (low total 5,864 instances,
  high 26,748 — re-measured identical after the restore, since the
  surviving levers are the same count/distance ones). No further
  optimisation this step, per instruction.

Verified headless (28/28): blossom/pine geometry identical to 1.14
(full 22,125 verts), tuft 198 verts maxY 1.37 m on every preset, grass
count follows preset (2,400 low ↔ 16,000 high), chunk instances
9,415 high → 3,264 low via stride only, central tree meshes 10.
`tsc` clean, build passes. Screenshot confirmation from the user's
same position is the remaining Done-check (browser-only).

## Phase 1.17 — real animated samurai player (replaces capsule placeholder)

`src/player/player.ts` rewritten around the vendored kit `person()` sculpt
(1.8 m skinned human, named bones) dressed to the four-view reference sheet:
topknot + hairpin + temple strands, stubble beard shell + moustache, brows,
blinking/gazing eyes, navy wrapped coat, lamellar shoulder guards (3 tiers),
forearm guards, knee/shin guards with blue cord bands, leather chest plate
(open front) + diagonal strap, rope belt with 3-segment free ends, wide
trousers with dusty gathered hems, bare feet + straw sandals, katana slung
diagonally on the back, short sword at the left hip (left hand rests toward
its grip at idle). Canvas-procedural textures: skin pores/redness, cloth
folds, scuffed leather, lamellar lacing/rivets, combed hair. Kit boots/soles
and duplicated hair-shell layers are trimmed after build; sculpt detail 2.5
keeps the whole character at **13,098 triangles** (budget ~15k), shadow
casting on. If the sculpt ever throws, the old capsule builds as fallback.

Movement physics is byte-for-byte the previous logic (speeds, accel, jump,
slope slowdown, obstacle push-out, horse mounting). Only presentation is
new, all values in `CONFIG.playerAnim`:
- **Foot-locked gait**: two-bone IK with world-space foot plants. The gait
  phase advances by centimetres actually travelled (+ turning), so a planted
  foot's target never moves in world space. Landing spots are predicted from
  velocity/stride/duty; hips drop over the stance leg (and dip further via a
  reach-assist on slopes) so plants stay reachable.
- States idle/walk/jog-sprint/turn/jump/land blend over ~0.25 s: hip sway +
  drop over the standing leg, ~6° shoulder-vs-hip counter-rotation, lagged
  arm counter-swing, sprint lean ~11° with elbows bent ~81°, foot roll
  (heel-strike -> flat -> toe-off) and slope-aligned stance feet, air tuck/
  reach by vertical velocity, landing dip + arm flare.
- **Eyes**: blink every 2-6 s for 120 ms (lid squash, visible at phone
  size), saccadic small jumps, and gaze that seeks the camera inside 5 m
  and drifts back beyond it.
- **Cloth**: belt ends are spring-lagged chains driven by acceleration,
  speed and vertical velocity; they settle at rest. Swords and trouser hems
  sway subtly. Riding pose straddles the horse with hands to the reins.
- **Dev key V**: debug overlay shows both foot world positions and the
  planted drift in cm. The overlay STATE line now reports the animation
  label (idle/walking/sprinting/turning/jumping/landing/riding).

Verified headless (tsx simulation, 24 checks): rig/bones present, tris
13,098 < 15k, all meshes cast shadows, height 1.83 m, idle feet steady,
**planted-foot drift 0.00 cm** through walk (4.4 m/s), sprint (8.6 m/s) and
slope walking (target error ~0 too), turn/jump/land labels fire, blink
closes the eye (lid scale 0.09), gaze seeks then releases the camera,
riding leg/shin angles correct, dismount returns to idle. Existing world
harness still 28/28; `tsc` clean, build passes. Front/side/back screenshot
comparison against the sheet is the remaining check (needs a browser).

## Phase 1.18 — samurai fix pass: proportions, colours, armour emphasis

Fix pass only — controls/camera/HUD/world/rules untouched. Method: the
model was software-rendered (skinned geometry projected headlessly) next
to the four sheet views; every visible mismatch from that composite was
fixed and re-rendered:

- **Proportions**: root widened 16% x / 8% z (height stays 1.8 m) plus a
  bare-chest panel over the coat front, bare upper-arm shells (short-
  sleeve read) and wide gathered thigh shells tapering to the knee —
  the jacked sheet build instead of the slim sculpt.
- **Colours/materials**: coat navy-black `#1b2436`, trousers near-black,
  sash deep navy; cloth/leather/lamellar/skin/hair all gained bump maps
  from their canvas textures; coat/trousers/sash are now physical
  materials with sheen so dark cloth keeps a bright fabric edge against
  dark/misty backgrounds instead of flat grey; lamellar metalness and
  env intensity raised for worn edge highlights.
- **Armour**: shoulder tiers enlarged (3 stepped lamellar plates + cap),
  forearm guards extended elbow-to-wrist, chest plate widened with more
  wrap coverage, knee/shin guards enlarged, blue cord bands kept visible
  (slightly desaturated), lamellar hip flaps added below the belt.
- **Belt/swords/hair/face**: belt ends lengthened (~0.36 m of chained
  segments) and narrowed; knot enlarged. Back katana re-angled to the
  sheet rear view (handle at the right shoulder, tip past the left hip),
  grips changed from bright blue cord to dark leather. Topknot enlarged
  (bun + tie + pin, visible front/side/back) with shorter temple strands.
  Eyes enlarged with narrower white (stern), brows thicker and lower,
  beard alpha denser, mouth wider.
- **Tests** (headless simulation, 24 checks, all pass): 13,582 tris
  (<15k), planted-foot drift walk 0.06 cm / sprint 0.13 cm / slope
  0.20 cm (all <1 cm; tiny non-zero from the root scale in the reach
  assist), blink/gaze/ride/jump behaviour unchanged, world harness
  28/28, `tsc` clean, build passes.

Known remaining differences vs the painted sheet (accepted): face is
stylised low-poly at game distance; the back is covered by coat + chest
plate (sheet shows a bare back — the armour requirement wins); the chest
panel edge is visible where skin meets wrap cloth.

## Phase 1.19 — Mixamo character integration (assets in repo, real clips playing)

`src/player/mixamo.ts` + Player wiring: loads the Mixamo GLB with
GLTFLoader and the in-place FBX clips with FBXLoader through one
AnimationMixer (bone-name binding, flexible Mixamo/plain name matching).
State machine in `CONFIG.mixamo` (driven by player speed): idle <0.3 m/s
(+ turn-in-place via wish-vs-facing error), walk 0.3-2.5, run 2.5-5.5,
sprint >5.5 with Shift held; jump while airborne. 0.2 s crossfades;
walk/run/sprint playback rate scales toward speed/clipNominal so stride
matches ground speed. Clip -> state mapping (exact filenames expected in
`assets/mixamo/`, see its README): `Fight Idle To Standing Idle.fbx` ->
idle (standing tail looped), `Crouched Walking.fbx` -> walk, `Sprint.fbx`
-> run (slowed) + sprint, `Walking Left Turn.fbx` / `Running Right
Turn.fbx` -> turn-in-place, `Running Jump.fbx` -> jump, `Sprinting
Forward Roll.fbx` unused. FBX hip position tracks stay in skeleton units
(rescaled only on gross unit mismatch) and their XZ travel is pinned to
the bind spot — the clips turned out to carry forward root travel (see
fix pass below). The character is aligned
(toe direction -> +z) and scaled to 1.8 m. Movement physics, controls,
camera, HUD and world are unchanged; clips are in-place only.

Feet (clip-driven, spec step 4): after `mixer.update()` each foot whose
clip ankle is near ground level locks its world xz as a plant
(`Player.updateExternalFeet`); two-bone IK holds the ankle over the plant
at terrain height + measured ankle offset, slope-aware, and hips lower
when a plant is out of reach. Swing feet keep the clip pose — the samurai
gait targets do NOT drive Mixamo legs. Plant release uses the foot's
rolling stance level plus body-relative forward velocity (crouched-walk
shuffle steps lift the ankle only ~14 cm). Playback rates use per-clip
speeds MEASURED at load (median stance back-speed: walk 1.13 m/s,
sprint/run 4.88 m/s; CONFIG nominals are fallbacks). While airborne the
jump clip plays unobstructed. Riding poses the Mixamo legs/arms onto the
horse after the idle clip.

Blink method: **eyelid meshes** (small skin-coloured ellipsoids derived
from the head bone, scaled open<->closed every 2-6 s for 120 ms), unless
the GLB ships a blink/eyelid morph target, in which case that morph is
driven instead (auto-detected, logged at startup). Camera gaze within
5 m is a slight head turn (GLB eyes are textured, not separate eyeballs).

**Asset status: FOUND on `main` (repo root), moved into
`assets/mixamo/`.** The user uploaded the eight files via GitHub web UI
to the main root; merging `main` into this branch and `git mv`-ing them
put everything in place (root copies removed). Real-file validation
additions: the GLB is meshopt-compressed (`EXT_meshopt_compression`
required) — loader now sets `MeshoptDecoder`; it has **no morph targets,
so the eyelid-mesh blink method is the active one**; 24,780 triangles,
one skinned mesh, `mixamorig_*` bone names. FBX track names use
`mixamorigHips` (no underscore) vs GLB `mixamorig_Hips` — PropertyBinding
would find nothing, so the loader renames model nodes to the FBX track
naming before creating actions (headless binding test: 52/52 tracks
found). FBX hip tracks are in cm (~80-92) and auto-scale to the skeleton.
With files missing/corrupt the loader still warns and the procedural
samurai fallback keeps rendering/animating (headless suite 24/24 incl.
<1 cm planted drift, world harness 28/28, build passes and now emits
the GLB/FBX into `dist/assets`). Remaining check: in-browser console
`[mixamo] character ready` line + walk/sprint foot-drift readout (**V**)
on the real model.

**Post-merge fix pass (real-file headless validation):** the first merged
build never showed the character — five bugs found by loading the actual
GLB/FBX through the real pipeline in Node: (1) `trimClipStart` built
tracks with the wrong constructor signature `(times, values)` instead of
`(name, times, values)` → undefined values → whole load threw → samurai
forever; (2) the GLB skeleton is in cm under an 0.01-scaled `FBX_Root`,
but hips tracks were rescaled by a wrapper-space (metres) ratio → hips
at 0.01 m, character underground — now parent-space with a
gross-mismatch band only (pose heights like the crouch must not be
normalised away, or feet float); (3) leg lengths were raw cm vs IK
metres — now measured in wrapper space, ankle height measured at bind
(0.118 m); (4) the FBX clips carry forward root travel in hips XZ (foot
zRange 1.33 m walk / 2.94 m sprint per loop — NOT in-place as assumed) —
pinned to bind XZ so clips are truly in-place, Y authored kept; (5)
Mixamo foot-bone rest orientation is ~(−56°, 0°, 177°), not identity —
stance foot orientation now composes the slope euler with the measured
rest pose. Plus the foot-plant redesign above (clip-driven locks instead
of samurai gait targets, which had a different stride/duty and would
have stretched/slid the Mixamo legs). Flat-ground plant-lock simulation
of the exact lock/release logic: walk @1.13 and @2.0 m/s — plants always
reachable; sprint @4.88 m/s — ≤1 frame at 1.2 cm; sprint @8.6 m/s (rate
clamped at 1.7 vs 1.76 needed) — ≤1 frame at 3.2 cm. In-browser **V**
drift readout + phone screenshots still to confirm on the real model.
(Deployment: Vercel project `silk-city` created and linked to this repo —
`main` merges now auto-deploy to silk-city.vercel.app. The root-listing
screenshot that prompted this pass was the pre-merge state; all eight
files live in `assets/mixamo/` — no re-upload needed.)

## Phase 1.20 — timber-frame villages + valley from real elevation (real DEM)

Controls/camera/HUD/player/game rules UNCHANGED. Two workstreams:

**Part A — houses** (`src/world/houses.ts`, DEM mode only): four timber-frame
types (farmhouse/longhouse/cottage/storehouse, ~6x5 m, ~3 m walls) on a 0.44 m
stone plinth; posts every <=1.8 m, sill/mid/top beams; vertical weathered-plank
walls (kit surface `weathered_planks`, 2 m tile, world triplanar) with one light
plaster panel; steep curved roofs with 0.8 m overhang + ridge-end ornaments
(thatch = procedural canvas strand texture, tile = canvas shingles; variant 1
tiles show missing-tile underlay patches); sliding wooden doors 2.0x0.9; shoji
windows (warm paper glow); engawa veranda with railing + stone steps. Props per
house (stone lantern, firewood stack, barrel, hanging herbs) instanced
worldwide; soft contact-shadow decals under every house. Villages: 3 clusters
(5/4/5+ houses) ring dirt courtyards on flattened DEM pads — no floating
houses; well (village 0) and shrine (village 1) centrepieces; ring fences with
gaps where the dirt paths enter. Per-house yaw jitter + scale 0.95-1.08 +
weathering variants (mossy back wall, dark base); neighbours never share a type.

**Part B — real elevation terrain**: Camiguin ASTER GDEM 30 m (see README.md
attribution) converted offline to `assets/terrain/dem.bin` (int16 LE, metres
x10, 334x334 px = ~10x10 km at 30 m/px) + `dem.json` (D8 lowest-path river
polyline, 3 village spots, A* path connectors, peak). At startup
(`initDemHeightfield` in heightfield.ts, awaited in main.ts) the DEM bakes into
the same 8 m Heightfield grid: bilinear elevation x `verticalExaggeration`
(config, default 1.0) + small fBm noise between DEM points + shallow river
carve (2 m, fades above 350-650 m) + village pad flattening + ocean-apron edge
feather. 256 m chunks then build ALL terrain (steep faces use the
`rock_face_03` scan group; flat valley = meadow/dry earth; wet moss+sand near
the carved river; conifers below the 1220 m treeline, bare rock above; all
bands soft via BIOME in heightfield.ts). Spawn moves to the river-flank
village; bound/camera-far rescale for the 10 km window. **Missing/corrupt DEM
files fall back to the procedural valley + legacy huts with zero behaviour
change** (verified headless both ways).

Debug overlay: adds `HOUSES built N` (chunk count + draw calls already there).
Headless checks: parse/apply/bake (peak 1616.9 m, pads <0.2 m relief, river
carve +4.5 m below bank, chunk streaming ~11.5k instances around spawn, 15
houses/17 obstacles) + procedural fallback regression (3-group terrain, 9
legacy huts). In-browser visual pass still to confirm (sandbox has no browser).

## Phase 1.21 — physics & bug pass (collision, bounds, draw calls, stray column, horse hidden)

User review after 1.20: player walked through walls/fences/horse and floated
or sank vs the ground; draw calls ~750; a tall tan column stood next to the
character; the placeholder horse read as a legless blob with a floating
saddle. Scope freeze for this pass: no visual/lighting/grass/village changes —
collision, bounds, merging, hiding the horse, debug overlay only.

**Collision decision — custom AABB/circle system, no physics engine.**
`src/world/collision.ts`: capsule (r 0.35 m, config `player.radius`) vs a
16 m spatial hash of circle colliders (tree trunks r 0.32*s, boulders,
legacy props) and OBBs (houses, fence segments, horse body when it returns).
cannon-es was rejected: the ground is an analytic heightfield and the
controller is kinematic (velocity + heightAt snap is the "raycast down" — it
samples the exact surface the mesh renders); a rigid-body engine would fight
the heightfield/step/slope rules for zero gameplay gain, and its weight
hurts the low preset. Player movement now sweeps in <=0.15 m substeps so a
sprinting frame cannot tunnel through a thin fence. Step-up 0.35 m; slopes
steeper than ~45 deg slide sideways instead of climbing. Each collider has
a world-space `topY`: feet above `topY - 0.55` skip it, so 1 m fences are
jumpable while house walls (topY = roofline) never are. Houses: body OBB +
two front-wall OBBs flanking a 1.0 m door gap (doorX = 0.18*w, matching the
prop placement). Chunk trees/rocks register with their chunk key and
unregister on unload, using the SAME stride filter as the meshes (no
invisible walls on low). Legacy procedural fallback registers its obstacle
list as circles.

**Feet-on-ground fix.** The visible terrain mesh was coarser than the
heightfield the feet snapped to (chunks 8 m vertices, central mesh 256 seg ≈
8 m), so on slopes the feet visibly floated/sank by up to ~1 m. Chunk terrain
is now 4 m vertices (`chunks.terrainSegments: 64`) and the procedural central
mesh 384 segments (~5.3 m). Near spawn (village pad) deviation measured 0.00 m
headless over a 3 s walk.

**Position bug root cause.** The debug reading (x -4120, z -1836, y 170) is
only ~27 m from the DEM spawn (-4095, -1845, elev 171) — the player had NOT
teleported; that is simply where walking (or a short fall-slide) ended, one
metre under the pad surface because of the mesh-resolution mismatch above.
Real defects found and fixed: (1) the soft bound silently scaled position
with no feedback — it is still a hard clamp at `world.bound` (5600 DEM /
2000 procedural) but now flags `boundsHit` in the overlay and logs nothing
extra (clamp + visible flag); (2) there was no fall-through protection —
now, if the feet end up > `player.fallDrop` (2 m) below the surface (checked
BEFORE the landing snap, which would otherwise hide it), the player respawns
at the last valid grounded spot with a console warning; (3) a floating
origin was added exactly as spec'd: gameplay keeps world coordinates, but
past 1 km from the current origin the scene is re-anchored (snapped to 16 m)
and the camera (a scene child) shifts with it, keeping render-space numbers
small.

**Stray tan column — identified.** Not a bad-scale mesh: headless bounding
boxes of every tree/rock geometry (all LODs) are sane. It was the far-LOD
pine trunk at close range: chunk LOD bands were keyed by distance to the
chunk CENTRE, so a tree at a chunk's near edge rendered as a far "puff on a
stick" (bare 10 m trunk + puff blob) while the player stood beside it —
reading as a tall tan column. Bands are now keyed by RECT distance to the
chunk (the same metric that loads chunks), so near-edge trees always show
full LOD at close range.

**Draw calls (~750 -> target <150 on low).** Three structural cuts, no
visual change: (1) trees/rocks moved from per-chunk InstancedMeshes to
GLOBAL pools — one InstancedMesh per tree variant (kind x band x seed = 18)
and per rock variant (body/moss/stones = 9), rebuilt on chunk/band/preset
change; (2) draw distance became a preset lever (`chunkLoadRadius`:
low 560 / medium 700 / high 800 m — high still equals the approved look);
(3) houses were already instanced per part per type scene-wide (Phase 1.20),
fences one merged mesh, grass/flowers are single player-following pools —
unchanged. Terrain stays per-chunk (3 material groups each). Expected low
total: terrain ~55-70 + trees 36 + rocks 9 + houses (frustum-culled) +
grass/flowers/sky/post ≈ 130-150; the overlay `DRAW calls` line is the
in-browser proof (no GPU in the sandbox to measure it headless).

(Perf side-effect handled in passing: the finer 4 m chunk mesh tripled
per-vertex `distToStream`/`distToPath` work during chunk builds (~102 ms ->
~38 ms measured headless) by gating those calls per chunk rect with an exact
segment-rect distance — identical colours, terms are zero beyond the gate.)

**Horse hidden.** Per instruction the placeholder horse is not rebuilt or
re-looked this pass: it is simply not added to the scene and never updated
(mount/whistle disabled, zero draw calls, `horseCol` inactive). Its dynamic
OBB path in collision.ts is ready for the rebuild phase.

Debug overlay additions: `GROUND yes/no · collis hits N · falls N` (+
`BOUND CLAMP` flag when clamped), alongside the existing fps/preset/draw
calls/chunks/houses lines.

Headless verification (Vite SSR + DEM injected via `setDemRaw`): 15 houses,
334 house/fence colliders, 7822 total after chunk streaming, house-OBB
ejection, tree push-out, player glued to ground while walking (0.00 m max
deviation), fall-through respawn, world-bound clamp at 5600, feet-above-topY
pass-over — ALL PASS, plus the procedural-fallback suite (185 legacy
colliders, grounded/glued/respawn/bound) ALL PASS. `tsc` clean, build clean,
`dem.bin` emitted. In-browser visual/draw-call confirmation still pending
(sandbox has no browser).

## Phase 1.22 — one Japanese feudal village (minka cluster, shrine, paddies)

Replaces the Phase 1.20 scattered ring clusters (15 houses, 3 villages) with
ONE designed village at the spawn settlement, per the redesign brief. The
other two DEM villages are now empty clearings at the path ends (expansion =
later clusters). Scope: architecture/layout/visuals only; physics pass
untouched except reuse of its colliders.

**Layout** (`computeVillageLayout` in heightfield.ts, baked into the DEM
grid by `applyVillageShaping`): main road along the valley at the spawn
village (flattened to a smoothed DEM profile, route 0 re-anchored onto it
for the dirt tint), 12 houses on the east slope in two rows facing the road
(front row p=+11.5 m, raised back row p=+24 m, each on its own level pad),
terraced rice paddies below the road to the west (zone u -105..105 m,
p -13..-128 m, quantized into 1 m terrace steps with mud-bank risers in the
bake), shrine on the SE knoll (~182 m, searched procedurally on the DEM)
reached by a 170 m S-curve stone-step path from the road (torii at the
foot, dry-stone walls flanking, toro pairs). Cedar ring + maples at the
shrine, extra maples at the steps foot, one persimmon by a front cottage.

**Architecture** (houses.ts rewrite, same instancing infra): three minka
types (farmhouse 7.2x4.6 thatch, cottage 5.4x4.2 tile, longhouse 8.6x4.8
thatch) + shrine hall. Irimoya roofs built parametrically — steep upper
slopes (43 deg thatch / 40 deg tile) over a flared hip skirt, deep
1.1-1.35 m eaves with visible rafter ends, small gable triangles tucked
under the hip surface, ridge beam + onigawara ends; canvas thatch texture
gained darker weathering bands. Walls: posts/beams dark wood, lower
weathered plank band, warm plaster infill (moss-tinted on the north side),
full shoji fronts with warm paper glow, engawa ~1 m with railing + stone
entrance steps, stone plinth (floor +0.48 m). Per-house variation: yaw/
scale jitter + instance tint (incl. occasional mossy tint) instead of the
old second geometry variant. Props: toro lanterns (1.2 m) at every door and
along the steps/shrine, chozuya basin with bamboo spout at the shrine,
rice-drying racks, firewood, barrels, hanging herbs; bamboo plot fences
with entrance gaps (gaps derived from the steps polyline crossings so the
shrine path is never fenced off), split-wood rear fence, dry-stone walls.
Paddy water: one merged spring-water mesh over the flat terrace cells +
instanced rice seedlings. Village trees merged into a single mesh.

**Colliders** (Phase 1.21 system): house body + front-wall OBBs with door
gap + porch-rail segments, fence/wall OBBs, torii pillar circles, shrine
hall OBB, toro/chozuya/tree circles. Stone steps and paddy banks are
walkable by design (baked terrain, no colliders).

**Draw calls**: houses are 18 instanced part meshes scene-wide (6 parts x
3 types, one variant) + 6 prop meshes; fences/steps/walls/torii merged
into 2 world meshes; shrine 7 static meshes; trees 1; paddy water + rice
2. Headless scene-graph estimate on low (excl. player/sky/post passes):
~125 calls with 26 chunks loaded — overlay DRAW line is the in-browser
proof.

Headless verification (Vite SSR, DEM injected): layout (12 flat pads,
road profile deviation <=0.62 m, paddy profile steps 171->162 m, steps
170 m path max grade 0.10); houses=12; 599 village colliders; house OBB
ejection; player blocked by front wall at wall+radius exactly; shrine
reachable on foot following the steps (0 falls); paddy crossing walkable
(0 falls, 0.00 m deviation); geometry finite + no NaN normals (the check
caught a real roof index bug — double-counted face offset — fixed);
draw-call estimate 125. `tsc` clean, build clean, dem.bin emitted.
In-browser visual pass still pending (sandbox has no browser).

## Phase 1.22.1 — never-blank startup hardening (crash report follow-up)

A user report after the 1.22 merge described a crashed/black game with the
village and camera gone. Investigation: the live production build was fetched
in a real browser engine and ran correctly (12 houses built, 91 draw calls,
53 FPS, grounded at spawn) — so the shipped bundle was not deterministically
broken; the symptom matches a stale cached page from the deploy moment
pointing at dead hashed assets (or a device-specific failure). Either way,
every silent-black-page path is now closed:

- `vercel.json`: `no-cache` on `/` + `index.html` (browsers always revalidate
  the entry page after a deploy); hashed `/assets/*` are immutable.
- `main.ts`: `new Game()` wrapped in try/catch → visible error overlay with
  the exact fault + hard-refresh hint, instead of a silent black page. A 12 s
  DEM-stall timeout boots the procedural fallback rather than hanging forever.
- `props.ts`: the DEM village builder is wrapped — any fault there logs and
  falls back to the legacy scatter/huts; a village bug can never again take
  the whole game down.
- `game.ts` loop: update and render are fault-isolated (throttled logging);
  a per-frame exception can no longer freeze the screen or kill the loop.
- Headless scene audit (new): every village mesh checked for null/empty
  geometry, non-finite positions/bounds — 42 meshes, ~668k tris, all clean;
  InstancedMesh bounding spheres verified village-centred (culling ruled out).
- Village suite + browser-branch simulation + `tsc` + build all pass.

## Phase 1 scope (done criteria)

- [x] ~2 km × 2 km procedural island: grassland, forest-edge, rocky hills, coastline + water
- [x] Instanced trees/rocks, wooden huts, gradient sky + sun, day/night via config
- [x] On-foot: walk, sprint, jump, slope-aware terrain following
- [x] Horse: whistle/recall, mount/dismount, walk/trot/gallop with weighty accel + turning
- [x] Third-person camera (mouse/right-side touch), pulls back on horseback
- [x] Touch: joystick + look area + jump/mount/sprint buttons
- [x] Debug overlay: fps, speed, mounted state, position (`` ` `` toggles)
- [x] `npm run build` passes with no TypeScript errors

Explicitly **not** in Phase 1: combat, enemies, quests, menus, save systems,
real character/horse models, swimming, climbing. Later phases, in that order of risk.

## Lessons carried over (do not repeat)

- Verify every external model actually appears on screen and animates before
  shipping — never trust "it loaded" alone.
- Keep the repo lean: no multi-MB asset dumps, no dead prototype files.
- Controls must be verified in a real browser session (direction, inversion bugs
  are invisible to unit tests).
- One source of truth per system (config, heightfield, input actions) — no
  parallel inconsistent copies.
