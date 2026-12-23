import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Game, HudState, Toast } from '../game/Game';
import { formatDist, stepText } from '../game/nav/Navigator';
import { Minimap } from './Minimap';
import { Icon, stepIconName, weatherIconName, type IconName } from './icons';
import { Keycap } from './kit';

const MM_SIZE = { small: [230, 150], medium: [290, 190], large: [360, 236] } as const;

/** Shows a value for `ms`, then fades it out; re-triggers whenever `key` changes. */
function useTransient(key: unknown, ms: number, enabled = true) {
  const [st, setSt] = useState<'off' | 'in' | 'out'>('off');
  useEffect(() => {
    if (key === null || key === undefined || key === '' || !enabled) {
      if (!enabled) setSt('off');
      return;
    }
    setSt('in');
    const a = setTimeout(() => setSt('out'), ms);
    const b = setTimeout(() => setSt('off'), ms + 700);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [key, ms, enabled]);
  return st;
}

export function HUD({ game, s }: { game: Game; s: HudState }) {
  const set = game.save.settings;
  const cinematic = s.cameraMode === 'cinematic';
  const cockpit = s.cameraMode === 'cockpit';
  const hidden = cinematic || !set.hudVisible || s.paused;
  const [mw, mh] = MM_SIZE[set.minimapSize];
  const style = { ['--mm-w' as string]: `calc(var(--u) * ${mw})`, ['--mm-h' as string]: `calc(var(--u) * ${mh})` } as CSSProperties;
  const saving = s.toasts.some((t) => t.kind === 'save');
  const feed = s.toasts.filter((t) => t.kind !== 'save');
  const cam = useTransient(s.camera, 1300, !hidden);

  return (
    <div className={`hud ${hidden ? 'hidden' : ''} ${set.highContrast ? 'hc' : ''} ${cinematic ? 'letterbox' : ''}`} style={style}>
      <div className="hud-frame">
        {/* top-left: contextual help and interaction prompts */}
        <div className="hud-tl">
          {s.help && <HelpCard key={s.help.id} game={game} h={s.help} />}
          {s.prompts.map((p) => (
            <div key={p.id} className={`prompt ${p.tone ?? ''}`}>
              {p.key && <Keycap k={p.key} />}
              <span>{p.text}</span>
            </div>
          ))}
        </div>

        {/* top-centre: GPS */}
        <div className="hud-tc">
          {s.nav?.active && <Gps s={s} />}
          {set.showFps && <div className="fps">{s.fps} FPS</div>}
        </div>

        {/* top-right: cash, mission, conditions */}
        <div className="hud-tr">
          <Cash money={s.money} delta={s.moneyDelta} reduced={set.reducedMotion} />
          {s.mission && <MissionBox s={s} />}
          <div className="hud-chip cond-chip">
            <Icon name={weatherIconName(s.weather)} /> <span className="num">{s.time}</span> · {s.weatherLabel}
          </div>
          {cam !== 'off' && <div key={s.camera} className="cam-label hud-shadow">{s.camera}</div>}
        </div>

        {/* bottom-left: feed, minimap, condition bars */}
        <div className="hud-bl">
          <div className="feed">
            {feed.map((t) => (
              <Note key={t.id} t={t} />
            ))}
          </div>
          <div className="mm-block">
            <Minimap game={game} rotate={set.minimapRotate} zoom={1} />
            <Bars health={s.health} fuel={s.fuel} litres={s.fuelLitres} />
          </div>
        </div>

        {/* bottom-centre: mission objective subtitles */}
        <div className="hud-bc">{s.mission && <div key={s.mission.objective} className="objective hud-shadow" style={{ ['--sub-scale' as string]: { small: 0.85, medium: 1, large: 1.25 }[set.subtitleSize] } as CSSProperties}>{s.mission.objective}</div>}</div>

        {/* bottom-right: location / vehicle titles and instruments */}
        <div className="hud-br">
          <Titles s={s} />
          {saving && (
            <div className="save-ind">
              <i /> Saving
            </div>
          )}
          <div className={`speedo ${cockpit || s.onFoot ? 'off' : ''}`} aria-hidden={cockpit || s.onFoot}>
            <div className="side">
              {s.signal && s.signal.dist < 140 && (
                <div className={`signal hud-chip ${s.signal.state}`}>
                  <span className="lamp" />
                  <span>{s.signal.state.toUpperCase()}</span>
                  <span className="muted num">{formatDist(s.signal.dist)}</span>
                </div>
              )}
              {s.speedLimit > 0 && <div className={`limit ${s.speed > s.speedLimit + 5 ? 'over' : ''}`} title="Speed limit">{s.speedLimit}</div>}
              <Tells s={s} />
              <div className="gear hud-shadow">
                {s.gear}
                <small>{s.automatic ? 'AUTO' : 'MANUAL'}</small>
              </div>
            </div>
            <Dial speed={s.speed} rpm={s.rpm} redline={s.redline} />
          </div>
        </div>
      </div>
      <MissionIntro intro={s.missionIntro} />
      <div className="osm-attrib">
        © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors
      </div>
    </div>
  );
}

function HelpCard({ game, h }: { game: Game; h: NonNullable<HudState['help']> }) {
  return (
    <div className="help-card" onClick={() => game.dismissHelp()}>
      <div className="t">{h.title}</div>
      <div className="d">{h.text}</div>
      {h.keys && (
        <div className="k">
          {h.keys.map((k) => (
            <Keycap key={k} k={k} />
          ))}
        </div>
      )}
    </div>
  );
}

function Gps({ s }: { s: HudState }) {
  const nav = s.nav!;
  return (
    <div className="gps">
      <Icon name={stepIconName(nav.nextStep?.type)} className="arrow" />
      <div>
        <div className="d">{nav.recalculating ? '—' : formatDist(nav.nextStepDist)}</div>
        <div className="i">{nav.recalculating ? 'Recalculating route' : stepText(nav.nextStep)}</div>
        <div className="r">
          {nav.label} · <span className="num">{formatDist(nav.remaining)}</span>
        </div>
      </div>
    </div>
  );
}

/** Cash with an animated count when it changes; the delta floats beneath. */
function Cash({ money, delta, reduced }: { money: number; delta: HudState['moneyDelta']; reduced: boolean }) {
  const [shown, setShown] = useState(money);
  const from = useRef(money);
  useEffect(() => {
    if (reduced) {
      setShown(money);
      from.current = money;
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = () => {
      const k = Math.min(1, (performance.now() - start) / 650);
      const v = Math.round(a + (money - a) * (1 - (1 - k) ** 3));
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = money;
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      from.current = money;
    };
  }, [money, reduced]);
  return (
    <>
      <div className="cash hud-shadow num">
        <span className="cur">Rs</span>
        {shown.toLocaleString('en-PK')}
      </div>
      {delta && delta.amount !== 0 && (
        <div key={delta.id} className={`cash-delta hud-shadow num ${delta.amount > 0 ? 'plus' : 'minus'}`}>
          {delta.amount > 0 ? '+' : '−'} Rs {Math.abs(delta.amount).toLocaleString('en-PK')}
        </div>
      )}
    </>
  );
}

function MissionBox({ s }: { s: HudState }) {
  const m = s.mission!;
  return (
    <div className="mission-box">
      <div className="mb-head">{m.title}</div>
      <div className="mb-row">
        <span className="muted">{m.timeLeft !== null ? 'Time left' : 'Time'}</span>
        <span className={`v ${m.timeLeft !== null && m.timeLeft < 15 ? 'low' : ''}`}>{fmtTime(m.timeLeft ?? m.elapsed)}</span>
      </div>
      {m.progress && (
        <div className="mb-row">
          <span className="muted">Progress</span>
          <span className="v">{m.progress.replace(/^Checkpoint\s*/, '')}</span>
        </div>
      )}
      {m.condition !== null && (
        <div className="mb-row">
          <span className="muted">{m.type === 'taxi' ? 'Passenger comfort' : 'Food condition'}</span>
          <span className={`v ${m.condition < 40 ? 'low' : ''}`}>{Math.round(m.condition)}%</span>
        </div>
      )}
      <div className="mb-row">
        <span className="muted">Reward</span>
        <span className="v" style={{ color: 'var(--money)' }}>Rs {m.reward.toLocaleString()}</span>
      </div>
    </div>
  );
}

const NOTE_ICON: Record<Toast['kind'], IconName> = {
  money: 'cash', expense: 'cash', mission: 'target', warning: 'warning', bad: 'warning', good: 'check', info: 'info', save: 'save',
};
const NOTE_TITLE: Partial<Record<Toast['kind'], string>> = { money: 'Earned', expense: 'Spent', warning: 'Warning', mission: 'Mission' };

function Note({ t }: { t: Toast }) {
  const title = t.title ?? NOTE_TITLE[t.kind];
  return (
    <div className={`note ${t.kind}`} role="status">
      <Icon name={NOTE_ICON[t.kind]} className="ni" />
      <div>
        {title && <div className="nt">{title}</div>}
        <div>
          {t.text}
          {t.count > 1 && <span className="nx">×{t.count}</span>}
        </div>
      </div>
      {t.amount !== undefined ? <div className="na">{t.amount > 0 ? '+' : '−'}Rs {Math.abs(t.amount).toLocaleString('en-PK')}</div> : <span />}
    </div>
  );
}

const Bars = memo(function Bars({ health, fuel, litres }: { health: number; fuel: number; litres: number }) {
  const h = Math.round(health);
  return (
    <>
      <div className="bars">
        <div className={`bar health ${h < 25 ? 'low' : ''}`} title="Vehicle condition">
          <i style={{ transform: `scaleX(${Math.max(0, h) / 100})` }} />
        </div>
        <div className={`bar fuel ${fuel < 0.12 ? 'low' : ''}`} title="Fuel">
          <i style={{ transform: `scaleX(${Math.max(0, Math.min(1, fuel))})` }} />
        </div>
      </div>
      <div className="bar-labels hud-shadow">
        <span>
          Condition <b>{h}%</b>
        </span>
        <span>
          Fuel <b>{litres.toFixed(1)} L</b>
        </span>
      </div>
    </>
  );
});

function Tells({ s }: { s: HudState }) {
  const L = (s.indicator === 'left' || s.indicator === 'hazard') && s.blink;
  const R = (s.indicator === 'right' || s.indicator === 'hazard') && s.blink;
  return (
    <div className="tells">
      <span className={`tell ind ${L ? 'on' : ''}`} title="Left indicator">
        <Icon name="indL" />L
      </span>
      <span className={`tell beam ${s.headlights ? 'on' : ''}`} title="Headlights">
        <Icon name="beam" />
      </span>
      {s.indicator === 'hazard' && (
        <span className={`tell warn ${s.blink ? 'on' : ''}`} title="Hazard lights">
          <Icon name="hazard" />
        </span>
      )}
      {s.fuel < 0.12 && (
        <span className="tell warn" title="Low fuel">
          <Icon name="fuel" />
          LOW
        </span>
      )}
      {s.health < 25 && (
        <span className="tell danger" title="Engine damage">
          <Icon name="wrench" />
        </span>
      )}
      <span className={`tell ind ${R ? 'on' : ''}`} title="Right indicator">
        R<Icon name="indR" />
      </span>
    </div>
  );
}

const ARC = 'M24.99 107.01 A58 58 0 1 1 107.01 107.01';

const Dial = memo(function Dial({ speed, rpm, redline }: { speed: number; rpm: number; redline: number }) {
  const max = redline * 1.1;
  const f = Math.min(1, rpm / max);
  const red = (redline * 0.94) / max;
  return (
    <div className="dial hud-shadow">
      <svg viewBox="0 0 132 132" aria-hidden="true">
        <circle cx={66} cy={66} r={50} fill="rgba(10,11,13,0.42)" />
        <path d={ARC} pathLength={100} fill="none" stroke="rgba(10,11,13,0.55)" strokeWidth={9} />
        <path d={ARC} pathLength={100} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth={3} />
        <path d={ARC} pathLength={100} fill="none" stroke="#d95050" strokeWidth={3} strokeDasharray={`${(1 - red) * 100} 100`} strokeDashoffset={-red * 100} />
        <path d={ARC} pathLength={100} fill="none" stroke={f > red ? '#d95050' : '#f4f4f4'} strokeWidth={5} strokeDasharray={`${f * 100} 100`} />
      </svg>
      <div className="spd">
        <b>{Math.round(speed)}</b>
        <small>KM/H</small>
      </div>
    </div>
  );
});

/** District / street title and the vehicle name, with cinematic in/out transitions. */
function Titles({ s }: { s: HudState }) {
  const loc = useTransient(s.location?.id, 4200);
  const veh = useTransient(s.vehicle.name ? s.vehicle.name : null, 4200);
  // street name: shown when it changes (after settling for 1.5 s), not permanently
  const [road, setRoad] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setRoad(s.road), 1500);
    return () => clearTimeout(t);
  }, [s.road]);
  const street = useTransient(loc === 'off' && road && road !== 'Off-road' ? road : null, 3800);
  return (
    <>
      {loc !== 'off' && s.location && (
        <div className={`loc-title hud-shadow ${loc === 'out' ? 'out' : ''}`} key={s.location.id}>
          <div className="a">{s.location.area}</div>
          <div className="r">{s.location.road} · Karachi</div>
        </div>
      )}
      {loc === 'off' && street !== 'off' && (
        <div className={`street hud-shadow ${street === 'out' ? 'loc-title out' : ''}`} key={road}>
          <b>{road}</b> · {s.area}
        </div>
      )}
      {veh !== 'off' && (
        <div className={`veh-title hud-shadow ${veh === 'out' ? 'out' : ''}`}>
          <div className="n">{s.vehicle.name}</div>
          <div className="c">{s.vehicle.cls}</div>
        </div>
      )}
    </>
  );
}

function MissionIntro({ intro }: { intro: HudState['missionIntro'] }) {
  const st = useTransient(intro?.id, 3000);
  if (st === 'off' || !intro) return null;
  return (
    <div className={`intro hud-shadow ${st === 'out' ? 'out' : ''}`} key={intro.id}>
      <div className="k">Mission</div>
      <div className="t">{intro.title}</div>
      <div className="s">{intro.sub}</div>
    </div>
  );
}

export function fmtTime(t: number) {
  const m = Math.floor(t / 60), sec = Math.floor(t % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}
