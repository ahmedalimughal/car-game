import type { ReactNode } from 'react';
import type { SaveData, Settings } from '../game/state/save';
import { SettingsPanel, Bindings, GAMEPAD_HELP } from './Settings';
import { Btn, Keycap, Legend, useLayer } from './kit';
import { uiSound } from './uiSound';

/** Shared full-page layout for menu screens (Esc goes back). */
export function Page({ title, crumb, onBack, right, children }: { title: string; crumb?: string; onBack(): void; right?: ReactNode; children: ReactNode }) {
  useLayer({
    capture: true,
    onEsc: () => {
      uiSound.back();
      onBack();
    },
  });
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="crumb">{crumb ?? 'Karachi Drive'}</div>
          <h2>{title}</h2>
        </div>
        <div className="spacer" />
        {right}
      </div>
      <div className="page-body">{children}</div>
      <div className="page-foot">
        <Btn
          sm
          onClick={() => {
            uiSound.back();
            onBack();
          }}
        >
          <Keycap k="Esc" ghost /> Back
        </Btn>
        <Legend items={[['Esc', 'Back']]} />
      </div>
    </div>
  );
}

export function SettingsScreen({ save, onChange, onBack, onReset }: { save: SaveData; onChange(s: SaveData): void; onBack(): void; onReset(): void }) {
  return (
    <Page title="Settings" onBack={onBack}>
      <SettingsPanel s={save.settings} inGame={false} onChange={(n: Settings) => onChange({ ...save, settings: n })} onReset={onReset} />
    </Page>
  );
}

export function ControlsScreen({ save, onChange, onBack }: { save: SaveData; onChange(s: SaveData): void; onBack(): void }) {
  return (
    <Page title="Controls" onBack={onBack}>
      <div className="split">
        <div className="detail">
          <div className="section-title">Mouse</div>
          <div className="kv">
            <div><span>Drag</span><span>Look around / orbit camera</span></div>
            <div><span>Wheel</span><span>Camera distance</span></div>
          </div>
          <div className="section-title">Gamepad</div>
          <div className="kv">
            {GAMEPAD_HELP.map(([k, t]) => (
              <div key={k}><span>{k}</span><span>{t}</span></div>
            ))}
          </div>
          <div className="section-title">Touch</div>
          <p>On phones and tablets a steering pad, pedals and action buttons appear automatically.</p>
        </div>
        <div className="pane">
          <Bindings s={save.settings} onChange={(n) => onChange({ ...save, settings: n })} />
        </div>
      </div>
    </Page>
  );
}
