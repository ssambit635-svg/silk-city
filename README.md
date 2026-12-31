# SHRINEFALL — defend the shrine

A small first-person wave-defense shooter. One dusk-lit Japanese shrine
courtyard, waves of ashigaru bots pouring through the east/west gates, and
you with a bow, a rifle and a katana. Earn points per kill, spend them at
the shrine steps, survive as many waves as you can.

Built with three.js + Vite + TypeScript. Everything is procedural — the
map, textures and sounds are all generated in code. No external assets.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build to dist/
npm run preview    # preview the production build
npm test           # headless logic tests (map / combat / waves / economy)
```

## Controls

| Input | Action |
|---|---|
| WASD / arrows | move |
| Mouse | look (pointer lock) |
| Click (hold) | attack |
| Shift | sprint |
| Space | jump |
| 1 / 2 / 3 | bow / rifle / katana |
| R | reload rifle |
| Right-click (hold) | rifle ADS zoom · hold to draw bow, release to loose |
| F | throw bomb (buy at shrine steps, 300 pts) |
| E / Q / C (at shrine steps) | buy rifle-or-ammo / katana / heal |
| ` | debug overlay |

Touch: left thumbstick to move, drag right side to look, FIRE/JUMP buttons.

## Weapons & economy

- **Yumi bow** — starter, infinite arrows, slow, heavy damage.
- **Tanegashima rifle** — 500 pts, 8-round mag, fast reload from reserve.
- **Katana** — 750 pts, two-handed Ghost-of-Tsushima style: tap LMB for a
  3-hit combo (forehand → backhand → overhead finisher), hold LMB for a
  heavy overhead chop, full-charge release spins a 360° slash. Hits land
  as the blade passes (no touch-kills; ashigaru take 2 light hits),
  with a glowing blade trail, hitstop freeze on connect and slow-mo
  on kill.

Kills pay 100 pts, headshot kills 150, wave clear bonus 100 + 50×wave.
Buy pad is the glowing ring at the shrine steps. Health regenerates after
4 s out of combat; healing at the pad is faster.

**Phase 2:** from wave 3, some ashigaru march past you to strike the
**shrine bell** (300 HP) — if it falls, the run ends. New bot kinds:
fast fragile **runners** (wave 2+) and tank **brutes** (wave 4+, usually
bell-hunters), lunging katana **duelists** (wave 3+) and bow
**archers** (wave 5+) who shoot arrows back at you from ~11 m.
Kills sometimes drop health/ammo pickups (brutes always
drop health). Bombs (F) explode with falloff damage. Bow quick-taps are
weak — hold right-click to draw for full damage. The bow fires real
arrows now: they arc with gravity, stick into walls, and the drawn
bow visibly bends with your grip + draw hands on it.

## Layout

- `src/game/Game.ts` — shell: renderer, sky/sun, input, states, wave loop
- `src/game/map.ts` — the courtyard, colliders, ground profile, gates
- `src/game/player.ts` — FPS controller (move/look/jump/collision)
- `src/game/weapons.ts` — weapon defs, viewmodels, pure shot math
- `src/game/enemies.ts` — ashigaru bots + wave manager
- `src/game/economy.ts` — points wallet + shop
- `src/game/hud.ts`, `audio.ts`, `particles.ts`, `textures.ts`, `config.ts`
- `src/game/arrows.ts` — physical arrows (gravity, wall/bot/player hits)
- `test/` — headless logic suites (150 checks)
