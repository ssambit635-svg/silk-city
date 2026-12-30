import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as RPointerEvent } from 'react';
import { Game } from './game/game';
import type { Hud } from './game/game';

type Screen = 'menu' | 'play' | 'pause' | 'dead';
const money = (n: number) => '$' + Math.floor(n).toLocaleString('en-US');

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game | null>(null);
  const [screen, setScreen] = useState<Screen>('menu');
  const [hud, setHud] = useState<Hud | null>(null);
  const [toast, setToast] = useState<{ id: number; t: string; sub?: string } | null>(null);
  const [why, setWhy] = useState('');
  const [error, setError] = useState(false);
  const [photo, setPhoto] = useState(false);
  const photoRef = useRef(false);
  const [touch] = useState(() => matchMedia('(pointer: coarse)').matches);

  useEffect(() => {
    let id = 0, timer = 0;
    try {
      const g = new Game(canvas.current!, {
        hud: setHud,
        toast: (t, sub) => {
          setToast({ id: ++id, t, sub });
          clearTimeout(timer);
          timer = window.setTimeout(() => setToast(null), 2800);
        },
        pause: () => {
          if (photoRef.current) return; /* Esc in photo mode exits the lock, not the photo */
          game.current?.pause();
          setScreen((s) => (s === 'play' ? 'pause' : s));
        },
        dead: (w) => { setWhy(w); setScreen('dead'); },
        photo: (on) => { photoRef.current = on; setPhoto(on); },
      });
      game.current = g;
    } catch (e) {
      console.error(e);
      setError(true);
    }
    return () => { clearTimeout(timer); game.current?.dispose(); game.current = null; };
  }, []);

  const play = useCallback(() => {
    const g = game.current;
    if (!g) return;
    if (screen === 'menu') g.reset();
    if (screen === 'dead') g.respawn();
    g.menu = false;
    g.start();
    setScreen('play');
  }, [screen]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.code === 'Enter' && screen !== 'play') { e.preventDefault(); play(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [play, screen]);

  const radar = useCallback((c: HTMLCanvasElement | null) => game.current?.setRadar(c), []);

  const restart = useCallback(() => {
    const g = game.current;
    if (!g) return;
    photoRef.current = false; setPhoto(false);
    g.reset();
    g.menu = false;
    g.start();
    setScreen('play');
  }, []);

  const toMenu = useCallback(() => {
    photoRef.current = false; setPhoto(false);
    game.current?.toMenu();
    setScreen('menu');
  }, []);

  return (
    <main className="game">
      <canvas ref={canvas} className="view" aria-label="Silk City, an anime-style 3D open-world driving game" />

      {screen === 'play' && hud && !photo && (
        <div className="hud">
          <section className="money">
            <strong>{money(hud.cash)}</strong>
            <span>Score {hud.score.toLocaleString('en-US')}</span>
            {hud.stars > 0 && (
              <div className={hud.searching ? 'stars searching' : 'stars'} aria-label={`Wanted level ${hud.stars}`}>
                {[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= hud.stars ? 'on' : ''}>★</i>)}
              </div>
            )}
          </section>

          {hud.title && (
            <section className="mission">
              <h2>{hud.title}</h2>
              <p>{hud.text}</p>
              <div className="facts">
                {hud.time >= 0 && <b className={hud.time < 11 ? 'low' : ''}>{Math.floor(hud.time / 60)}:{String(hud.time % 60).padStart(2, '0')}</b>}
                {hud.distance >= 0 && <span>{hud.distance} m</span>}
                <span>Level {hud.level}, {hud.done}/{hud.need} done</span>
              </div>
              {hud.enemy >= 0 && <div className="bar enemy"><i style={{ width: `${hud.enemy}%` }} /></div>}
            </section>
          )}

          <section className="radar">
            <canvas ref={radar} width={300} height={300} />
            <div className="bar health" aria-label="Health"><i style={{ width: `${hud.health}%` }} /></div>
            {hud.inCar && <div className="bar car" aria-label="Car condition"><i style={{ width: `${hud.carHealth}%` }} /></div>}
          </section>

          {hud.inCar && <section className="speed"><strong>{hud.speed}</strong><span>km/h</span></section>}
          {hud.prompt && !touch && <div className="prompt"><kbd>F</kbd>{hud.prompt}</div>}
          {hud.first && !hud.inCar && <div className="dot" />}
          {hud.arrow > -900 && <div className="mArrow" style={{ transform: `translateX(-50%) rotate(${hud.arrow}deg)` }} aria-hidden="true">▲</div>}
          {hud.arrest > 0.05 && <div className="arrest"><p>Keep moving or you will be arrested</p><div className="bar enemy"><i style={{ width: `${hud.arrest * 100}%` }} /></div></div>}
          {touch && <TouchPad game={game.current!} inCar={hud.inCar} canEnter={!!hud.prompt} />}
        </div>
      )}
      {screen === 'play' && toast && !photo && <div key={toast.id} className="toast" role="status"><strong>{toast.t}</strong>{toast.sub && <span>{toast.sub}</span>}</div>}
      {screen === 'play' && photo && <div className="photoHint">PHOTO MODE — press C or Esc to exit</div>}

      {screen === 'menu' && (
        <div className="menu">
          <div>
            <h1>Silk<br />City</h1>
            <p>An anime harbour city. Take a car. Chase the money. Lose the police.</p>
            {error ? <p className="error">This game needs WebGL. Turn on hardware acceleration in your browser and reload.</p>
              : <button onClick={play}>Play</button>}
            {!error && <p className="menuHint">{touch ? 'Left stick to move · on-screen buttons' : 'WASD drive · F enter car · T time of day · C photo mode'}</p>}
          </div>
        </div>
      )}
      {screen === 'pause' && (
        <div className="overlay">
          <div>
            <h1>Paused</h1>
            <div className="btnCol">
              <button onClick={play}>Resume</button>
              <button className="ghost" onClick={restart}>Restart run</button>
              <button className="ghost" onClick={() => game.current?.cycleTod()}>Time: {['Day', 'Sunset', 'Night'][hud?.tod ?? 0]} (T)</button>
              <button className="ghost" onClick={() => game.current?.cycleQuality()}>Quality (cycles)</button>
              <button className="ghost" onClick={() => game.current?.toggleMute()}>Sound {hud?.muted ? 'off' : 'on'} (M)</button>
              <button className="ghost" onClick={toMenu}>Quit to menu</button>
            </div>
            {!touch && (
              <dl>
                <dt>W A S D</dt><dd>Walk or drive</dd><dt>Mouse</dt><dd>Free camera, wheel to zoom</dd>
                <dt>F</dt><dd>Get in or out of a car</dd><dt>V</dt><dd>First or third person</dd>
                <dt>Shift</dt><dd>Sprint</dd><dt>Space</dt><dd>Jump, or handbrake</dd>
                <dt>H</dt><dd>Horn</dd><dt>M</dt><dd>Sound {hud?.muted ? 'off' : 'on'}</dd>
                <dt>T</dt><dd>Sunset / day / night</dd><dt>C</dt><dd>Photo mode</dd>
                <dt>Spray</dt><dd>Pink arch at bridge entrance: $150 repair + loses wanted level</dd>
              </dl>
            )}
          </div>
        </div>
      )}
      {screen === 'dead' && (
        <div className="overlay">
          <div>
            <h1>{why}</h1>
            <p>Score {hud?.score.toLocaleString('en-US')}. Best {hud?.best.toLocaleString('en-US')}. You lost 15% of your cash.</p>
            <div className="btnCol">
              <button onClick={play}>Continue</button>
              <button className="ghost" onClick={restart}>Restart run</button>
              <button className="ghost" onClick={toMenu}>Quit to menu</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function TouchPad({ game, inCar, canEnter }: { game: Game; inCar: boolean; canEnter: boolean }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  useEffect(() => () => { Object.assign(game.touch, { x: 0, y: 0, action: false, sprint: false }); }, [game]);
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = e.currentTarget.getBoundingClientRect();
    let x = (e.clientX - r.left - r.width / 2) / 46, y = (e.clientY - r.top - r.height / 2) / 46;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    game.touch.x = Math.abs(x) < 0.12 ? 0 : x;
    game.touch.y = Math.abs(y) < 0.12 ? 0 : y;
    setKnob({ x: x * 40, y: y * 40 });
  };
  const end = () => { game.touch.x = game.touch.y = 0; setKnob({ x: 0, y: 0 }); };
  const hold = (k: 'action' | 'sprint') => ({
    onPointerDown: () => { game.touch[k] = true; },
    onPointerUp: () => { game.touch[k] = false; },
    onPointerCancel: () => { game.touch[k] = false; },
    onPointerLeave: () => { game.touch[k] = false; },
  });
  return (
    <>
      <div className="stick" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); move(e); }} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <i style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
      </div>
      <div className="pads">
        <button onPointerDown={() => game.toggleView()}>View</button>
        {(inCar || canEnter) && <button className="hot" onPointerDown={() => game.useCar()}>{inCar ? 'Get out' : 'Get in'}</button>}
        {!inCar && <button {...hold('sprint')}>Sprint</button>}
        <button {...hold('action')}>{inCar ? 'Brake' : 'Jump'}</button>
      </div>
    </>
  );
}
