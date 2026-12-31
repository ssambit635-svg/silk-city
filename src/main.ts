import { Game } from './core/game';
import { initDemHeightfield } from './world/heightfield';

const canvas = document.getElementById('game') as HTMLCanvasElement | null;
if (!canvas) throw new Error('Missing #game canvas in index.html');

// Phase 1.20: load the real-elevation DEM first (fast local fetch); any
// failure falls back to the procedural valley inside initDemHeightfield.
initDemHeightfield().finally(() => new Game(canvas));
