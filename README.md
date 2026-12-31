# Wind Isle

A third-person exploration sandbox (Vite + TypeScript + Three.js): on-foot
samurai character (Mixamo model with procedural fallback), rideable horse,
streamed open valley world, quality presets, touch controls.

Live build: https://silk-city.vercel.app (main branch auto-deploys)

## Terrain data — real elevation (Phase 1.20)

The valley terrain is generated from a **real digital elevation model**:

- **Region:** Camiguin island, Philippines — a ~10 × 10 km window
  (longitudes 124.567236…124.876751 E, latitudes 9.017559…9.322986 N in the
  source export; the in-game window is the central 334 × 334 px).
- **Source:** ASTER Global DEM (30 m, USGS/METI), via the terrain.party export
  of the Kamigen project (`OpenStudiosCo/kamigen.com`, `assets/terrain.party/`).
  The source PNG uses the Cities: Skylines 16-bit encoding
  (1512 counts = 0 m, 61450 counts = 1625 m, ocean coded 0); it was decoded,
  median-filtered, hole-filled, cropped, and re-encoded for this project.
- **Shipped files:** `assets/terrain/dem.bin` — int16 little-endian elevation,
  metres × 10, row-major (north→south rows, west→east columns), 334 × 334 px,
  223 KB. `assets/terrain/dem.json` — metadata: source info, the D8
  lowest-path river polyline, village positions, A\* dirt-path connectors and
  the summit, all in world metres.
- **Scale:** 1 DEM pixel = 30 world units (1 unit = 1 m). Vertical
  exaggeration lives in `src/config.ts` (`terrain.dem.verticalExaggeration`,
  default 1.0 = true elevation).
- **Attribution:** Elevation data © USGS/METI (ASTER GDEM), distributed via
  the Kamigen project's terrain.party export. Please credit ASTER GDEM /
  USGS-METI if you reuse `dem.bin`.

If `assets/terrain/dem.bin` / `dem.json` are missing or unreadable, the game
automatically falls back to the original procedural valley — nothing else
changes.

## Houses

The three villages on the elevation terrain use timber-frame houses
(`src/world/houses.ts`): stone plinths, visible post-and-beam frames,
weathered-plank walls (`weathered_planks` scan) with plaster panels, curved
thatch/tile roofs, engawa verandas, shoji windows and sliding doors, clustered
around dirt courtyards with wells/shrines, fences and paths.

## Develop

```bash
npm install
npm run dev      # dev server (5173)
npm run build    # production build + type check happens in CI-less flow below
npx tsc --noEmit # type check
```

All tuning lives in `src/config.ts`; see `DEVELOPMENT.md` for the full phase
history and design notes.
