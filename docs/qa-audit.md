# Horizon X — brutal QA audit

**Auditor stance:** pretend I paid £60 for a racing game and have 40 hours of Forza Horizon 6
under my belt. What would I refund it over?

**Method:** read the full `src/game` tree (33 files, ~11.3k lines), ran the real `Vehicle`
physics and `Track` in Node under a Babylon `NullEngine`, and measured the shipped numbers.
Reproduce everything with:

```bash
npx tsx test/audit.probe.ts
```

Nothing in this report is an opinion about vibes; every claim has a file:line or a measured number.

---

## 0. Verdict

The **presentation** is near-professional (car models, lighting presets, showroom, shell,
customisation, sound profiles, credits economy). The **driving** and the **race rules** are not.
The single sentence version:

> **Horizon X is a very pretty car showroom with a driving model that has no grip limit and a race
> that has no rules.** You cannot lose. You cannot drift. You cannot spin. You cannot even break
> your car. Every "skill" the game claims to test is bypassed by holding full throttle.

Measured proof, in one table:

| Test | Real racing game | Horizon X (measured) |
|---|---|---|
| Full-lock cornering at 120 km/h | ~1.3 g, tyres break away | **11.2 g**, slip angle **0.0°**, still accelerating |
| Full-lock cornering at 220 km/h | ~1.1 g, instant spin | **19.0 g**, slip angle **0.0°**, 224 km/h |
| Turn radius at 200 km/h | ~120 m | **17.5 m** |
| Handbrake + full lock, 2 s | big drift, slip 30–50° | **0 drift frames, slip 0.0°** |
| Bot with no brakes, full throttle | crashes / runs wide | **46.4 s/lap** |
| Fastest AI rival (hardest event) | can be beaten | **58.5 s/lap** — loses by 12 s **per lap** |

The game therefore has **zero mechanical skill ceiling**: throttle is never wrong, braking is
never needed, and steering can be held at full lock at any speed indefinitely.

---

## 1. Critical — the game isn't really a racing game yet

### C1. The grip model does not exist. Steering is kinematic, not force-based.

`Vehicle.ts:853-858`

```ts
const grip = ((input.handbrake ? CAR.driftGrip : CAR.grip) * mods.gripMul) + speedAbs * CAR.downforce * 0.08;
const latKill = Math.min(1, grip * dt);
const newVLat = vLat * (1 - latKill);
const yawRate = (newVFwd / CAR.wheelBase) * Math.tan(this.steerAngle);   // pure bicycle model
this.yaw += yawRate * dt;
```

Two problems, both fatal to the genre:

1. **`yawRate` is kinematic** — the car turns because the bicycle model says so, regardless of
   how much lateral force the tyres could actually produce. There is no lateral force, no
   load, no slip curve, no friction circle.
2. **`latKill` has no upper bound in practice** — with `CAR.grip = 11` and `dt = 1/60`,
   `latKill = 0.183` per frame → lateral velocity is killed ~99% in 25 frames, and with
   `speedAbs * downforce` added it grows *with speed*. More speed = **more** grip.

Result: `vLat` never accumulates, so `slip angle` is always 0.0° (measured), so
`this.drifting` (line 858) is **always false** — and it is the flag that drives the drift
effects, the drift sound, and any drift feedback in the HUD. **The drift system is dead code
in practice.** That is why pressing Space mid-corner does nothing (measured: 0/120 drift
frames).

What this costs against Forza Horizon:

- No understeer. You cannot run wide, so you never have to brake.
- No oversteer / power slide. RWD is cosmetic; the Stingray, the 4WD Polestar and the Bugatti
  behave identically apart from acceleration.
- No weight transfer, no trail braking, no lift-off oversteer, no scrub radius.
- Steering lock is speed-scaled by a hard lerp (`Vehicle.ts:814`), which is a cheat, not a
  tyre model: at 200 km/h you can still turn a 17.5 m radius.

**The fix is architectural, not tuning:** replace `yawRate` with a lateral force that is
clamped by `mu * N` (friction circle), integrate a real slip angle, and let `vLat` grow when
demand exceeds grip. Even a 60-line Pacejka-lite model transforms the game.

### C2. There is no way to lose, and the AI is not racing you

`Opponents.ts:245` — `targetSpeed = min(CAR.maxSpeed*0.98*skill, max(11, gripV))`

`gripV` is derived from curvature with a constant `15.5`, capped by `CAR.maxSpeed` (70 m/s).
Measured rival pace: **60.5 s/lap** at `aiSkill = 1.0`, **58.5 s/lap** in the hardest event
(`aiSkill = 1.12`). A bot holding full throttle and never touching the brake does **46.4 s/lap**.
You win every race in every event by **~1 minute over 5 laps**, with the throttle pinned, on
any line, in any weather.

Additional AI defects, all confirmed in code:

- **Rivals ignore the event distance** — `Opponents.ts:289` finishes them at
  `RACE.laps * track.length` (3 laps) regardless of `eventLaps` (3/5/4/6). In the 5-, 4- and
  6-lap events every rival is flagged `finished` on lap 4, so the "endurance" race has no
  opposition at all.
- **`finishTime` is never written** (`Opponents.ts:291` sets `car.finishTime = 0`). The results
  screen and standings cannot show a real gap.
- **AI never brakes for the player and never yields** — the only interaction is a soft push
  when `d < 2.35 m` (`Opponents.ts:299-324`). Contact uses the vector between the two cars as
  a fake normal, and the player's side of the collision (`Game.ts:925-929`) reflects velocity
  without any mass or momentum exchange — a 1.2 t hatchback shoves a rival exactly as hard as
  a hypercar would.
- **AI is on rails**: `pos += sin(yaw)*speed*dt` with a proportional yaw chase. Rivals cannot
  spin, cannot crash, cannot cut a corner, and cannot be blocked.
- **The AI never changes line to defend or overtake**; `lineBias` is a constant `0.8`.

### C3. The lap counter can be cheated and can fire instantly

`Game.ts:952-962`

```ts
const along = fwd.x * cur.tx + fwd.z * cur.tz;
this.playerDist += along * this.car.speed * dt;
while (this.playerDist >= (this.playerLaps + 1) * this.world.track.length) this.onLapComplete();
```

- There is **no checkpoint / sector validation**. `playerDist` is a scalar that only knows
  "how far along the tangent you're going". Drive back over the line and forward again — you
  can accumulate distance. Cut across the infield — the scalar still accumulates on the tangent
  of *nearest* sample. In a real racer this is the #1 exploit and it is fully open here.
- If you face backwards, `along` goes negative and `playerDist` *decreases* — so a spin or
  wrong-way moment silently rewinds your race progress. There is no wrong-way warning,
  no "WRONG WAY" indicator, no auto-reset to the track.
- `R` (`Input.ts:47` → `Game.ts:354 resetToGrid`) does not "reset the car" — it **destroys the
  whole race** (laps, times, best lap, opponents, prize). In Forza, `R`/`Y` respawns the car on
  the track; here it is a hard restart and the hint text (`#hint`) says "R grid", so players
  will press it during a spin and lose their race.

### C4. The race has no rules after the flag drops (and the results yank themselves away)

*Correction to an earlier draft of this audit: there **is** a countdown.* `Game.ts:699`
sets `intro = 3.4`, `Game.ts:901-907` shows `3` (immediately, `hud.message('3')`), then `2`,
`1`, `GO!` and only sets `canDrive = intro <= 0`. Race time only accumulates once `canDrive`
(`Game.ts:909`), so the clock and the AI both start on GO. Credit where it is due — this part
is implemented properly.

What is missing after the launch:

- No rolling start / grid-launch reaction, no jump-start penalty, and no false-start.
- The countdown does not hide the grid: all six cars are already visibly sitting there, so the
  3-2-1 is a 3.4 s wait on a static frame rather than a formation lap or rolling start.
- `Game.ts:1057-1064` auto-closes the results after `FEEL.resultsHold = 9 s` and *forces*
`resetToGrid()` + `openMenu()`. There is **no Continue / Retry / Next event button**. The
results footer (`Game.ts:844`) tells you to press `R` or `Esc`, but there is no button and on
touch there is neither key.

---

## 2. High — visible, obvious defects a player will hit in the first 5 minutes

### H1. The SFX toggle does nothing

`Menu.ts:604` writes `settings.sfx`, but `Game.applySettings()` (`Game.ts:653-661`) only reads
`st.music`:

```ts
this.audio.setMusicEnabled?.(st.music);
```

`st.sfx` is never read anywhere in `src/`. Press "ENGINE + SFX: OFF" → the chip flips, the
engine keeps screaming. Trust in the settings menu is gone in one click.

### H2. Pause is unreachable on touch, and has no on-screen resume at all

`index.html:493-498` — `#pausepanel` contains text hints and a `GARAGE` button only. There is
no Resume button. On a phone there is no Esc/P, no `#pausepanel` trigger, and the touch UI
(`index.html:503-512`) only has left/right/gas/brake/drift/cam/nitro. **Mobile players cannot
pause, cannot resume, cannot restart, and cannot reach the garage or settings mid-race.**
There is also no settings/pause entry in touch mode.

### H3. "Gear" is not a gear

`Game.ts:1004-1005` — `const gear = this.car.speed < -0.5 ? 'R' : 'D';`

The HUD gear readout is literally two characters: `R` or `D`. There is no gearbox, no shifting,
no rev limiter, no gear-based torque curve. The `rpm` bar (`Vehicle.ts:889`) is
`speedRatio * 0.85 + throttle * 0.15` — it goes up when you floor it and down when you lift,
but it can never bounce off a limiter and never drops between gears. The RPM bar is a
decorative progress bar, and any player who has ever driven a real car notices in 3 seconds.

### H4. Per-car stats never reach the physics — the garage is a skin shop

`Catalog.ts:52-65` publishes `power / torque / weight / topSpeed / zeroToHundred / drivetrain`
and `config.ts` gives every car `stats[]` bars — the Stingray "495 hp", the Bugatti "1180 hp",
and the CarX "320 hp". `Vehicle.update` reads **only** `CAR.*` (global constants) and
`this.mods` (customisation part multipliers). Grep confirms: no per-car stat is read by the
physics.

So:

- all four cars accelerate, brake, corner and lap identically;
- the Bugatti's "372 km/h" and "2.4 s to 100" are printed in the dealership but never emerge
  from the sim (the model tops out at `CAR.maxSpeed = 70 m/s = 252 km/h` in all cars);
- only the audio profile (`POWERTRAINS[c.powertrain]`) and the paint differ.

This is the single biggest credibility hit in the product. A player buys the ₡160,000 Bugatti
and it drives exactly like the free Stingray.

### H5. Drift (Space handbrake) is broken in two separate ways

1. **It does nothing** — see C1: `drifting` is never true, lateral grip is effectively infinite,
   so `CAR.driftGrip` almost never gets a chance to matter and the car doesn't rotate.
2. **The input is swallowed for the first 120 ms** — `Input.ts:203`
   `isNitroTap()` returns true for 120 ms after any Space press, and `handbrake = spaceHeld &&
   !isNitroTap` (`Input.ts:196-200`). So the first 120 ms of every Space hold is ignored. A
   light tap is a complete no-op, and a fast double-tap fires nitro when the player meant to
   brake twice.

The hint text (`index.html:500`) advertises "drift" as the primary mechanic. It is the one
mechanic that cannot happen.

### H6. Every rival's finish is recorded as time 0

`Opponents.ts:291` sets `car.finishTime = 0` at the moment they finish. `finishTime` is never
assigned anywhere else (grep: only 3 occurrences, all writes of `0`). The classification is
sorted by `dist`, and gaps are printed in **metres** (`Game.ts:827` → e.g. `+1234 m`), not time.
A real racer's results screen is a list of times and gaps in seconds. Here it's a distance
readout that tells you nothing about how fast anybody drove.

Additionally, a player who has finished but is not in the top 3 gets the full-screen results
taken away after 9 seconds with no "Continue" control (C4).

### H7. Race results are transient

`Game.ts:1000` — `resetToGrid()` sets `playerDist = 0`, `playerLaps = 0`, and the local
`bestLap` is cleared (`Game.ts:351-358`). Results are force-closed and the grid is reset, so
lap times and the classification cannot be reviewed after the fact — no history, no season
table, no leaderboards, no saved lap times per car/track. `bestLap` is written to the profile
only via the `award()` call (`Game.ts:1056`), and only if it beats the all-time best; an
intermediate personal best is never shown or stored.

### H8. Customisation is cosmetic in the same way the cars are

`Customisation.ts` exposes power/grip/mass/drag multipliers that `Vehicle.update` *does* read
(`mods.powerMul` etc., `Vehicle.ts:826-856`) — so parts do change the sim. But there is no
feedback: no before/after stat preview in the customise screen, no purchase confirmation of
what the part does, and `applyCustomToVehicle` (`Game.ts:443`) is a dead pass-through that
just calls `setCustomisation` again — the same customisation that `applyCarFromStore` already
applied.

---

## 3. Medium — polish and UX gaps that read as "student project"

### M1. No loading or progress state

`src/main.ts` builds the whole game synchronously and shows nothing. On a cold connection
with four GLB models and audio, the page is a black rectangle with no spinner, no progress
bar, no "tap to start" (which also means mobile audio autoplay policies can silently kill
sound on first load). A pro game shows a title card with a loading bar and an audio unlock.

### M2. No settings persistence feedback / no keybinding

- No key rebinding, no gamepad support (grep: nothing in `src/`).
- The `save` sanitiser (`Save.ts`) accepts **any** string for `settings.quality`,
  `settings.weather` and `lastEvent`, and `migrate()` never validates `version`. A
  hand-edited or future-version profile is accepted silently and then partially ignored by
  `Game.applySettings()` (`QUALITY_ORDER.includes` / `st.weather in WEATHER`), leaving the
  settings screen showing a value that is not the value in use.
- `RACE.laps` (config) is used only by `Opponents.ts:289`; the HUD and rules use `eventLaps`.
  Two sources of truth for "how long is the race".

### M3. No race feedback loop

- No "wrong way", no "off track" warning (the warning exists only as a debug string).
- No position-change indicator (did I just get passed?).
- No sector timing, no delta time, no ghost, no best-lap flash when you beat it.
- No start lights (a text `3 / 2 / 1 / GO!` is printed via `hud.message`), no "final lap"
  banner, no jumbotron. The audio chimes once per lap (`Game.ts:1068`) and prints
  `LAP 2 / 3 · 46.2s`.
- No damage (fine for arcade, but then don't call it "it will punish a clumsy right foot" in
  the dealership copy — `Catalog.ts:42` — when the car is physically incapable of being
  clumsy).

### M4. Mobile layout is unfunded

Only **two** `@media` queries exist in the whole `index.html` (880 px and 900 px) for a
full-screen 3D game with a DOM racing HUD, a 4-panel front-end shell, a 392px minimap canvas,
and a results table. There is no safe-area insets, no landscape lock, no FOV/aspect handling
for a portrait phone. The touch UI is also missing pause, settings, and reset (H2).

### M5. HUD honesty

- `LAP` counter and position are polled at the tick (fine), but the tower only updates at
  10 Hz (`Game.ts:1012-1013`) and only shows a 🏁 when `finished`, no gap to the car ahead.
- `playerPosition()` recomputes a full sort (`Game.ts:1072-1074`) every frame, and again at
  the 10 Hz tower — trivial cost, but because position is a raw distance sort with no
  hysteresis, P3↔P4 flips frame to frame whenever two cars are within a metre.
- The minimap is a 392×392 canvas drawn every 100 ms; on mobile that is a fixed-size canvas
  regardless of DPR.

### M6. Reversed/rolled-back progress is invisible

Because `playerDist` is a signed scalar (C3), driving backwards *decreases* it, but nothing
tells the player. There is no "you have gone backwards" state; the lap counter just silently
doesn't advance and the position can drop without explanation.

---

## 4. Low — dead code, hygiene, and small correctness

| # | Finding | Where |
|---|---|---|
| L1 | `applyCustomToVehicle` is a pure pass-through (`setCustomisation`) and is called on top of `applyCarFromStore`'s own `setCustomisation` — dead indirection | `Game.ts:437, 441-443` |
| L2 | `stepCar` uses `this.car.carModel === undefined` as a fallback — always defined; if `activeCar` isn't in `owned`, `indexOf` → −1 and stepping lands on `owned[0]` | `Game.ts:413-417` |
| L3 | `RACE.laps` vs `eventLaps` dual source of truth | `config.ts:56` / `Game.ts` |
| L4 | `lastEvent` accepted as any string; `startHandler` silently falls back to `EVENTS[0]` with no message | `Save.ts` / `Game.ts` |
| L5 | `migrate()` never checks `version` — a v2 profile is parsed as v1 | `Save.ts` |
| L6 | `onCrash` callback body is `void impact` — the opponent side of a collision produces no feedback | `Game.ts:922-926` |
| L7 | No `src/` gamepad path at all | `Input.ts` |
| L8 | Second `touchstart` orbit handler duplicates pointer logic — two drag paths, one for mouse one for touch, with different code | `Input.ts:151+` |
| L9 | `showResults` formats gaps in metres, `FINISHED` string, no times | `Game.ts:826-829` |
| L10 | `#pausepanel` has no Resume button; `#hint` `R` is labelled "grid" (players read it as respawn) | `index.html:493-500` |
| L11 | Two `@media` queries for a full mobile game | `index.html` |
| L12 | `this.audio.setMusicEnabled?.(st.music)` — optional call; if the audio engine changes signature, music silently stops | `Game.ts:660` |

---

## 5. Horizon X vs Forza Horizon 6 — feature gap matrix

| Capability | FH6 | Horizon X | Verdict |
|---|---|---|---|
| Tyre model / grip limit | Per-tyre μ, load transfer, slip curves, friction circle | Kinematic yaw + unbounded lateral damping | **Missing** |
| Understeer / oversteer | Core to every corner | Impossible (slip = 0.0°) | **Missing** |
| Drifting | Full drift physics, scoring, zones | Flag never true; Space does nothing | **Missing** |
| Gearbox / engine | Real gearbox, limiter, engine braking | `R`/`D` string, fake RPM | **Missing** |
| Per-car handling | 500+ cars, each distinct | 4 cars, identical physics | **Missing** |
| AI opponents | 11 cars, racecraft, rubber-banding, difficulty | 5 on rails, 12–15 s/lap slower, don't finish | **Missing** |
| Race rules | Checkpoints, wrong-way, penalties, flags, rolling start | Countdown only; lap scalar can be cheated | **Mostly missing** |
| Damage | Cosmetic + mechanical | None | **Missing** |
| Lap/sector timing | Sectors, ghosts, rivals, leaderboards, class records | Total + last lap only; results destroyed | **Missing** |
| Respawn / reset | "Reset car" to track | `R` deletes the race | **Broken** |
| Pause / settings | Full menus on all inputs incl. touch | No resume button, no touch pause, dead SFX toggle | **Broken** |
| Progression | Levels, festival, seasons, events, barn finds | 4 events, credits, 4 cars | **Very limited** |
| Open world | Yes | Single 2.8 km circuit | **Not comparable** |
| Weather/time | Dynamic, transitions | 6 static presets, instant swap | **Weaker** |
| Rain on car | Yes | Beading on glass/body (nice touch) | **Par** |
| Graphics | Ray tracing, RTGI, volumetric, 4K/120 | PBR, blend fallbacks, bloom, DoF, presets | **Expected gap** |
| Audio | Recorded engine, dynamic reverb, skid, gear shifts | Synthesis + 4 powertrain profiles, no skid | **Weaker** |
| Multiplayer | Online + ghosts | None | **Missing** |
| Loading / start | Title, loading, audio unlock | Black screen, no title | **Missing** |
| Accessibility | Huge suite | None | **Missing** |
| Key rebinding / pads | Full | None | **Missing** |
| Mobile | Not the point | Claims touch support, can't pause | **Broken** |

**Fairness note:** FH6 is a AAA title with a studio behind it — no browser project is going to
match it. The accusation is not "Horizon X isn't Forza", it is "Horizon X isn't even a
complete arcade racer yet, because two of the three pillars (grip and rules) are absent while
the third (presentation) is nearly finished."

---

## 6. What I would fix first (order of impact)

1. **C1 + C2 together: give the car a real grip limit and give the AI a real lap time.**
   Nothing else matters until a corner can be taken wrong. This is the difference between a
   driving game and a screensaver. Target: full-lock at 200 km/h must spin or understeer;
   rival lap ≈ 47–50 s so a clean player can win by 2–4 s, not 14.
2. **C3: lap validation.** Add checkpoints every ~100 m with a monotonic index, a wrong-way
   detector (dot of velocity with tangent < 0 for > 1 s), and a respawn-to-track key separate
   from restart.
3. **H4: wire per-car stats into the physics.** Scale `engineForce`, `mass`, `grip`, `drag`
   from `CARS[].stats[]` / `DEALERSHIP` numbers. The Bugatti must feel like a Bugatti.
4. **H5: fix the Space key.** Remove the 120 ms nitro-tap suppression or move nitro to a
   dedicated key; make the handbrake actually break rear grip (needs C1 first).
5. **H1/H2: fix the dead controls.** Apply `st.sfx`; add a resume button to `#pausepanel` and
   a pause/settings entry to touch.
6. **H6/H7: results.** Set `finishTime`, sort by time, show time gaps, keep the results until
   the player chooses Continue/Retry/Next, persist `bestLap` immediately.
7. **H3: at least fake a gearbox properly** (6 gears, RPM from speed/gear, gear indicator, shift
   sound) or remove the gear readout — a permanently "D" gear is worse than no gear.
8. **M1/M2: loading + input.** Title card with progress and an audio-unlock tap; validate the
   save; rebindable keys; gamepad.
9. **M3: feedback.** Start lights, wrong-way, off-track, position-change arrows, best-lap flash,
   final-lap banner.
10. **M4: mobile pass.** Safe areas, landscape, portrait HUD reflow, pause button.

The good news: everything in section 0's "presentation" list is already done and working. The
whole gap is in 1–4 above, and they are all in `Vehicle.ts`, `Opponents.ts` and `Game.ts` —
three files.
