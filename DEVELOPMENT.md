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

## Phase 2 — core defense, enemy variety, weapon feel (2026-12-31)

Recommended by agent, approved + implemented same turn ("layer -2 mein
next kya add karna chiye, recommend karo aur simultaneously add karo") —
landed on the same branch/PR #10 before the Phase 0.1 merge so the owner
playtests one build.

- **Shrine bell core objective**: 300 HP bell at the shrine porch. From
  wave 3, ashigaru get a `core` mode (40%; brutes 70%) — they walk past
  the player to the bell attack point and strike it. Bell HP bar HUD
  with red pulse while under attack; bell shakes + clangs on hits;
  core destroyed = run over (distinct game-over text). Player-death
  remains the other lose condition.
- **Bot kinds**: runner (×0.45 HP, ×1.55 speed, fast 0.18 s wind-up,
  wave 2+, always hunts player), brute (×4.2 HP, ×0.62 speed, ×2.2 dmg,
  1.45× scale, 75% knockback resist, iron cap/plates, wave 4+, mid-wave
  spawns). Wave composition is table-driven in `waveConfig`; spawn queue
  interleaves runners, inserts brutes at ~55%+.
- **Weapon feel**: right-click ADS for rifle (FOV 74→52, spread ×0.35,
  viewmodel centres, sens ×0.55); bow hold-to-draw (RMB down/up or LMB
  release; damage 0.45×→1× over 0.55 s, quick-tap stays weak), mild
  draw zoom. `damageMul` plumbed through the fire context.
- **Pickups**: health vial (+30 HP, or +40 pts if full) at 4% and ammo
  pouch (+24 reserve, or +75 pts pre-rifle) at 5% per kill; brutes
  always drop health. Bob/spin/glow, 25 s expiry.
- **Bomb (F)**: 300 pts at the pad (max 3 carried); arcing projectile,
  1.4 s fuse/ground burst, falloff damage (220 centre, 4.2 m), knockback,
  screen shake scaled by distance.
- **Ambience/audio**: drifting ember motes, lantern light flicker,
  generative WebAudio music (taiko + miyako-bushi pentatonic koto
  plucks; intensity rises from wave 2), bell clang, explosion boom,
  bow-draw creak, pickup chime.
- **Damage direction indicator**: red wedge rotates to the attacker
  side (relative bearing), fades in 0.85 s.
- Tests: +38 checks (composition/queue/mode tables, kind hitboxes,
  knockback resist displacement, core-mode bell strikes, player-mode
  restraint, draw curve + release integration, blast falloff, drop
  rolls, bomb economy, pickup collection). Suite bug caught + fixed:
  spawn-queue runner double-count. 95/95 pass, build clean.

### Pending owner playtest (visual verification happens here)

- First-frame framing at spawn (shrine centred? lanterns visible?)
- Weapon viewmodel sizes/positions, muzzle flash feel
- Bot readability at dusk, gate entry behaviour in the wild
- Difficulty curve waves 1–3, audio levels
- Phase 2: bell-defense readability (do core-runners read clearly?),
  brute size/presence, ADS/draw feel, bomb juice, music loudness

### Phase 3 (owner feedback: boring enemies, weak SFX, bow draw)

- **Two new enemy kinds**: katana **duelists** (wave 3+, fast windup,
  forward lunge through every strike) and bow **archers** (wave 5+,
  keep ~11 m standoff and loose real arrows at the player). Headgear
  variants (straw jingasa / kabuto horns / cloth hood) + per-bot torso
  colour jitter so the horde stops looking cloned.
- **Real bow animation + projectile arrows**: the viewmodel bow now
  has segmented 3-joint limbs that bend with draw charge, a string
  that pulls back to the nock point, visible grip + draw hands with
  sleeves, and a nocked arrow. Loosing spawns a physical arrow
  (`arrows.ts`): gravity arc, substepped wall/bot collision, sticks
  into walls/ground. Enemy archers fire the same projectiles at you.
- **Real-model drop-in**: `public/models/bow.glb` (e.g. a Sketchfab
  bow downloaded by the owner) auto-loads, auto-fits to 1.35 m and
  replaces the procedural bow; procedural stays as fallback.
- **Audio upgrade**: feedback-delay echo send on the master bus,
  rifle crack + body + pump clack, bow twang + whoosh, arrow loose,
  draw creak while holding, wall-hit thock, headshot skull-crack.
- Tests: +33 checks (composition v3/queue/mode tables, duelist lunge,
  archer standoff + aimed shots, arrow gravity/wall/bot/player
  physics, projectile-vs-hitscan weapon paths). 128/128 pass.

- Phase 3 playtest: bow draw animation feel (limbs bend? hands read?),
  arrow arc/drop at range, duelist lunge readability, archer arrows
  fairness (speed 27 m/s, ~12 dmg), echo/reverb loudness.

### Phase 4 — katana rebuild (owner feedback: broken-looking blade, touch = kill)

- **Viewmodel rebuilt to the owner's pixel-art reference**: dark tsuka
  with criss-cross red wrap knots, gold pommel/collar/tsuba, curved
  segmented blade with bright edge strip, saya scabbard with gold
  throat + sageo cord on the hip. **Two-handed grip** (left hand under
  right on the handle, both sleeves to camera) per the Dark Samurai
  reference video.
- **Ghost-of-Tsushima controls** (owner-selected, all three styles):
  tap LMB = 3-hit combo (light1 forehand → light2 backhand → overhead
  finisher, 1 s chain window); hold 0.2–0.65 s = heavy overhead chop;
  hold past 0.65 s (full charge: windup pose, blade glow, shake, ping)
  = 360° spin slash. Hits register at blade-pass (`hitT` per swing),
  applied by Game with fresh targets + wall-block check — the old
  instant 2.5 m cone-kill is gone.
- **Damage model "minimum two hits"**: light 55 (ashigaru wave 1 = 2
  hits), finisher 95, heavy 115, spin 140.
- **Juice mix**: additive blade trail ribbon (tip/base anchors,
  camera-space), hitstop 45–50 ms on connect, 0.35 s slow-mo
  (timescale 0.35) on katana kills, per-kind whoosh SFX.
- Tests: +19 checks (swing table/damage ladder, combo chain + timeout,
  blade-pass timing, heavy/spin thresholds, spin 360 arc, trail smoke).
  147/147 pass, build clean.

- Phase 4 playtest: combo feel + trail look, charge timing, spin
  fairness, hitstop/slow-mo strength, two-hand grip readability.

### Phase 5 — katana animation fix (owner: "ek jagah pe slice ho raha hai")

- Root cause: Phase 4 swings only *rotated* the holder in place at the
  bottom-right corner. Rebuilt as proper first-person arcs: ready
  stance **centred on screen**, windup pulls the sword to one side,
  strike sweeps **across the centre** to the other side with
  follow-through, then glides back. Heavy/finisher are overhead chops
  through centre; spin orbits the blade around centre. Rig roll punch
  during swings sells the travel.
- Owner asked to reuse a free engine-kit animation (the linked Dark
  Samurai set is a paid third-person UE pack; sandbox cannot fetch
  Fab/YouTube assets). Added drop-in loader anyway:
  `public/models/katana.glb` with clips named
  light1/light2/finisher/heavy/spin/idle replaces the procedural
  katana via AnimationMixer (must be FP-rigged, not third-person).
- Tests: +3 pose checks (centred idle, right->left travel measured on
  the holder, return-to-centre). 150/150 pass, build clean.

## Scope guardrails

- No open world, no streaming, no external models/textures/audio files
- No new weapon/enemy types without owner playtest sign-off
- `npm test` + `npm run build` must pass before every PR
- Visual changes are verified by owner screenshots/preview play, since the
  sandbox cannot render — say so plainly instead of claiming checks passed
