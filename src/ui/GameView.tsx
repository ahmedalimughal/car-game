import { useEffect, useRef, useState } from 'react';
import { Game, type HudState } from '../game/Game';
import { useStore } from '../game/store';
import type { SaveData } from '../game/state/save';
import type { LaunchOptions } from '../App';
import { HUD } from './HUD';
import { PauseMenu } from './PauseMenu';
import { TouchControls } from './TouchControls';
import { Btn, Keycap, ProgressBar, useLayer } from './kit';
import { uiSound } from './uiSound';

const TIPS = [
  'Pakistan drives on the left. Keep left and overtake on the right.',
  'Speed breakers are everywhere in DHA residential streets — slow down before them.',
  'Open the map, click any place and press Enter to set a GPS waypoint.',
  'Stop at a petrol pump to refuel and repair. Petrol costs Rs 265 per litre.',
  'Ignoring a red light earns an e-Challan of Rs 500.',
  'The cockpit camera puts you in a right-hand-drive seat with a live mirror.',
  'Taxi passengers tip for smooth driving — avoid hard braking and kerbs.',
  'Every road, building and coastline comes from real OpenStreetMap data.',
];

export function GameView({ save, region, launch, onExit }: { save: SaveData; region: string; launch: LaunchOptions; onExit(s: SaveData): void }) {
  const [attempt, setAttempt] = useState(0);
  return <GameHost key={attempt} save={save} region={region} launch={launch} onExit={onExit} onRetry={() => setAttempt((a) => a + 1)} />;
}

function GameHost({ save, region, launch, onExit, onRetry }: { save: SaveData; region: string; launch: LaunchOptions; onExit(s: SaveData): void; onRetry(): void }) {
  const host = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);

  useEffect(() => {
    const g = new Game({
      container: host.current!,
      save: structuredClone(save),
      regionId: region,
      spawn: launch.spawn,
      mission: launch.mission,
      lesson: launch.lesson,
      weather: launch.weather,
      hour: launch.hour,
    });
    setGame(g);
    if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = g; // test/debug hook (dev only)
    g.init();
    // audio may only start after a user gesture (autoplay policy)
    const start = () => {
      if (!g.store.get().paused) g.audio.start();
    };
    window.addEventListener('pointerdown', start, { once: true });
    window.addEventListener('keydown', start, { once: true });
    return () => {
      window.removeEventListener('pointerdown', start);
      window.removeEventListener('keydown', start);
      g.dispose();
      if (import.meta.env.DEV) {
        const w = window as unknown as { __game?: Game };
        if (w.__game === g) delete w.__game; // don't keep a disposed world alive
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="game-root">
      <div ref={host} className="game-canvas" />
      {game && <GameOverlay game={game} onExit={() => onExit(game.save)} onRetry={onRetry} />}
    </div>
  );
}

function GameOverlay({ game, onExit, onRetry }: { game: Game; onExit(): void; onRetry(): void }) {
  const s = useStore(game.store);
  const touch = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  // keep the loading screen mounted briefly to fade into the game
  const [loadingGone, setLoadingGone] = useState(false);
  useEffect(() => {
    if (!s.ready) return;
    const t = setTimeout(() => setLoadingGone(true), 460);
    return () => clearTimeout(t);
  }, [s.ready]);

  // Cursor: hidden and locked to the game while driving; Esc (or losing the lock) opens the pause menu.
  const playing = s.ready && !s.paused && !s.failure && !s.result && !touch;
  useEffect(() => {
    const el = game.renderer?.domElement;
    if (!el) return;
    let released = false; // we released it ourselves (menu/dialog), so don't treat it as Esc
    const lock = () => {
      if (document.pointerLockElement === el) return;
      try {
        const r = el.requestPointerLock() as unknown as Promise<void> | undefined;
        r?.catch?.(() => {}); // refused without a click (or right after Esc): the next click locks
      } catch {
        /* not supported */
      }
    };
    const onChange = () => {
      if (document.pointerLockElement !== el && !released && playing) game.setPaused(true);
    };
    const onClick = () => playing && lock();
    document.body.classList.toggle('playing', playing); // hides the cursor even when the lock was refused
    document.addEventListener('pointerlockchange', onChange);
    el.addEventListener('click', onClick);
    if (playing) lock();
    else if (document.pointerLockElement === el) {
      released = true;
      document.exitPointerLock();
    }
    return () => {
      released = true;
      document.removeEventListener('pointerlockchange', onChange);
      el.removeEventListener('click', onClick);
    };
  }, [game, playing]);
  useEffect(() => () => {
    document.body.classList.remove('playing');
    if (document.pointerLockElement) document.exitPointerLock();
  }, []);

  return (
    <>
      {s.ready && <HUD game={game} s={s} />}
      {s.ready && touch && !s.paused && <TouchControls game={game} />}
      {s.ready && s.failure && !s.paused && <FailureScreen game={game} f={s.failure} money={s.money} />}
      {s.ready && s.result && !s.paused && <ResultScreen game={game} r={s.result} />}
      {s.paused && <PauseMenu game={game} s={s} onExit={onExit} />}
      {!loadingGone && <Loading s={s} out={s.ready} onRetry={onRetry} onBack={onExit} />}
    </>
  );
}

function Loading({ s, out, onRetry, onBack }: { s: HudState; out: boolean; onRetry(): void; onBack(): void }) {
  const [tip, setTip] = useState(() => Math.floor(Math.random() * TIPS.length));
  useEffect(() => {
    const t = setInterval(() => setTip((i) => (i + 1) % TIPS.length), 6000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className={`loading ${out ? 'out' : ''}`} aria-busy={!out}>
      <div className="shade" />
      <div className="content">
        <div className="muted" style={{ letterSpacing: '0.18em', fontSize: 13, textTransform: 'uppercase' }}>DHA · Clifton · Sea View</div>
        <h2>Karachi Drive</h2>
        {s.loadError ? (
          <>
            <div className="error-line">Could not start: {s.loadError}</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Btn kind="primary" onClick={onRetry}>Retry</Btn>
              <Btn onClick={onBack}>Main menu</Btn>
            </div>
          </>
        ) : (
          <>
            <ProgressBar value={s.loadProgress} />
            <div className="stage">
              <span>{s.loadingText}</span>
              <span className="num">{Math.round(s.loadProgress * 100)}%</span>
            </div>
          </>
        )}
        <div className="tip" key={tip}>
          <b>TIP</b>
          {TIPS[tip]}
        </div>
      </div>
    </div>
  );
}

function ResultScreen({ game, r }: { game: Game; r: NonNullable<HudState['result']> }) {
  // passes clear themselves after a few seconds so driving can continue
  useEffect(() => {
    uiSound.confirm();
    if (!r.ok) return;
    const t = setTimeout(() => game.dismissResult(), 7000);
    return () => clearTimeout(t);
  }, [r, game]);
  const retry = r.type && game.canRetry;
  useLayer({
    onKey: (e) => {
      if (e.key === 'Enter') {
        if (!r.ok && retry) game.retryMission();
        else game.dismissResult();
        return true;
      }
      if (e.key === 'Backspace') return game.dismissResult(), true;
    },
  });
  return (
    <div className={`result ${r.ok ? 'ok' : 'fail'}`} role="alertdialog">
      <div className="box">
        <div className="k">{r.ok ? 'Mission passed' : 'Mission failed'}</div>
        <h2>{r.title.replace(/ (complete|failed)$/, '')}</h2>
        <p>{r.text}</p>
        {r.reward > 0 && <div className="reward num">+ Rs {r.reward.toLocaleString('en-PK')}</div>}
        <div className="actions">
          {!r.ok && retry && (
            <Btn kind="primary" onClick={() => game.retryMission()}>
              <Keycap k="Enter" ghost /> Retry
            </Btn>
          )}
          <Btn kind={r.ok ? 'primary' : undefined} onClick={() => game.dismissResult()}>
            <Keycap k={r.ok ? 'Enter' : 'Bksp'} ghost /> Continue
          </Btn>
        </div>
      </div>
    </div>
  );
}

function FailureScreen({ game, f, money }: { game: Game; f: NonNullable<HudState['failure']>; money: number }) {
  useEffect(() => uiSound.error(), [f.kind]);
  return (
    <div className="failure" role="alertdialog">
      <h2>{f.title}</h2>
      <p>{f.text}</p>
      <div className="cost">{f.cost > 0 ? `Cost Rs ${f.cost.toLocaleString('en-PK')} · You have Rs ${money.toLocaleString('en-PK')}` : 'Free'}</div>
      <div className="actions">
        <Btn kind="primary" onClick={() => game.resetVehicle()}>
          <Keycap k={f.key} ghost /> {f.action}
        </Btn>
        <Btn onClick={() => game.dismissFailure()}>Not now</Btn>
      </div>
    </div>
  );
}
