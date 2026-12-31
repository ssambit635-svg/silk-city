/*
 * The dirt path network (XZ waypoints, metres).
 *
 * Procedural mode: one main route south coast → village green → west forest
 * huts → NW spur, plus NE and SE branches. DEM mode (Phase 1.20): routes are
 * replaced at startup by the DEM-derived village connector paths baked into
 * assets/terrain/dem.json (see heightfield.ts applyDemMode). Terrain
 * colouring (worn dirt + slight depression), grass bare-patches and hut
 * orientation all query this one definition.
 */
export let PATH_ROUTES: [number, number][][] = [
  // main: south coast → village → forest huts → NW spur
  [
    [8, 300],
    [2, 205],
    [0, 140],
    [-4, 108],
    [-16, 86],
    [-10, 66],
    [0, 74], // through the village green (spawn stands on the path)
    [-60, 58],
    [-140, 44],
    [-205, 30], // forest hut cluster
    [-285, 44],
    [-320, -20],
    [-260, -140],
    [-170, -220],
  ],
  // NE branch: village → ridge base
  [
    [6, 78],
    [60, 86],
    [120, 60],
    [190, -30],
    [255, -120],
    [310, -200],
  ],
  // SE branch: village → coastal huts
  [
    [4, 66],
    [70, 110],
    [150, 158],
    [220, 196],
    [258, 210],
  ],
];

/** DEM mode: swap in the elevation-derived routes (called once at startup). */
export function setPathRoutes(routes: [number, number][][]) {
  if (Array.isArray(routes) && routes.length) PATH_ROUTES = routes;
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const len2 = abx * abx + abz * abz;
  let t = len2 > 0 ? ((px - ax) * abx + (pz - az) * abz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + abx * t;
  const cz = az + abz * t;
  return Math.hypot(px - cx, pz - cz);
}

/** Distance from a point to the nearest path segment (metres). */
export function distToPath(x: number, z: number): number {
  let best = Infinity;
  for (const route of PATH_ROUTES) {
    for (let i = 0; i < route.length - 1; i++) {
      const d = distToSegment(x, z, route[i][0], route[i][1], route[i + 1][0], route[i + 1][1]);
      if (d < best) best = d;
    }
  }
  return best;
}

/** Nearest point ON the path (huts turn to face it). */
export function nearestPathPoint(x: number, z: number, out: { x: number; z: number }): { x: number; z: number } {
  let best = Infinity;
  out.x = PATH_ROUTES[0][0][0];
  out.z = PATH_ROUTES[0][0][1];
  for (const route of PATH_ROUTES) {
    for (let i = 0; i < route.length - 1; i++) {
      const [ax, az] = route[i];
      const [bx, bz] = route[i + 1];
      const abx = bx - ax;
      const abz = bz - az;
      const len2 = abx * abx + abz * abz;
      let t = len2 > 0 ? ((x - ax) * abx + (z - az) * abz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const cx = ax + abx * t;
      const cz = az + abz * t;
      const d = Math.hypot(x - cx, z - cz);
      if (d < best) {
        best = d;
        out.x = cx;
        out.z = cz;
      }
    }
  }
  return out;
}
