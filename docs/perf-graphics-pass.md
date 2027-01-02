# Horizon X — smoothness + graphics pass

The audit left the gameplay defects queued. This pass was scoped to the two things asked for:
**frame smoothness** and **visual fidelity**. Everything below is implemented and builds clean
(`tsc --noEmit`, `npm test` 44/44, `vite build`).

Measured against the build before this pass (`38c3890`), and verified headlessly with a
Babylon `NullEngine` scene-graph probe.

---

## What the numbers said first

| Probe | Before | After |
|---|---|---|
| Physics frame-rate independence | 46.45 s/lap at 24 fps **and** 240 fps | unchanged (was already correct) |
| World draw-call groups | 62 | 62 (GPU instances already batch) |
| Shadow casters in the world | **0** | **270** |
| Anisotropic level on materials | **not set** (trilinear only) | min(16, GPU max) |
| SSAO / MSAA preset fields consumed | **none** (`ssao`, `ssaoRatio` dead) | all driven by the preset |
| Resolution adaptation | one-shot, unrecoverable, locked at 1.25 | continuous dynamic-resolution governor |
| Sky panorama resolution | 2048×1024 hard-coded | 1024–4096 by preset |
| IBL cubemap | 128 px hard-coded | 64–256 px by preset |

The two surprises: **the world cast no shadows at all** (only the two cars are registered with
the shadow generator, so the gantry, grandstands, fences and trees were unshadowed — and the
cars' shadows fell on an unshadowed road), and **the frame-rate smoothing was already
frame-rate independent**, so the stutter had to be render-side.

---

## Smoothness

### 1. Dynamic-resolution governor (replaces the one-shot watchdog)

`src/game/Game.ts` — `governResolution()` / `shedEffect()` / `setScalingLevel()`

Old behaviour: 2.5 s after start, if fps < 38, drop SSAO once and lock hardware scaling at
1.25 forever. Consequences: a mid-range laptop stayed permanently soft; a fast machine could
never go back; and after a window resize (Babylon re-derives the level from DPR) the "locked"
value was lost.

New behaviour, evaluated every ~0.75 s:

- watches **both** the average frame time and the **worst single frame** (one 45 ms hitch is a
  visible stutter even when the average is 60 fps);
- **steps down** the internal resolution immediately (×1.18 per window), which is O(pixels) for
  the whole forward pass + bloom + SSAO + all transparencies;
- only once at the resolution **floor** does it shed effects, in order: motion blur → ambient
  occlusion → drop the whole preset to BALANCED;
- **steps up** only after 3 consecutive good windows, so the resolution never pumps;
- **never** exceeds the preset the user chose (the ceiling), and never goes below a floor
  derived from that preset;
- when there is nothing left to shed, it holds and stops degrading instead of thrashing;
- `engine.getHardwareScalingLevel()` is mirrored back (`syncScalingFromEngine`) so the
  governor's own copy can never go stale after a preset change;
- while the **menu** is up the governor is paused: the front-end cost is DOM compositing, not
  pixel count, so scaling the buffer down there would only soften the showroom.

Choosing a preset (or pressing the graphics key) resets the governor and re-enables everything
that was auto-shed.

### 2. Engine / DPR correctness

`new BABYLON.Engine(..., true)` — the fourth argument (`adaptToDeviceRatio`) is now on, so
Babylon derives the backing store from the canvas' CSS size and the device pixel ratio. This
is what makes the governor's level meaningful on a retina display, and it also fixes the
`preserveDrawingBuffer: true` context (removed — nothing reads pixels back; it was forcing an
extra full-frame copy on every present).

### 3. Shadow memory/transfer costs

- shadow filtering (`useKernelBlur` / blur kernel / Poisson) is now driven by the preset —
  BALANCED gets a hard shadow instead of a 24-tap blurred 1024² map;
- the **world** is registered as shadow casters (see graphics below), so the map is no longer
  paying for a pass that only contained two cars.

### 4. DOM churn

- `HUD.setSpeed / setRace / setTime / setNitro` now **diff every value** and only touch the DOM
  when it actually changed. Previously `textContent` and `style.width` were written on every
  frame for six elements — a style recalc + paint of the HUD layer per frame, even with the car
  stationary and the gear permanently `D`.
- `backdrop-filter: blur(10px)` on the menu buttons is gated behind `body.menu` (it only runs
  while the shell is on screen), and the panel's `blur(2px)` is gone (the panel is already
  ~90% opaque). A backdrop blur over a WebGL canvas forces a readback of the live frame.
- The resize handler is coalesced to one `engine.resize()` per animation frame (it reallocates
  the shadow map, SSAO buffers and the bloom chain, so a window drag used to fire it dozens of
  times a second) and now also listens to `orientationchange`.

### 5. Menu-mode render cost

The showroom already hid the world; now it also switches off the per-pixel passes that buy
nothing on a studio pedestal — grain, chromatic aberration, sharpen — and `syncSsao()` keeps
ambient occlusion detached whenever `inMenu` is true (it is the single owner of that state, so
the governor, the weather swap and the showroom can no longer fight over it). Entering a race
re-applies the preset and `atmo.refresh()` restores everything.

### 6. Small per-frame wins

- `camera.getDirection(axis)` allocated a new `Vector3` every frame → `getDirectionToRef` into
  a scratch vector.
- `world.followCar(pos)` already reuses one vector (commented so it stays that way).

---

## Graphics

### 1. World shadows (the big one)

`World.registerWorldShadows()` registers every static silhouette in the shadow map: the
gantry, grandstands and their seating, the fences, barriers, kerb-side props, the tyre stacks,
the trees and bushes (via their instanced source meshes), the start line. Excluded by design:
the ridge ring, the sky dome, the ground plane itself (it only receives), the 1 m centre dashes,
the loose gravel pebbles and the sun disc.

Result: a 14 m gantry now throws a shadow across the straight at golden hour, and the cars'
shadows finally land on a road that is itself in shadow — which is most of what makes a
racing screenshot read as "lit" rather than "rendered".

### 2. Anisotropic filtering

`Materials.maxAnisotropy(scene)` caps to what the GPU reports (≤16) and every generated
texture now uses it. This matters most on the track ribbon, whose V coordinate is compressed
17× (1/17 per metre): trilinear filtering alone picks a mip level that has averaged the
asphalt aggregate into a grey smear about 30 m ahead of the car. Aniso is essentially free on
desktop GPUs, and it is the difference between "textured tarmac" and "textured tarmac at
distance".

### 3. Resolution of the sky and the reflections

- the equirect sky panorama scales with the preset: **4096×2048** on CINEMATIC (a 2048-wide
  panorama is only ~5.7 px per degree — a visibly soft horizon on a 1440p display), 2048 on
  ULTRA/HIGH, 1024 on BALANCED;
- the IBL cubemap that PBR paint and glass actually reflect is now 256 / 128 / 64 px faces
  instead of a hard-coded 128;
- `Atmosphere.setEnvSize()` rebuilds them without a full preset re-apply.

### 4. Dithering

ACES tone mapping compresses a wide scene range into 8-bit output, which makes the near-black
half of the night and dusk sky gradients band into rings. `imageProcessing.ditheringEnabled` is
on — a per-pixel hash, no extra pass.

### 5. Preset fields that were dead are now live

`ssao` and `ssaoRatio` in `QUALITY` were read nowhere. They now set `totalStrength` and the AO
buffer ratio, and BALANCED genuinely has no ambient occlusion.

---

## Verification

- `npx tsc --noEmit` — clean
- `npm test` — `physics: ALL PASS (44)`
- `npm run build` — succeeds (19 s)
- NullEngine probe: every preset applies without throwing, `disableMotionBlur()` returns
  `true` once then `false`, motion blur re-enables and ramps, world shadow casters go 0 → 270,
  the physics lap time is identical at 24 / 30 / 60 / 90 / 144 / 240 fps.
- The QA probe from the audit is untouched and still reproduces: `npx tsx test/audit.probe.ts`

**Not measured:** real-GPU frame time. There is no browser in this sandbox, so the resolution
governor's thresholds (22 ms average / 45 ms worst) are reasoned from frame-time budgets rather
than tuned on hardware. They are conservative on purpose; the governor recovers automatically.

**Still queued (from the audit, not touched this pass):** grip model, AI pace, lap checkpoints,
per-car stats in physics, the dead SFX toggle, touch pause, gear display, results screen.
