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
| E / Q / C (at shrine steps) | buy rifle-or-ammo / katana / heal |
| ` | debug overlay |

Touch: left thumbstick to move, drag right side to look, FIRE/JUMP buttons.

## Weapons & economy

- **Yumi bow** — starter, infinite arrows, slow, heavy damage.
- **Tanegashima rifle** — 500 pts, 8-round mag, fast reload from reserve.
- **Katana** — 750 pts, melee arc, big knockback.

Kills pay 100 pts, headshot kills 150, wave clear bonus 100 + 50×wave.
Buy pad is the glowing ring at the shrine steps. Health regenerates after
4 s out of combat; healing at the pad is faster.

## Layout

- `src/game/Game.ts` — shell: renderer, sky/sun, input, states, wave loop
- `src/game/map.ts` — the courtyard, colliders, ground profile, gates
- `src/game/player.ts` — FPS controller (move/look/jump/collision)
- `src/game/weapons.ts` — weapon defs, viewmodels, pure shot math
- `src/game/enemies.ts` — ashigaru bots + wave manager
- `src/game/economy.ts` — points wallet + shop
- `src/game/hud.ts`, `audio.ts`, `particles.ts`, `textures.ts`, `config.ts`
- `test/` — headless logic suites (57 checks)
