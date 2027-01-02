import * as BABYLON from '@babylonjs/core';
import { Game } from './game/Game';

const canvas = document.getElementById('game') as HTMLCanvasElement | null;
if (!canvas) throw new Error('Missing #game canvas in index.html');

function showFatal(err: unknown): void {
  const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
  console.error('[fatal] Horizon X failed to start:', err);
  const div = document.createElement('div');
  div.style.cssText =
    'position:fixed;left:12px;right:12px;bottom:12px;z-index:99;background:#1a0f0f;color:#ffb4a2;' +
    'border:1px solid #a33;padding:12px 16px;font:13px/1.5 ui-monospace,monospace;' +
    'white-space:pre-wrap;border-radius:8px;';
  div.textContent = `Horizon X failed to start:\n${msg}\n\nScreenshot this and report it. Hard-refresh (Ctrl+Shift+R) sometimes fixes stale-file issues.`;
  document.body.appendChild(div);
}

try {
  // expose Babylon for the photo-mode/debug console and tooling
  (window as unknown as { BABYLON?: typeof BABYLON }).BABYLON = BABYLON;
  const game = new Game(canvas);
  // let the menu / touch buttons reach the game helpers
  (window as unknown as { __game?: Game }).__game = game;
} catch (err) {
  showFatal(err);
}
