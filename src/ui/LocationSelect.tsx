import { useState } from 'react';
import { makeProjection, type MapIndex } from '../game/world/MapData';
import type { Weather } from '../game/world/Environment';
import { Page } from './Screens';
import { Segmented } from './kit';
import { Icon, weatherIconName } from './icons';
import { uiSound } from './uiSound';

interface Props {
  index: MapIndex | null;
  onBack(): void;
  onPick(spawn: { x: number; z: number }, extra?: { weather?: Weather; hour?: number }): void;
}

/** Districts from the brief, and a point in each (lat, lon), listed as "not in this build" when the map doesn't reach them. */
const UPCOMING: [string, number, number][] = [
  ['Saddar & Empress Market', 24.8607, 67.03], ['Mazar-e-Quaid', 24.8753, 67.04], ['I.I. Chundrigar Road', 24.849, 67.009],
  ['Karachi Port', 24.83, 66.98], ['Shahrah-e-Faisal & Karsaz', 24.8768, 67.0925], ['Tariq Road & Bahadurabad', 24.8727, 67.0622],
  ['Korangi Road', 24.835, 67.085], ['Gulshan-e-Iqbal & University Road', 24.92, 67.1], ['North Nazimabad', 24.94, 67.04],
  ['Jinnah International Airport', 24.9008, 67.1681], ['Malir & Landhi', 24.88, 67.2], ['Korangi Industrial Area', 24.83, 67.12],
  ['Orangi & Baldia', 24.95, 66.98], ['Gulistan-e-Jauhar', 24.915, 67.135],
];

/** Is (lat, lon) inside the playable map? */
function inMap(index: MapIndex, lat: number, lon: number) {
  const { x, z } = makeProjection(index.origin).toWorld(lat, lon);
  return (index.districts ?? [index.bounds]).some((b) => x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ);
}

const MOODS: { label: string; weather: Weather; hour: number }[] = [
  { label: 'Sunrise', weather: 'sunny', hour: 6.4 },
  { label: 'Afternoon', weather: 'sunny', hour: 14 },
  { label: 'Sunset', weather: 'sunny', hour: 18.3 },
  { label: 'Night', weather: 'sunny', hour: 22 },
  { label: 'Monsoon', weather: 'rain', hour: 16 },
  { label: 'Sea fog', weather: 'fog', hour: 7.5 },
  { label: 'Dust haze', weather: 'dust', hour: 12 },
];

const DESC: Record<string, string> = {
  beach: 'Sandy beach, camels and the Arabian Sea.',
  mall: 'Shopping and food — busy parking.',
  market: 'Commercial street with shops and chai.',
  food: 'Seafront restaurants at the end of the coast road.',
};

export function LocationSelect({ index, onBack, onPick }: Props) {
  const [mood, setMood] = useState(2);
  const m = MOODS[mood];
  return (
    <Page
      title="Locations"
      onBack={onBack}
      right={<Segmented<number> value={mood} options={MOODS.map((md, i) => ({ v: i, label: md.label }))} onChange={setMood} />}
    >
      {!index ? (
        <p className="muted">Loading map data…</p>
      ) : (
        <div className="cards">
          {index.landmarks.map((l) => (
            <button
              key={l.n}
              className="card"
              onMouseEnter={() => uiSound.hover()}
              onClick={() => {
                uiSound.select();
                onPick({ x: l.x, z: l.z }, { weather: m.weather, hour: m.hour });
              }}
            >
              <div className="card-top">
                <Icon name={weatherIconName(m.weather)} />
                <span className={`tag ${l.approx ? '' : 'ok'}`}>{l.approx ? 'Approximate position' : 'OSM verified'}</span>
              </div>
              <h3>{l.n}</h3>
              <p>{DESC[l.k] ?? 'Start driving from here.'}</p>
            </button>
          ))}
          {UPCOMING.filter(([, lat, lon]) => !inMap(index, lat, lon)).map(([u]) => (
            <button key={u} className="card" disabled>
              <div className="card-top">
                <Icon name="map" />
                <span className="tag lock">Not in this build</span>
              </div>
              <h3>{u}</h3>
              <p>Needs its OSM district compiled: npm run map:fetch, then map:build (see README).</p>
            </button>
          ))}
        </div>
      )}
    </Page>
  );
}
