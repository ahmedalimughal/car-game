import { useEffect, useState } from 'react';
import type { SaveData } from '../game/state/save';
import { formatPKR } from '../game/state/save';
import { vehicleById } from '../game/vehicle/catalog';
import { loadCarManifest, type CarModelEntry } from '../game/vehicle/carModels';
import { loadPeopleManifest, type PeopleManifest } from '../game/world/people';
import { loadRigManifest, type RigManifest } from '../game/player/rig';
import type { MapIndex } from '../game/world/MapData';
import type { Screen } from '../App';
import { Btn, Confirm, Legend, MenuList, useLayer } from './kit';

interface Props {
  save: SaveData;
  canContinue: boolean;
  hasProgress: boolean;
  mapError: string;
  index: MapIndex | null;
  onContinue(): void;
  onNewGame(): void;
  onFreeRoam(): void;
  onNav(s: Screen): void;
}

export function MainMenu({ save, canContinue, hasProgress, mapError, index, onContinue, onNewGame, onFreeRoam, onNav }: Props) {
  const car = vehicleById(save.selectedCar);
  const ready = !!index && !mapError;
  const [modal, setModal] = useState<'new' | 'credits' | null>(null);
  useLayer({ capture: true }, !modal);

  const items = [
    { id: 'continue', label: 'Continue', hint: canContinue ? `${car.name} · where you parked` : 'No saved drive', disabled: !ready || !canContinue, onSelect: onContinue },
    { id: 'new', label: 'New Game', hint: hasProgress ? 'Replaces saved progress' : 'Start at Teen Talwar', disabled: !ready, onSelect: () => (hasProgress ? setModal('new') : onNewGame()) },
    { id: 'free', label: 'Free Roam', hint: 'Sea View · keep progress', disabled: !ready, onSelect: onFreeRoam },
    { id: 'career', label: 'Career', hint: 'Jobs and driving school', disabled: !ready, onSelect: () => onNav('career') },
    { id: 'garage', label: 'Garage', hint: car.name, onSelect: () => onNav('garage') },
    { id: 'locations', label: 'Locations', hint: 'Landmarks, time and weather', disabled: !ready, onSelect: () => onNav('location') },
    { id: 'settings', label: 'Settings', onSelect: () => onNav('settings') },
    { id: 'controls', label: 'Controls', onSelect: () => onNav('controls') },
    { id: 'credits', label: 'Credits', onSelect: () => setModal('credits') },
  ];
  return (
    <div className="main-menu">
      <div className="col">
        <div className="logo">
          <div className="kicker">Real OpenStreetMap Karachi</div>
          <h1>
            Karachi<span>Drive</span>
          </h1>
          <div className="sub">Streets of Pakistan</div>
        </div>
        <MenuList items={items} active={!modal} initial={canContinue ? 0 : 1} />
        {mapError && <div className="error-line" style={{ marginTop: 14 }}>Map data failed to load: {mapError}</div>}
        {!index && !mapError && <div className="muted" style={{ marginTop: 14, fontSize: 13 }}>Loading map data…</div>}
        <div className="menu-foot">
          <Legend items={[['↑↓', 'Select'], ['Enter', 'Confirm']]} />
          <div>
            Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, ODbL. Car and character models by their authors (see Credits); buildings and audio are procedurally generated.
          </div>
        </div>
      </div>
      <div className="profile">
        <div className="p-head">Profile</div>
        <div className="p-row">
          <span>Cash</span>
          <b className="money">{formatPKR(save.money)}</b>
        </div>
        <div className="p-row">
          <span>Vehicle</span>
          <b>{car.name}</b>
        </div>
        <div className="p-row">
          <span>Missions passed</span>
          <b>{save.stats.missions}</b>
        </div>
        <div className="p-row">
          <span>Distance driven</span>
          <b>{save.stats.distanceKm.toFixed(1)} km</b>
        </div>
        {index && (
          <div className="p-row">
            <span>Real roads in map</span>
            <b>{index.roads.length.toLocaleString()}</b>
          </div>
        )}
      </div>
      {modal === 'new' && (
        <Confirm
          title="Start a new game?"
          text="Your money, cars, upgrades, statistics and mission history are replaced by a fresh start. Settings are kept."
          confirm="Start new game"
          danger
          onCancel={() => setModal(null)}
          onConfirm={() => {
            setModal(null);
            onNewGame();
          }}
        />
      )}
      {modal === 'credits' && <Credits onClose={() => setModal(null)} />}
    </div>
  );
}

function Credits({ onClose }: { onClose(): void }) {
  useLayer({ modal: true, capture: true, onEsc: onClose, onKey: (e) => (e.key === 'Enter' ? (onClose(), true) : undefined) });
  // 3D car models and their authors (CC-BY and similar licences require this attribution)
  const [models, setModels] = useState<[string, CarModelEntry][]>([]);
  const [people, setPeople] = useState<PeopleManifest | null>(null);
  const [rig, setRig] = useState<RigManifest | null>(null);
  useEffect(() => {
    loadCarManifest().then((m) => setModels(Object.entries(m).filter(([, e]) => e.file)));
    loadPeopleManifest().then(setPeople);
    loadRigManifest().then(setRig);
  }, []);
  return (
    <div className="modal-wrap" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: 'min(620px, 92vw)' }}>
        <h3>Credits</h3>
        <div className="kv">
          <div><span>Map data</span><span>© OpenStreetMap contributors (ODbL)</span></div>
          <div><span>Engine</span><span>three.js, React, Vite</span></div>
          <div><span>Buildings</span><span>Procedural</span></div>
          <div><span>Vehicles</span><span>{models.length ? '3D models listed below; the rest are procedural' : 'Procedural'}</span></div>
          {models.map(([id, e]) => (
            <div key={id}>
              <span>{vehicleById(id).name}</span>
              <span>{[e.credit ?? 'Author not recorded', e.licence].filter(Boolean).join(' · ')}</span>
            </div>
          ))}
          <div>
            <span>People</span>
            <span>
              {people?.file ? (
                <>
                  {people.source ? (
                    <a href={people.source} target="_blank" rel="noreferrer">
                      {people.title ?? 'Character models'}
                    </a>
                  ) : (
                    people.title ?? 'Character models'
                  )}
                  {' by ' + (people.credit ?? 'author not recorded')}
                  {people.licence ? ` · ${people.licence} (re-posed and reduced)` : ''}
                </>
              ) : (
                'Procedural'
              )}
            </span>
          </div>
          {rig && (
            <div>
              <span>Animations</span>
              <span>
                {rig.source ? (
                  <a href={rig.source} target="_blank" rel="noreferrer">
                    {rig.credit ?? 'Animation library'}
                  </a>
                ) : (
                  rig.credit ?? 'Animation library'
                )}
                {rig.licence ? ` · ${rig.licence}` : ''}
              </span>
            </div>
          )}
          <div><span>Audio</span><span>Synthesised in real time (Web Audio)</span></div>
          <div><span>Fonts</span><span>System fonts (Bahnschrift / Segoe UI)</span></div>
        </div>
        <p>Car names, badges and designs belong to their manufacturers. This is an unofficial fan project, not endorsed by any of them.</p>
        <div className="actions">
          <Btn kind="primary" onClick={onClose} autoFocus>
            Close
          </Btn>
        </div>
      </div>
    </div>
  );
}
