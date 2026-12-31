# SHRINEFALL — development log

## Fresh start (2026-12-31)

The previous game (Wind Isle, Phases 1.0–1.22 — a 10 km open-world island
with DEM terrain, streaming chunks, villages, characters, horses) was wiped
from the repo at the owner's request: 65 files deleted, `main` emptied
(PR #9). The old code remains in git history up to `d332132` if ever needed.

**Why the open world kept failing visually:** the build/test sandbox has no
browser, so renders could never be visually verified — logic tests passed
while look/collision feel bugs shipped repeatedly. The new direction is
deliberately small enough to be predictable headlessly:

- ONE fixed 56×56 m map (no streaming, no heightfield/DEM)
- ~10 draw-call-light systems: FPS controller, 3 hitscan weapons, bot waves,
  points/shop, HUD, synthesized audio, pooled particles
- All textures and sounds procedural — zero external assets to break
- Combat/wave/economy/collision logic unit-tested headlessly (57 checks)

## Phase 0.1 — playable core (this commit)

- Pointer-lock FPS: WASD + mouse look, Shift sprint, Space jump, ground
  follow over flat courtyard + shrine platform steps, circle/AABB collision
- Map: perimeter plaster walls, torii gates (E/W bot spawns, S entrance),
  shrine hall on a platform with bell, stone lanterns (2 point lights),
  pillar pairs with beams, bamboo clusters, pines, rocks, buy pad ring
- Dusk look: gradient sky dome shader + sun disc, warm directional light
  with shadows, hemisphere fill, exponential fog, ACES tone mapping
- Weapons: yumi bow (starter, ∞), tanegashima rifle (500 pts, 8-mag,
  reserve + reload), katana (750 pts, melee arc + knockback); primitive
  viewmodels with bob/sway/recoil/swing/muzzle flash
- Bots: ashigaru (legs/torso/spear/jingasa built from primitives), gate
  waypoint entry → hunt → spear wind-up/strike; separation steering + hard
  body push-out; hit flash, knockback, tip-over death
- Waves: count/hp/speed/damage scale per wave, concurrent cap 12,
  6 s intermissions, clear bonus; headshot kills pay 150
- Shop at the shrine steps: E rifle/ammo, Q katana, C heal (+60)
- HUD: crosshair, hitmarker (red on headshot), HP bar, ammo, points, wave
  counter, banners, damage vignette, low-HP pulse, menu/pause/game-over
- Audio: 100% WebAudio-synthesized (shots, hits, horn, buy, ambient wind)
- Touch: virtual stick + drag look + FIRE/JUMP/BUY buttons
- Startup fault overlay (never a silent black page) carried over from
  Wind Isle 1.22.1 lessons; per-frame fault isolation in the loop
- Tests caught real bugs pre-ship: jump killed by step-up glue, WeaponSystem
  constructor order crash, bot pack overlap — all fixed + regression checks

### Pending owner playtest (visual verification happens here)

- First-frame framing at spawn (shrine centred? lanterns visible?)
- Weapon viewmodel sizes/positions, muzzle flash feel
- Bot readability at dusk, gate entry behaviour in the wild
- Difficulty curve waves 1–3, audio levels

## Scope guardrails

- No open world, no streaming, no external models/textures/audio files
- No new weapon/enemy types without owner playtest sign-off
- `npm test` + `npm run build` must pass before every PR
- Visual changes are verified by owner screenshots/preview play, since the
  sandbox cannot render — say so plainly instead of claiming checks passed
