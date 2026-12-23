import { useState, type ReactNode } from 'react';
import type { Game, HudState } from '../game/Game';
import { REPAIR_PRICE_PER_HP } from '../game/Game';
import { MISSION_INFO, SCHOOL_LESSONS, type MissionType } from '../game/missions/MissionSystem';
import { WEATHER_LABEL, type Weather } from '../game/world/Environment';
import { CAMERA_LABEL, CAMERA_MODES, type CameraMode } from '../game/camera/CameraRig';
import { bindingsOf, keyLabel, type Settings } from '../game/state/save';
import { VEHICLES } from '../game/vehicle/catalog';
import { SettingsPanel, Bindings, GAMEPAD_HELP } from './Settings';
import { MapView } from './MapView';
import { Btn, Confirm, Keycap, Legend, MenuList, Row, Segmented, Slider, Tabs, useLayer } from './kit';
import { Icon, missionIconName } from './icons';
import { applyDisplay } from './display';
import { uiSound } from './uiSound';

type Tab = 'map' | 'game' | 'missions' | 'stats' | 'settings' | 'controls';
const TABS: { id: Tab; label: string }[] = [
  { id: 'map', label: 'MAP' },
  { id: 'game', label: 'GAME' },
  { id: 'missions', label: 'MISSIONS' },
  { id: 'stats', label: 'STATS' },
  { id: 'settings', label: 'SETTINGS' },
  { id: 'controls', label: 'CONTROLS' },
];

export const JOB_PAY: Record<string, string> = {
  taxi: 'Rs 250 – 400 + tips', delivery: 'Rs 300 – 400', parking: 'Rs 700', timetrial: 'Rs 1,500 + time bonus', coastal: 'Rs 500', school: 'Rs 2,000 first pass',
};
const JOBS: MissionType[] = ['taxi', 'delivery', 'parking', 'timetrial', 'coastal'];

type Pending = { title: string; text: string; confirm: string; danger?: boolean; run(): void } | null;

export function PauseMenu({ game, s, onExit }: { game: Game; s: HudState; onExit(): void }) {
  const [tab, setTab] = useState<Tab>(s.mapOpen ? 'map' : 'game');
  const [pending, setPending] = useState<Pending>(null);
  const [, force] = useState(0);
  const resume = () => {
    uiSound.back();
    game.setPaused(false);
  };
  const idx = TABS.findIndex((t) => t.id === tab);
  const mapKey = bindingsOf(game.save.settings).map;

  // the Esc that released the mouse lock (and opened this menu) must not also close it again
  const [openedAt] = useState(() => performance.now());
  useLayer({
    capture: true,
    onEsc: () => {
      if (performance.now() - openedAt > 400) resume();
    },
    onKey: (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === 'KeyQ' || e.code === 'KeyE') {
        uiSound.tab();
        setTab(TABS[(idx + (e.code === 'KeyE' ? 1 : -1) + TABS.length) % TABS.length].id);
        return true;
      }
      if (e.code === mapKey && tab === 'map') return resume(), true;
      if (e.code === 'KeyP') return resume(), true;
    },
  });

  const blur = game.save.settings.pauseBlur;
  return (
    <>
      <div className={`scrim ${blur ? 'blur' : ''}`} />
      <div className="pause" role="dialog" aria-label="Pause menu">
        <div className="pause-head">
          <h1>Karachi Drive</h1>
          <div className="meta">
            <span>
              <Icon name="pin" /> {s.area || 'Karachi'}
            </span>
            <span>
              <b>{s.time}</b> · {s.weatherLabel}
            </span>
            <span className="money num">Rs {s.money.toLocaleString('en-PK')}</span>
          </div>
        </div>
        <Tabs<Tab> tabs={TABS} value={tab} onChange={setTab} />
        <div className="pause-body" key={tab}>
          {tab === 'map' && <MapView game={game} active={!pending} />}
          {tab === 'game' && <GameTab game={game} s={s} setPending={setPending} onExit={onExit} resume={resume} active={!pending} refresh={() => force((x) => x + 1)} />}
          {tab === 'missions' && <MissionsTab game={game} setPending={setPending} />}
          {tab === 'stats' && <StatsTab game={game} />}
          {tab === 'settings' && (
            <SettingsPanel
              s={game.save.settings}
              inGame
              onChange={(n: Settings) => {
                game.save.settings = n;
                applyDisplay(n);
                game.applySettings();
                game.persist();
                force((x) => x + 1);
              }}
            />
          )}
          {tab === 'controls' && <ControlsTab game={game} refresh={() => force((x) => x + 1)} />}
        </div>
        <div className="pause-foot">
          <Legend items={[['Q / E', 'Tabs'], ['↑↓', 'Select'], ['Enter', 'Confirm'], ['Esc', 'Resume']]} />
        </div>
      </div>
      {pending && (
        <Confirm
          title={pending.title}
          text={pending.text}
          confirm={pending.confirm}
          danger={pending.danger}
          onCancel={() => setPending(null)}
          onConfirm={() => {
            const p = pending;
            setPending(null);
            p.run();
          }}
        />
      )}
    </>
  );
}

function GameTab({ game, s, setPending, onExit, resume, active, refresh }: { game: Game; s: HudState; setPending(p: Pending): void; onExit(): void; resume(): void; active: boolean; refresh(): void }) {
  const p = game.player.physics;
  const repairCost = Math.round((100 - p.health) * REPAIR_PRICE_PER_HP);
  const m = game.missions.active;
  const items = [
    { id: 'resume', label: 'Resume', hint: <Keycap k="Esc" ghost />, onSelect: resume },
    {
      id: 'recover', label: 'Recover vehicle', hint: <Keycap k={game.keyFor('reset')} ghost />,
      onSelect: () => {
        game.setPaused(false);
        game.resetVehicle();
      },
    },
    {
      id: 'repair', label: 'Call the mistri', hint: p.health >= 99 ? 'No damage' : `Repair · Rs ${repairCost.toLocaleString()}`, disabled: p.health >= 99 || game.save.money < repairCost,
      onSelect: () => {
        game.repair();
        refresh();
      },
    },
    ...(m
      ? [
          {
            id: 'restart', label: 'Restart mission', hint: MISSION_INFO[m].title,
            onSelect: () => setPending({ title: 'Restart mission?', text: `${MISSION_INFO[m].title} starts again from the beginning. Current progress is lost.`, confirm: 'Restart', run: () => { game.setPaused(false); game.retryMission(); } }),
          },
          {
            id: 'abandon', label: 'Abandon mission', hint: 'No reward',
            onSelect: () => setPending({ title: 'Abandon mission?', text: 'The mission ends without a reward and is recorded as abandoned.', confirm: 'Abandon', danger: true, run: () => { game.abandonMission(); game.setPaused(false); } }),
          },
        ]
      : []),
    {
      id: 'save', label: 'Save game', hint: 'Autosaves every 20 s',
      onSelect: () => {
        game.persist();
        uiSound.confirm();
        game.notify('Game saved', 'good');
      },
    },
    {
      id: 'exit', label: 'Exit to main menu', hint: 'Progress is saved',
      onSelect: () => setPending({ title: 'Exit to main menu?', text: 'Your car, money and position are saved. Any active mission is lost.', confirm: 'Exit', run: () => { game.persist(); onExit(); } }),
    },
  ];
  return (
    <div className="split">
      <MenuList items={items} active={active} />
      <div className="detail">
        <div className="section-title">World</div>
        <div className="rows">
          <Row label="Weather">
            <Segmented<Weather> value={game.env.weather} options={(Object.keys(WEATHER_LABEL) as Weather[]).map((w) => ({ v: w, label: WEATHER_LABEL[w] }))} onChange={(w) => { game.env.setWeather(w); refresh(); }} />
          </Row>
          <Row label="Time of day" note={`Now ${s.time}`}>
            <Segmented<string>
              value=""
              options={[['Sunrise', 6.3], ['Morning', 9], ['Afternoon', 14], ['Sunset', 18.2], ['Night', 21.5]].map(([n]) => ({ v: n as string, label: n as string }))}
              onChange={(n) => {
                const h = { Sunrise: 6.3, Morning: 9, Afternoon: 14, Sunset: 18.2, Night: 21.5 }[n]!;
                game.env.time = h;
                refresh();
              }}
            />
          </Row>
          <Row label="Clock speed">
            <Segmented<number>
              value={game.env.timeScale}
              options={[{ v: 1 / 3600, label: 'Real time' }, { v: 1 / 60, label: '1 min/s' }, { v: 1 / 10, label: 'Fast' }, { v: 0, label: 'Frozen' }]}
              onChange={(v) => { game.env.timeScale = v; refresh(); }}
            />
          </Row>
          <Row label="Camera" note={`${keyLabel(bindingsOf(game.save.settings).camera)} cycles cameras while driving`}>
            <Segmented<CameraMode> value={game.rig.mode} options={CAMERA_MODES.map((c) => ({ v: c, label: CAMERA_LABEL[c].replace(' (RHD)', '') }))} onChange={(c) => { game.rig.setMode(c); refresh(); }} />
          </Row>
        </div>
        <div className="section-title">Character</div>
        <div className="rows">
          <Row label="Walk as" note={`${game.keyFor('interact')} gets you out of the car (when stopped) and back in`}>
            <Slider
              value={(game.save.character ?? 0) + 1}
              min={1}
              max={game.foot?.characterCount ?? 1}
              step={1}
              format={(v) => `Character ${v}`}
              onChange={(v) => {
                game.setCharacter(v - 1);
                game.persist();
                refresh();
              }}
            />
          </Row>
        </div>
        <div className="section-title">Vehicle</div>
        <div className="kv">
          <div><span>{game.player.spec.name}</span><span>{game.player.spec.blurb}</span></div>
          <div><span>Condition</span><span>{Math.round(p.health)}%</span></div>
          <div><span>Fuel</span><span>{p.fuel.toFixed(1)} / {game.player.spec.tank} L</span></div>
          <div><span>Gearbox</span><span>{p.automatic ? 'Automatic' : 'Manual'}</span></div>
        </div>
      </div>
    </div>
  );
}

function MissionsTab({ game, setPending }: { game: Game; setPending(p: Pending): void }) {
  type Entry = { id: string; type: MissionType; lesson?: string; title: string; text: string; pay: string; done?: boolean };
  const entries: Entry[] = [
    ...JOBS.map((j) => ({ id: 'job-' + j, type: j, title: MISSION_INFO[j].title, text: MISSION_INFO[j].desc, pay: JOB_PAY[j] })),
    ...SCHOOL_LESSONS.map((l) => ({ id: 'school-' + l.id, type: 'school' as MissionType, lesson: l.id, title: l.title, text: l.text, pay: game.save.school[l.id] ? 'Passed' : JOB_PAY.school, done: !!game.save.school[l.id] })),
  ];
  const [sel, setSel] = useState(0);
  const e = entries[sel];
  const start = () => {
    const run = () => {
      game.setPaused(false);
      game.startMission(e.type, e.lesson);
    };
    if (game.missions.active) setPending({ title: 'Replace current mission?', text: `${MISSION_INFO[game.missions.active].title} is in progress and will be abandoned.`, confirm: 'Start new mission', run: () => { game.abandonMission(); run(); } });
    else run();
  };
  const best = Object.entries(game.save.stats.bestTimes);
  return (
    <div className="split">
      <MenuList
        items={entries.map((x, i) => ({
          id: x.id,
          label: x.title.replace(/^Lesson \d+ — /, 'School · '),
          hint: x.done ? 'Passed' : x.type === 'school' ? undefined : undefined,
          onSelect: () => (i === sel ? start() : setSel(i)),
        }))}
      />
      <div className="detail">
        <div className="card-top" style={{ display: 'flex', alignItems: 'center', gap: 12, color: 'var(--tx-2)' }}>
          <Icon name={missionIconName(e.type)} size={26} />
          <span className="tag money">{e.pay}</span>
          {e.done && <span className="tag ok">Passed</span>}
        </div>
        <h3>{e.title}</h3>
        <p>{e.text}</p>
        <div>
          <Btn kind="primary" onClick={start}>
            <Keycap k="Enter" ghost /> Start mission
          </Btn>
        </div>
        {best.length > 0 && e.type === 'timetrial' && (
          <div className="kv">
            {best.map(([k, t]) => (
              <div key={k}><span>Best time · route {k.slice(0, 18)}</span><span>{t.toFixed(1)} s</span></div>
            ))}
          </div>
        )}
        <div className="section-title">History</div>
        {game.save.history.length === 0 ? (
          <p className="dim">No missions played yet.</p>
        ) : (
          <div className="history">
            {game.save.history.slice(0, 12).map((h, i) => (
              <div className="h" key={i}>
                <span className={`st ${h.ok ? 'ok' : 'fail'}`}>{h.ok ? 'Passed' : 'Failed'}</span>
                <span>
                  {h.title} <span className="dim">· {h.detail}</span>
                </span>
                <span className="rw">{h.reward > 0 ? `+Rs ${h.reward.toLocaleString()}` : ''}</span>
                <time>{new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function StatsTab({ game }: { game: Game }) {
  const st = game.save.stats;
  const passed = SCHOOL_LESSONS.filter((l) => game.save.school[l.id]).length;
  const hrs = Math.floor(st.playSeconds / 3600), mins = Math.floor((st.playSeconds % 3600) / 60);
  const tiles: [string, ReactNode][] = [
    ['Cash', `Rs ${game.save.money.toLocaleString('en-PK')}`],
    ['Total earned', `Rs ${st.earnings.toLocaleString('en-PK')}`],
    ['Total spent', `Rs ${st.spent.toLocaleString('en-PK')}`],
    ['Missions passed', st.missions],
    ['Missions failed', st.failed],
    ['Taxi fares', st.taxiFares],
    ['Deliveries', st.deliveries],
    ['Driving school', `${passed} / ${SCHOOL_LESSONS.length}`],
    ['Distance driven', `${st.distanceKm.toFixed(1)} km`],
    ['Top speed', `${Math.round(st.topSpeed)} km/h`],
    ['Time played', `${hrs} h ${String(mins).padStart(2, '0')} m`],
    ['Districts visited', `${st.districts.length} / ${game.index.places.length}`],
    ['Traffic fines', st.fines],
    ['Cars owned', `${Object.keys(game.save.owned).length} / ${VEHICLES.length}`],
  ];
  return (
    <div className="pane">
      <div className="stats-grid">
        {tiles.map(([l, v]) => (
          <div className="stat-tile" key={l}>
            <div className="l">{l}</div>
            <div className="v">{v}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ControlsTab({ game, refresh }: { game: Game; refresh(): void }) {
  return (
    <div className="split">
      <div className="detail">
        <div className="section-title">Mouse</div>
        <div className="kv">
          <div><span>Click</span><span>Lock the mouse to the game (cursor hidden while driving)</span></div>
          <div><span>Move</span><span>Look around / orbit camera (drag when not locked)</span></div>
          <div><span>Esc</span><span>Free the mouse and open this menu</span></div>
        </div>
        <div className="section-title">On foot</div>
        <div className="kv">
          <div><span>{game.keyFor('interact')}</span><span>Get out of the car (stopped) · get back in (next to it)</span></div>
          <div><span>{game.keyFor('accelerate')} {game.keyFor('steerLeft')} {game.keyFor('brake')} {game.keyFor('steerRight')}</span><span>Walk (relative to the camera)</span></div>
          <div><span>Shift</span><span>Run</span></div>
          <div><span>{game.keyFor('handbrake')}</span><span>Jump</span></div>
          <div><span>Wheel</span><span>Camera distance (chase, orbit)</span></div>
        </div>
        <div className="section-title">Gamepad</div>
        <div className="kv">
          {GAMEPAD_HELP.map(([k, t]) => (
            <div key={k}><span>{k}</span><span>{t}</span></div>
          ))}
        </div>
      </div>
      <div className="pane">
        <Bindings
          s={game.save.settings}
          onChange={(n) => {
            game.save.settings = n;
            game.applySettings();
            game.persist();
            refresh();
          }}
        />
      </div>
    </div>
  );
}
