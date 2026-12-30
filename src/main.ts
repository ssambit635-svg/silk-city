import { Game } from './core/game';

const canvas = document.getElementById('game') as HTMLCanvasElement | null;
if (!canvas) throw new Error('Missing #game canvas in index.html');

new Game(canvas);

