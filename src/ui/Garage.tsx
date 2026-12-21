import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { VEHICLES, UPGRADE_COST, defaultCustomization, vehicleById, type Customization, type VehicleSpec } from '../game/vehicle/catalog';
import { buildVehicleMesh, createVehicleMaterials, type VehicleMesh } from '../game/vehicle/VehicleModel';
import { getCarModel, loadCarModel } from '../game/vehicle/carModels';
import { formatPKR, type SaveData } from '../game/state/save';
import { FUEL_PRICE, REPAIR_PRICE_PER_HP } from '../game/Game';
import { Page } from './Screens';
import { Btn, Segmented, Slider } from './kit';
import { uiSound } from './uiSound';

/** Every purchase goes through here so spending is tracked in the statistics. */
function spend(save: SaveData, cost: number, patch: Partial<SaveData>): SaveData {
  return { ...save, ...patch, money: save.money - cost, stats: { ...save.stats, spent: save.stats.spent + cost } };
}

interface Props {
  save: SaveData;
  onChange(s: SaveData): void;
  onBack(): void;
  onDrive(): void;
}

const PAINTS = ['#f4f4f2', '#c9cdd1', '#8e959c', '#2b2e33', '#0f0f10', '#b01e2a', '#c4243a', '#e2561e', '#f0b020', '#0f7a4a', '#19c37d', '#1d3f7a', '#2f6fb3', '#5a2d82', '#d8a12b', '#6b4a2e'];
const WHEEL_COLORS = ['#c8ccd2', '#2a2a2a', '#d8a12b', '#e9e9e9', '#7a1b1b'];
const INTERIORS = ['#2a2724', '#c9b79c', '#5a1d1d', '#1f2a3a'];
const WHEEL_NAMES = ['Steel', '5-spoke', 'Multi-spoke', 'Sport 6'];

function maxStat(key: 'powerKw' | 'mass' | 'grip') {
  return Math.max(...VEHICLES.map((v) => v[key]));
}

export function Garage({ save, onChange, onBack, onDrive }: Props) {
  const [selId, setSelId] = useState(save.selectedCar);
  const spec = vehicleById(selId);
  const owned = save.owned[selId];
  const [draft, setDraft] = useState<Customization>(() => owned?.custom ?? defaultCustomization(spec));
  useEffect(() => {
    setDraft(save.owned[selId]?.custom ?? defaultCustomization(vehicleById(selId), 0.3));
  }, [selId, save.owned]);

  const commit = (c: Customization, cost = 0) => {
    if (!owned) {
      setDraft(c);
      return;
    }
    if (cost > save.money) return uiSound.error();
    if (cost > 0) uiSound.confirm();
    setDraft(c);
    onChange(spend(save, cost, { owned: { ...save.owned, [selId]: { ...owned, custom: c } } }));
  };

  const buy = () => {
    if (save.money < spec.price) return uiSound.error();
    uiSound.confirm();
    onChange(spend(save, spec.price, { selectedCar: spec.id, owned: { ...save.owned, [spec.id]: { custom: draft, fuel: spec.tank, health: 100, odometer: 0 } } }));
  };

  const select = () => onChange({ ...save, selectedCar: selId });

  const repairCost = owned ? Math.round((100 - owned.health) * REPAIR_PRICE_PER_HP) : 0;
  const fuelCost = owned ? Math.round((spec.tank - owned.fuel) * FUEL_PRICE) : 0;

  return (
    <Page
      title="Garage"
      onBack={onBack}
      right={
        <>
          <div className="stat"><div className="label">Cash</div><div className="value money">{formatPKR(save.money)}</div></div>
          <Btn kind="primary" onClick={onDrive}>Drive the {vehicleById(save.selectedCar).name}</Btn>
        </>
      }
    >
        <div className="garage">
          <div className="panel car-list">
            {VEHICLES.map((v) => (
              <button key={v.id} className={`car-item ${v.id === selId ? 'sel' : ''}`} onMouseEnter={() => uiSound.hover()} onClick={() => { uiSound.tab(); setSelId(v.id); }}>
                <div>
                  <div className="nm">{v.name}</div>
                  <div className="in">{v.blurb}</div>
                </div>
                {save.owned[v.id] ? <div className="own">{save.selectedCar === v.id ? 'DRIVING' : 'OWNED'}</div> : <div className="pr num">{formatPKR(v.price)}</div>}
              </button>
            ))}
          </div>
          <div className="panel preview">
            <Preview spec={spec} custom={draft} />
            <div className="overlay">
              <div>
                <h3>{spec.name}</h3>
                <div className="insp">{spec.blurb} · {spec.drive} · {spec.gears.length}-speed{spec.diesel ? ' · diesel' : ''}</div>
              </div>
            </div>
            <div className="specs">
              <Spec k="Power" v={`${Math.round(spec.powerKw * 1.341 * (1 + draft.engine * 0.09))} hp`} f={(spec.powerKw * (1 + draft.engine * 0.09)) / maxStat('powerKw')} />
              <Spec k="Torque" v={`${spec.torque} Nm`} f={spec.torque / 760} />
              <Spec k="Weight" v={`${spec.mass} kg`} f={spec.mass / maxStat('mass')} />
              <Spec k="Grip" v={spec.grip.toFixed(2)} f={spec.grip / maxStat('grip')} />
            </div>
          </div>
          <div className="panel custom">
            {!owned ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h4>Purchase</h4>
                <div className="price-big">{formatPKR(spec.price)}</div>
                <p className="muted" style={{ margin: 0, fontSize: 14 }}>Choose a colour below, then buy. Earn rupees from taxi fares, deliveries and challenges.</p>
                <Btn kind="primary" disabled={save.money < spec.price} onClick={buy}>
                  {save.money < spec.price ? `Need ${formatPKR(spec.price - save.money)} more` : 'Buy this car'}
                </Btn>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {save.selectedCar !== selId ? (
                  <Btn kind="primary" onClick={select}>Drive this car</Btn>
                ) : (
                  <div className="tag ok" style={{ alignSelf: 'flex-start' }}>Your current car</div>
                )}
                <div className="svc">
                  <Btn sm disabled={repairCost === 0 || save.money < repairCost} onClick={() => onChange(spend(save, repairCost, { owned: { ...save.owned, [selId]: { ...owned, health: 100 } } }))}>
                    {repairCost ? `Repair ${formatPKR(repairCost)}` : 'No damage'}
                  </Btn>
                  <Btn sm disabled={fuelCost === 0 || save.money < fuelCost} onClick={() => onChange(spend(save, fuelCost, { owned: { ...save.owned, [selId]: { ...owned, fuel: spec.tank } } }))}>
                    {fuelCost ? `Fill tank ${formatPKR(fuelCost)}` : 'Tank full'}
                  </Btn>
                </div>
                <div className="kv">
                  <div><span>Condition</span><span>{Math.round(owned.health)}%</span></div>
                  <div><span>Fuel</span><span>{owned.fuel.toFixed(1)} / {spec.tank} L</span></div>
                  <div><span>Odometer</span><span>{owned.odometer.toFixed(1)} km</span></div>
                </div>
              </div>
            )}
            <div>
              <h4>Body paint {owned && <span>Rs 25,000</span>}</h4>
              <div className="swatches">
                {PAINTS.map((c) => (
                  <button key={c} className={`swatch ${draft.paint === c ? 'sel' : ''}`} style={{ background: c }} onClick={() => commit({ ...draft, paint: c }, owned && draft.paint !== c ? 25000 : 0)} />
                ))}
              </div>
            </div>
            <div>
              <h4>Wheels {owned && <span>Rs 60,000 · colour Rs 8,000</span>}</h4>
              <Segmented value={draft.wheelStyle} options={WHEEL_NAMES.map((n, i) => ({ v: i, label: n }))} onChange={(i) => commit({ ...draft, wheelStyle: i }, owned && draft.wheelStyle !== i ? 60000 : 0)} />
              <div className="swatches" style={{ marginTop: 8 }}>
                {WHEEL_COLORS.map((c) => (
                  <button key={c} className={`swatch ${draft.wheelColor === c ? 'sel' : ''}`} style={{ background: c }} onClick={() => commit({ ...draft, wheelColor: c }, owned && draft.wheelColor !== c ? 8000 : 0)} />
                ))}
              </div>
            </div>
            <div>
              <h4>Window tint <span>Free</span></h4>
              <Slider value={draft.tint} min={0} max={0.85} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => commit({ ...draft, tint: v })} />
            </div>
            <div>
              <h4>Suspension height {owned && <span>Rs 35,000</span>}</h4>
              <Segmented value={draft.suspension} options={[{ v: -1, label: 'Lowered' }, { v: 0, label: 'Stock' }, { v: 1, label: 'Raised' }]} onChange={(v) => commit({ ...draft, suspension: v }, owned && draft.suspension !== v ? 35000 : 0)} />
            </div>
            <div>
              <h4>Headlights {owned && <span>Rs 15,000</span>}</h4>
              <Segmented value={draft.headlight} options={[{ v: 'halogen' as const, label: 'Halogen' }, { v: 'white' as const, label: 'LED white' }, { v: 'ice' as const, label: 'Ice blue' }]} onChange={(h) => commit({ ...draft, headlight: h }, owned && draft.headlight !== h ? 15000 : 0)} />
            </div>
            <div>
              <h4>Interior {owned && <span>Rs 20,000</span>}</h4>
              <div className="swatches">
                {INTERIORS.map((c) => (
                  <button key={c} className={`swatch ${draft.interior === c ? 'sel' : ''}`} style={{ background: c }} onClick={() => commit({ ...draft, interior: c }, owned && draft.interior !== c ? 20000 : 0)} />
                ))}
              </div>
            </div>
            <div>
              <h4>Number plate (Sindh) <span>Free</span></h4>
              <input className="plate-input" maxLength={8} value={draft.plate} onChange={(e) => commit({ ...draft, plate: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })} />
            </div>
            {owned && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h4>Performance upgrades</h4>
                {(['engine', 'brakes'] as const).map((k) => {
                  const lvl = draft[k];
                  const cost = UPGRADE_COST[k][lvl + 1];
                  return (
                    <div className="upgrade" key={k}>
                      <div>
                        <div style={{ fontWeight: 600 }}>{k === 'engine' ? 'Engine tune' : 'Brake kit'}</div>
                        <div className="pips">{[1, 2, 3].map((i) => <i key={i} className={i <= lvl ? 'on' : ''} />)}</div>
                      </div>
                      <Btn sm disabled={lvl >= 3 || save.money < (cost ?? Infinity)} onClick={() => commit({ ...draft, [k]: lvl + 1 }, cost)}>
                        {lvl >= 3 ? 'Maxed' : formatPKR(cost)}
                      </Btn>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
    </Page>
  );
}

function Spec({ k, v, f }: { k: string; v: string; f: number }) {
  return (
    <div className="spec">
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      <div className="sbar"><i style={{ width: `${Math.min(100, f * 100)}%` }} /></div>
    </div>
  );
}

/** Turntable preview with studio lighting. */
function Preview({ spec, custom }: { spec: VehicleSpec; custom: Customization }) {
  const host = useRef<HTMLDivElement>(null);
  const ctx = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; car: VehicleMesh | null; raf: number } | null>(null);
  const key = useMemo(() => JSON.stringify({ id: spec.id, ...custom, plate: custom.plate }), [spec.id, custom]);

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const sky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.MeshBasicMaterial({ side: THREE.BackSide, color: '#7a8796' }));
    envScene.add(sky);
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(60, 8), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    strip.position.set(0, 25, 0);
    strip.rotation.x = Math.PI / 2;
    envScene.add(strip);
    scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);
    const key = new THREE.DirectionalLight('#ffffff', 2.4);
    key.position.set(5, 8, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    scene.add(key, new THREE.HemisphereLight('#dfe8f5', '#20262d', 0.8));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 64), new THREE.MeshStandardMaterial({ color: '#1b1d21', roughness: 0.35, metalness: 0.4 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);
    const ring = new THREE.Mesh(new THREE.RingGeometry(5.9, 6.0, 96), new THREE.MeshBasicMaterial({ color: '#e5b94f' }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    scene.add(ring);
    const c = { renderer, scene, camera, car: null as VehicleMesh | null, raf: 0 };
    ctx.current = c;
    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    let t = 0;
    const loop = () => {
      c.raf = requestAnimationFrame(loop);
      t += 0.004;
      camera.position.set(Math.sin(t) * 8.5, 2.6, Math.cos(t) * 8.5);
      camera.lookAt(0, 0.7, 0);
      renderer.render(scene, camera);
    };
    loop();
    return () => {
      cancelAnimationFrame(c.raf);
      ro.disconnect();
      c.car?.dispose();
      renderer.dispose();
      pmrem.dispose();
      el.removeChild(renderer.domElement);
    };
  }, []);

  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    let live = true;
    const show = () => {
      if (c.car) {
        c.scene.remove(c.car.root);
        c.car.dispose();
      }
      const mats = createVehicleMaterials(custom);
      const car = buildVehicleMesh(spec.body, spec, mats, 1, custom.wheelStyle, true, { lod: 0, player: false });
      car.body.position.y = custom.suspension * 0.05;
      mats.head.emissiveIntensity = 1.5;
      mats.tail.emissiveIntensity = 0.8;
      c.scene.add(car.root);
      c.car = car;
    };
    show();
    // swap in the real 3D model once it has loaded (the built-in car shows meanwhile)
    if (!getCarModel(spec.id, 'full')) loadCarModel(spec.id, 'full').then((m) => m && live && show());
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return <div ref={host} style={{ position: 'absolute', inset: 0 }} />;
}
