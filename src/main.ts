import { Game } from './core/game';
import { initDemHeightfield } from './world/heightfield';

const canvas = document.getElementById('game') as HTMLCanvasElement | null;
if (!canvas) throw new Error('Missing #game canvas in index.html');

/** Last-resort diagnostic: a startup fault must surface the exact error
 *  instead of leaving a silent black page (Phase 1.22.1 hotfix). */
function showFatal(err: unknown): void {
  const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
  console.error('[fatal] game failed to start:', err);
  const div = document.createElement('div');
  div.style.cssText =
    'position:fixed;left:12px;right:12px;bottom:12px;z-index:99;background:#1a0f0f;color:#ffb4a2;' +
    'border:1px solid #a33;padding:12px 16px;font:13px/1.5 ui-monospace,monospace;' +
    'white-space:pre-wrap;border-radius:8px;';
  div.textContent =
    `Wind Isle failed to start:\n${msg}\n\n` +
    'Please screenshot this and report it. If this appeared right after an update, ' +
    'hard-refresh (Ctrl+Shift+R) once — a stale cached page can point at dead files.';
  document.body.appendChild(div);
}

// Phase 1.20: load the real-elevation DEM first (fast local fetch); any
// failure falls back to the procedural valley inside initDemHeightfield.
// The 12 s timeout guarantees the game always boots: a stalled DEM fetch
// must never leave an eternal black screen.
let started = false;
const start = () => {
  if (started) return;
  started = true;
  try {
    new Game(canvas!);
  } catch (err) {
    showFatal(err);
  }
};
initDemHeightfield().finally(start);
setTimeout(() => {
  if (!started) console.warn('[main] DEM load stalled — booting procedural fallback');
  start();
}, 12000);
