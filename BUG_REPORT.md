# Silk City — Bug Report & Improvement Report

Game code audit of the original "Sunset Harbor" build, everything fixed,
everything improved, and the full remaining roadmap. The game was also
rebranded **Sunset Harbor → Silk City** (anime Japanese harbour city).

## Bugs found & fixed

| # | Bug | Severity | Fix |
|---|-----|----------|-----|
| 1 | Pause menu showed the sound state **inverted** (`muted ? 'on' : 'off'`) | Cosmetic/confusing | Label corrected in both the controls list and the new Sound button |
| 2 | `localStorage.getItem` in the `Game` constructor could **throw** (blocked cookies / sandboxed iframe) and kill startup with a misleading "needs WebGL" error | **Crash** | `loadBest()` safe loader with `try/catch` + finite/positive guard |
| 3 | React **StrictMode double-mounted** the app in dev: two `Game`/`WebGLRenderer` instances on one canvas, city built twice | Perf/visual glitch | Removed StrictMode in `main.tsx` |
| 4 | Starter car found by **array index 23** — indices shift whenever police/runner cars are filtered out or parked cars culled, so the "guaranteed" car could be a random traffic car or the wrong car entirely | Gameplay | Starter car is now a tagged reference (`this.starter`), placed explicitly by the spawn with a curb search, and protected from the >52-car cull |
| 5 | `placeParked()` silently gave up after 50 tries leaving the car at **(0,0) — inside the central landmark tower**; same failure mode in `placeTraffic()` | Visual/gameplay | Deterministic fallback scans in both placers — a car always ends up on a real curb/lane |
| 6 | Carjacking teleported the **farthest pedestrian** (could pop in visibly) and left its sidewalk block unchanged, so it walked through buildings trying to get "home" | Visual | Picks an unseen pedestrian >55 m away and assigns it the sidewalk block next to your car |
| 7 | Health regen was `if (hp < 60) hp += …` — once healed to ~60 it **never healed past 60**, even with no wanted level | Gameplay | Regenerates to 100 when stars = 0 (5/s below 60, 2/s above) |
| 8 | Bridge had an **invisible wall at x=590** while the deck visibly continues to x=650 — driving east felt like hitting thin air | Gameplay/visual | Drivable to x=642 with a visible striped barrier + "BRIDGE CLOSED" sign at the end |
| 9 | Traffic AI "skip" throttle was never reset after a prohibition check, so `follow()` scanned **every car and pedestrian every frame for every traffic car** | Perf | `c.skip = 0.18` after each scan |
| 10 | Sky mesh looked up by name **every frame** (`getObjectByName('sky')!`) — scene traversal per frame + crash if renamed | Perf/robustness | Stored mesh reference |
| 11 | Cash-run delivery timer assumed a car; on foot it was near-impossible | Balance | 1.7× time when delivering on foot |
| 12 | Sound toggle clicked (instant gain jump) | Audio polish | Gain ramps with `setTargetAtTime` |
| 13 | No favicon (404), no meta description/theme-color, generic `<title>` | Polish | Inline SVG favicon, meta tags, "Silk City — Anime Open World" |
| 14 | No `.gitignore` — `node_modules/` and `dist/` were about to be committed | Repo hygiene | Added `.gitignore` |

Checked and confirmed correct (no change needed): radar rotation/north
marker math, camera ground/building clamping, mission state machines,
police line-of-sight + arrest flow, pointer-lock pause handling, skid-mark
ring buffer, bill pickup/respawn cycle.

## Graphics improvements (anime style, deliberately NOT realistic)

- **Cel-shaded sky shader**: quantized two-tone cloud bands (flat belly +
  lit top, like hand-drawn anime clouds), graphic sun disc with halo,
  palette-driven gradient.
- **Ghibli cumulus clouds**: 16 drifting 3D toon clouds with pink-lit
  bellies all over the sky.
- **Mt. Fuji + mountain ring** on the horizon with snow caps.
- **Sakura everywhere**: pink cherry trees mixed into the city's trees,
  plus ~200 falling petals that swirl around the player.
- **Japanese landmarks**: vermillion **torii gate** + stone lanterns in
  both parks, a little **pagoda** in the fountain park.
- **Neon signs**: vertical glowing RAMEN / SUSHI / ARCADE / KARAOKE /
  MANGA / NEKO signs on downtown corners, gently pulsing (brighter at night).
- **Anime shopfronts**: DELI/PIZZA… replaced with RAMEN, SUSHI, MANGA,
  NEKO CAFE, BONSAI, KARAOKE…
- **New kei car**: boxy pastel Japanese kei hatchback in traffic.
- **Anime pedestrians**: pink/blue/teal hair colours added; hero got a
  pink jacket. Cars/peds keep their ink outlines.
- **Windows glow at night**, water cools to moonlight blue, lamps brighten.

## Features added

1. **Time of day — press T**: Sunset → Day → Night, smoothly cross-faded
   (sky, fog, sun/moon position, light colours, stars, window glow).
2. **Photo mode — press C**: hides HUD, freezes the world, mouse-look for
   screenshots. Esc/C exits.
3. **Spray & Repair shop**: pink arch at the bridge entrance (east side).
   Drive through with $150 → car repainted a random colour, fully repaired,
   wanted level cleared. Marked pink on the radar.
4. **New mission — Checkpoint Rush**: 4 checkpoints, each grants bonus
   time. Mission rotation is now run → chase → heat → race.
5. **Mission compass arrow**: rotating ▲ above the prompt area pointing at
   the active objective.
6. **Pause menu upgrades**: Resume / Restart run / Time / Quality /
   Sound / Quit to menu. Quality cycles Performance ↔ Balanced ↔ Ultra
   (pixel ratio + shadows).
7. **Death screen**: Restart run + Quit to menu buttons.
8. **Radar**: spray shop marker.

## Controls

WASD/arrows move-drive · Mouse camera + wheel zoom · **F** enter/exit car ·
**V** first/third person · **Shift** sprint · **Space** jump/handbrake ·
**H** horn · **M** mute · **T** time of day · **C** photo mode · **Esc/P** pause

## Remaining roadmap (not yet implemented — honest backlog)

- Story campaign with named characters, dialogue and cutscenes
- Enterable buildings/interiors; buyable outfits, player cars and garage
  with upgrades (engine, tyres, nitro boost)
- Drift scoring tiers + stunt bonuses, airtime/jumps scoring
- Police helicopter, roadblocks, spike strips, bribe pickups
- A second island across the water (the bridge is currently barriered)
- Gamepad support, key remapping, camera-drag button on mobile
- Save cash/level/garage (cloud or local); achievements & leaderboards
- Radio with synthwave/J-pop loops, per-car engine notes
- Weather (rain), seasons, photo-mode filters/grid, replay mode
- Multiplayer races (needs a backend — out of scope for this build)
- Hindi/Japanese UI language toggle
- Performance: per-pedestrian LOD/instancing for very low-end devices
