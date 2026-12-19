import { useEffect, useState } from 'react';
import {
  bindingsOf, DEFAULT_BINDINGS, keyLabel, presetOf, resolveGraphics,
  type GraphicsOverrides, type KeyAction, type Quality, type Settings,
} from '../game/state/save';
import { Btn, Confirm, Keycap, Row, Segmented, Slider, Toggle, useLayer } from './kit';
import { isFullscreen, setFullscreen } from './display';
import { uiSound } from './uiSound';

export type SettingsCat = 'graphics' | 'display' | 'audio' | 'controls' | 'gameplay' | 'access';
export const SETTINGS_CATS: { id: SettingsCat; label: string }[] = [
  { id: 'graphics', label: 'Graphics' },
  { id: 'display', label: 'Display' },
  { id: 'audio', label: 'Audio' },
  { id: 'controls', label: 'Controls' },
  { id: 'gameplay', label: 'Gameplay' },
  { id: 'access', label: 'Accessibility' },
];

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Every option here is wired to a real system; nothing is decorative. */
export function SettingsPanel({ s, onChange, inGame, onReset }: { s: Settings; onChange(n: Settings): void; inGame: boolean; onReset?(): void }) {
  const [cat, setCat] = useState<SettingsCat>('graphics');
  const [help, setHelp] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const set = (patch: Partial<Settings>) => onChange({ ...s, ...patch });
  const gfx = (patch: GraphicsOverrides) => onChange({ ...s, gfx: { ...s.gfx, ...patch } });
  const g = resolveGraphics(s);
  const preset = presetOf(s.quality);
  const custom = (Object.keys(s.gfx) as (keyof GraphicsOverrides)[]).some((k) => s.gfx[k] !== undefined && s.gfx[k] !== preset[k]);
  const o = { ...preset, ...s.gfx };
  const [fs, setFs] = useState(isFullscreen());
  useEffect(() => {
    const h = () => setFs(isFullscreen());
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);
  const H = (t: string) => () => setHelp(t);

  return (
    <div className="split">
      <div className="mlist">
        {SETTINGS_CATS.map((c) => (
          <button
            key={c.id}
            className={`mitem ${cat === c.id ? 'focus' : ''}`}
            onMouseEnter={() => uiSound.hover()}
            onClick={() => {
              uiSound.tab();
              setCat(c.id);
              setHelp('');
            }}
          >
            <span>{c.label}</span>
          </button>
        ))}
      </div>
      <div className="detail" style={{ gap: 0, padding: 0, background: 'transparent' }}>
        <div className="rows" style={{ flex: 1 }}>
          {cat === 'graphics' && (
            <>
              <Row label="Quality preset" note={custom ? 'Custom — individual options changed' : undefined} onFocusHelp={H(`Sets every option below. Texture detail, rain density and traffic models follow the preset${inGame ? ' and update on your next drive' : ''}.`)}>
                <Segmented<Quality>
                  value={s.quality}
                  options={(['low', 'medium', 'high', 'ultra'] as Quality[]).map((q) => ({ v: q, label: q[0].toUpperCase() + q.slice(1) }))}
                  onChange={(q) => onChange({ ...s, quality: q, gfx: {} })}
                />
              </Row>
              <Row label="Render scale" note={`Pixel ratio cap ${g.pixelRatioCap}× by preset`} onFocusHelp={H('Resolution of the 3D scene. The HUD always renders at full resolution.')}>
                <Slider value={o.renderScale} min={0.5} max={1} step={0.05} format={pct} onChange={(v) => gfx({ renderScale: v })} />
              </Row>
              <Row label="Dynamic resolution" onFocusHelp={H('Lowers the 3D resolution (down to 60%) when the frame rate drops below 44 FPS, raises it again when there is headroom.')}>
                <Toggle value={s.dynamicResolution !== false} onChange={(v) => set({ dynamicResolution: v })} />
              </Row>
              <Row label="Shadows" onFocusHelp={H('Sun and moon shadows. High uses a larger, sharper shadow map.')}>
                <Segmented value={o.shadows} options={[{ v: 'off', label: 'Off' }, { v: 'low', label: 'Low' }, { v: 'high', label: 'High' }]} onChange={(v) => gfx({ shadows: v })} />
              </Row>
              <Row label="Draw distance" onFocusHelp={H('How far city blocks are streamed in around the car.')}>
                <Segmented value={o.drawDistance} options={[{ v: 'near', label: 'Near' }, { v: 'normal', label: 'Normal' }, { v: 'far', label: 'Far' }]} onChange={(v) => gfx({ drawDistance: v })} />
              </Row>
              <Row label="Vegetation distance" onFocusHelp={H('How far trees and palms are drawn.')}>
                <Segmented value={o.vegetation} options={[{ v: 'low', label: 'Low' }, { v: 'high', label: 'High' }]} onChange={(v) => gfx({ vegetation: v })} />
              </Row>
              <Row label="Anti-aliasing" onFocusHelp={H('Multisample anti-aliasing of the HDR scene. 4× is costly on integrated GPUs.')}>
                <Segmented value={o.antiAliasing} options={[{ v: 'off', label: 'Off' }, { v: 'msaa2', label: 'MSAA 2×' }, { v: 'msaa4', label: 'MSAA 4×' }]} onChange={(v) => gfx({ antiAliasing: v })} />
              </Row>
              <Row label="Bloom" onFocusHelp={H('Glow around bright lights, neon signs and headlights.')}>
                <Toggle value={o.bloom} onChange={(v) => gfx({ bloom: v })} />
              </Row>
              <Row label="Motion blur" onFocusHelp={H('Radial speed blur at high speed (chase and bonnet cameras). Disabled by Reduced motion.')}>
                <Toggle value={o.motionBlur} onChange={(v) => gfx({ motionBlur: v })} />
              </Row>
              <Row label="Ambient occlusion" note="Expensive" onFocusHelp={H('GTAO contact shadows in corners and under cars. Recommended only for dedicated GPUs.')}>
                <Toggle value={o.ambientOcclusion} onChange={(v) => gfx({ ambientOcclusion: v })} />
              </Row>
              <Row label="Weather effects" onFocusHelp={H('Rain particles. Weather itself (wet roads, fog, clouds) always changes.')}>
                <Toggle value={o.weatherEffects} onChange={(v) => gfx({ weatherEffects: v })} />
              </Row>
              <Row label="Frame rate limit" onFocusHelp={H('Caps the frame rate to save power and heat. Dynamic resolution targets the cap.')}>
                <Segmented value={s.fpsLimit} options={[{ v: 0 as const, label: 'Unlimited' }, { v: 60 as const, label: '60' }, { v: 30 as const, label: '30' }]} onChange={(v) => set({ fpsLimit: v })} />
              </Row>
              <Row label="Show FPS counter" onFocusHelp={H('Displays the measured frame rate at the top of the screen.')}>
                <Toggle value={s.showFps} onChange={(v) => set({ showFps: v })} />
              </Row>
            </>
          )}
          {cat === 'display' && (
            <>
              <Row label="Fullscreen" onFocusHelp={H('Uses the browser Fullscreen API. Press Esc in the browser to leave.')}>
                <Toggle value={fs} onChange={(v) => setFullscreen(v)} />
              </Row>
              <Row label="HUD" onFocusHelp={H('Hide every HUD element for screenshots. Menus are unaffected.')}>
                <Toggle value={s.hudVisible} labels={['Hidden', 'Shown']} onChange={(v) => set({ hudVisible: v })} />
              </Row>
              <Row label="HUD scale" onFocusHelp={H('Size of the in-game HUD.')}>
                <Slider value={s.hudScale} min={0.8} max={1.3} step={0.05} format={pct} onChange={(v) => set({ hudScale: v })} />
              </Row>
              <Row label="Safe zone" onFocusHelp={H('Moves the HUD in from the screen edges (TVs, curved monitors).')}>
                <Slider value={s.safeZone} min={0} max={6} step={0.5} format={(v) => `${v.toFixed(1)}%`} onChange={(v) => set({ safeZone: v })} />
              </Row>
              <Row label="Minimap size" onFocusHelp={H('Size of the minimap in the bottom-left corner.')}>
                <Segmented value={s.minimapSize} options={[{ v: 'small', label: 'Small' }, { v: 'medium', label: 'Medium' }, { v: 'large', label: 'Large' }]} onChange={(v) => set({ minimapSize: v })} />
              </Row>
              <Row label="Minimap orientation" onFocusHelp={H('Rotate with the car (heading up) or keep north at the top.')}>
                <Segmented value={s.minimapRotate} options={[{ v: true, label: 'Rotate' }, { v: false, label: 'North up' }]} onChange={(v) => set({ minimapRotate: v })} />
              </Row>
              <Row label="Brightness" onFocusHelp={H('Final image brightness (applied in the colour grade).')}>
                <Slider value={s.brightness} min={0.8} max={1.2} step={0.02} format={pct} onChange={(v) => set({ brightness: v })} />
              </Row>
              <Row label="Contrast" onFocusHelp={H('Final image contrast (applied in the colour grade).')}>
                <Slider value={s.contrast} min={0.85} max={1.15} step={0.01} format={pct} onChange={(v) => set({ contrast: v })} />
              </Row>
              <Row label="Pause background blur" onFocusHelp={H('Blurs the frozen game frame behind the pause menu. Slightly more GPU work while paused.')}>
                <Toggle value={s.pauseBlur} onChange={(v) => set({ pauseBlur: v })} />
              </Row>
            </>
          )}
          {cat === 'audio' && (
            <>
              <Row label="Master volume" onFocusHelp={H('Overall game volume.')}>
                <Slider value={s.masterVolume} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ masterVolume: v })} />
              </Row>
              <Row label="Effects" onFocusHelp={H('Traffic horns, impacts, thunder, mission chimes.')}>
                <Slider value={s.sfxVolume} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ sfxVolume: v })} />
              </Row>
              <Row label="Vehicle" onFocusHelp={H('Your engine, tyres and wind noise (relative to Effects).')}>
                <Slider value={s.vehicleVolume} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ vehicleVolume: v })} />
              </Row>
              <Row label="Ambience" onFocusHelp={H('City hum, waves near the sea, rain.')}>
                <Slider value={s.ambientVolume} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ ambientVolume: v })} />
              </Row>
              <Row label="Interface" onFocusHelp={H('Menu hover and select sounds.')}>
                <Slider value={s.uiVolume} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ uiVolume: v })} />
              </Row>
              <div className="dim" style={{ padding: '10px 16px', fontSize: 13 }}>This build has no music track, so there is no music volume.</div>
            </>
          )}
          {cat === 'controls' && (
            <>
              <Row label="Steering sensitivity" onFocusHelp={H('How quickly keyboard / stick steering reaches full lock.')}>
                <Slider value={s.steeringSensitivity} min={0.5} max={1.5} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => set({ steeringSensitivity: v })} />
              </Row>
              <Row label="Mouse look sensitivity" onFocusHelp={H('Mouse drag speed for looking around and the orbit camera.')}>
                <Slider value={s.mouseSensitivity} min={0.4} max={2} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => set({ mouseSensitivity: v })} />
              </Row>
              <Row label="Transmission" onFocusHelp={H(`Manual: shift with ${keyLabel(bindingsOf(s).shiftUp)} / ${keyLabel(bindingsOf(s).shiftDown)}.`)}>
                <Segmented value={s.transmission} options={[{ v: 'auto', label: 'Automatic' }, { v: 'manual', label: 'Manual' }]} onChange={(v) => set({ transmission: v })} />
              </Row>
              <div className="section-title" style={{ padding: '14px 16px 0' }}>Key bindings</div>
              <Bindings s={s} onChange={onChange} />
            </>
          )}
          {cat === 'gameplay' && (
            <>
              <Row label="Traffic density" onFocusHelp={H('Number of AI cars, rickshaws, buses and bikes around you.')}>
                <Slider value={s.trafficDensity} min={0} max={1.5} step={0.1} format={pct} onChange={(v) => set({ trafficDensity: v })} />
              </Row>
              <Row label="GPS route on the road" onFocusHelp={H('Draws the GPS route as a ribbon on the road surface, in addition to the minimap.')}>
                <Toggle value={s.routeOnRoad} onChange={(v) => set({ routeOnRoad: v })} />
              </Row>
              <Row label="Cockpit rear-view mirror" note="High and Ultra only" onFocusHelp={H('Live mirror in the cockpit camera. Renders the scene a second time.')}>
                <Toggle value={s.mirrors} onChange={(v) => set({ mirrors: v })} />
              </Row>
              <Row label="Help tips" onFocusHelp={H('First-time contextual tips in the top-left corner.')}>
                <Toggle value={s.tutorials} onChange={(v) => set({ tutorials: v })} />
              </Row>
              {onReset && (
                <Row label="Reset all progress" note="Deletes money, cars and mission history" onFocusHelp={H('Cannot be undone.')}>
                  <Btn sm kind="danger" onClick={() => setConfirmReset(true)}>
                    Reset
                  </Btn>
                </Row>
              )}
            </>
          )}
          {cat === 'access' && (
            <>
              <Row label="Reduced motion" onFocusHelp={H('Removes camera shake, speed blur, lightning flashes, film grain and UI animations.')}>
                <Toggle value={s.reducedMotion} onChange={(v) => set({ reducedMotion: v })} />
              </Row>
              <Row label="High-contrast HUD" onFocusHelp={H('Solid black panels with white outlines behind all HUD elements.')}>
                <Toggle value={s.highContrast} onChange={(v) => set({ highContrast: v })} />
              </Row>
              <Row label="Text size" onFocusHelp={H('Scales all interface text.')}>
                <Slider value={s.textScale} min={0.9} max={1.4} step={0.05} format={pct} onChange={(v) => set({ textScale: v })} />
              </Row>
              <Row label="Mission subtitle size" onFocusHelp={H('Size of the mission objective text at the bottom of the screen.')}>
                <Segmented value={s.subtitleSize} options={[{ v: 'small', label: 'Small' }, { v: 'medium', label: 'Medium' }, { v: 'large', label: 'Large' }]} onChange={(v) => set({ subtitleSize: v })} />
              </Row>
              <div className="dim" style={{ padding: '10px 16px', fontSize: 13 }}>
                Status never relies on colour alone: indicators show L / R, signals show RED / YELLOW / GREEN, low fuel and damage show a label and blink.
              </div>
            </>
          )}
        </div>
        <div className="detail" style={{ minHeight: 64, justifyContent: 'center', marginTop: 4 }}>
          <p>{help || 'Changes apply immediately and are saved automatically.'}</p>
        </div>
      </div>
      {confirmReset && onReset && (
        <Confirm
          title="Reset progress?"
          text="This deletes your money, cars, upgrades, mission history and statistics. Settings are kept."
          confirm="Delete progress"
          danger
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => {
            setConfirmReset(false);
            onReset();
          }}
        />
      )}
    </div>
  );
}

const ACTIONS: { a: KeyAction; label: string }[] = [
  { a: 'accelerate', label: 'Accelerate' },
  { a: 'brake', label: 'Brake / reverse' },
  { a: 'steerLeft', label: 'Steer left' },
  { a: 'steerRight', label: 'Steer right' },
  { a: 'handbrake', label: 'Handbrake' },
  { a: 'horn', label: 'Horn' },
  { a: 'lights', label: 'Headlights' },
  { a: 'indicatorLeft', label: 'Left indicator' },
  { a: 'indicatorRight', label: 'Right indicator' },
  { a: 'hazard', label: 'Hazard lights' },
  { a: 'camera', label: 'Change camera' },
  { a: 'lookBack', label: 'Look back (hold)' },
  { a: 'map', label: 'Map' },
  { a: 'interact', label: 'Refuel / repair at a pump' },
  { a: 'reset', label: 'Recover vehicle' },
  { a: 'transmission', label: 'Automatic / manual gearbox' },
  { a: 'shiftUp', label: 'Shift up (manual)' },
  { a: 'shiftDown', label: 'Shift down (manual)' },
];
const FIXED_ALT: Partial<Record<KeyAction, string>> = { accelerate: '↑', brake: '↓', steerLeft: '←', steerRight: '→' };
const RESERVED = new Set(['Escape', 'KeyP', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Tab']);

/** Key remapping. Conflicts swap the two keys; Esc / P (pause) and the arrows are reserved. */
export function Bindings({ s, onChange }: { s: Settings; onChange(n: Settings): void }) {
  const b = bindingsOf(s);
  const [wait, setWait] = useState<KeyAction | null>(null);
  const [msg, setMsg] = useState('');
  useLayer(
    {
      modal: true,
      capture: true,
      onKey: (e) => {
        if (!wait) return;
        if (e.code === 'Escape') {
          uiSound.back();
          setWait(null);
          setMsg('');
          return true;
        }
        if (RESERVED.has(e.code)) {
          uiSound.error();
          setMsg(`${keyLabel(e.code)} is reserved.`);
          return true;
        }
        const next = { ...b };
        const other = (Object.keys(next) as KeyAction[]).find((k) => k !== wait && next[k] === e.code);
        if (other) next[other] = b[wait];
        next[wait] = e.code;
        const diff: Partial<Record<KeyAction, string>> = {};
        for (const k of Object.keys(next) as KeyAction[]) if (next[k] !== DEFAULT_BINDINGS[k]) diff[k] = next[k];
        onChange({ ...s, keyBindings: diff });
        uiSound.confirm();
        setMsg(other ? `Swapped with “${ACTIONS.find((x) => x.a === other)?.label}”.` : '');
        setWait(null);
        return true;
      },
    },
    !!wait,
  );
  return (
    <div className="rows">
      {ACTIONS.map(({ a, label }) => (
        <Row key={a} label={label}>
          {FIXED_ALT[a] && (
            <span className="dim" style={{ fontSize: 13 }}>
              also <Keycap k={FIXED_ALT[a]!} ghost />
            </span>
          )}
          <button
            className={`btn sm binding ${wait === a ? 'wait' : ''}`}
            onMouseEnter={() => uiSound.hover()}
            onClick={() => {
              uiSound.select();
              setMsg('');
              setWait(a);
            }}
          >
            {wait === a ? 'Press a key' : <Keycap k={keyLabel(b[a])} />}
          </button>
        </Row>
      ))}
      <Row label="Pause" note="Reserved">
        <Keycap k="Esc" /> <Keycap k="P" />
      </Row>
      <div className="row" style={{ background: 'transparent' }}>
        <div className="lbl dim" style={{ fontSize: 13 }}>{wait ? 'Press the new key — Esc cancels.' : msg || 'Click a key to change it.'}</div>
        <div className="ctl">
          <Btn sm onClick={() => onChange({ ...s, keyBindings: {} })} disabled={!Object.keys(s.keyBindings).length}>
            Restore defaults
          </Btn>
        </div>
      </div>
    </div>
  );
}

export const GAMEPAD_HELP: [string, string][] = [
  ['RT / LT', 'Throttle / brake'], ['Left stick', 'Steer'], ['A', 'Handbrake'], ['Y', 'Camera'], ['B', 'Recover vehicle'],
  ['X', 'Headlights'], ['LB / RB', 'Shift down / up'], ['Start', 'Pause'], ['Back', 'Map'],
];
