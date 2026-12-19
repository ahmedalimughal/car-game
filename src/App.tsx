import { useCallback, useEffect, useState } from 'react';
import { hasSave, loadSave, newSave, resetSave, writeSave, type SaveData } from './game/state/save';
import type { MissionType } from './game/missions/MissionSystem';
import type { Weather } from './game/world/Environment';
import { MainMenu } from './ui/MainMenu';
import { Garage } from './ui/Garage';
import { CareerMenu } from './ui/CareerMenu';
import { LocationSelect } from './ui/LocationSelect';
import { SettingsScreen, ControlsScreen } from './ui/Screens';
import { GameView } from './ui/GameView';
import { MenuBackdrop } from './ui/MenuBackdrop';
import { applyDisplay } from './ui/display';
import { loadMapIndex, type MapIndex } from './game/world/MapData';

export type Screen = 'menu' | 'garage' | 'career' | 'location' | 'settings' | 'controls' | 'game';

export interface LaunchOptions {
  spawn?: { x: number; z: number; heading?: number };
  mission?: MissionType;
  lesson?: string;
  weather?: Weather;
  hour?: number;
  fresh?: boolean;
}

export const REGION = 'dha-clifton';

export default function App() {
  const [screen, setScreen] = useState<Screen>('menu');
  const [save, setSave] = useState<SaveData>(() => loadSave());
  const [launch, setLaunch] = useState<LaunchOptions>({});
  const [index, setIndex] = useState<MapIndex | null>(null);
  const [mapError, setMapError] = useState('');

  useEffect(() => {
    loadMapIndex(REGION)
      .then(setIndex)
      .catch((e) => setMapError(String(e.message ?? e)));
  }, []);

  useEffect(() => applyDisplay(save.settings), [save.settings]);

  const update = useCallback((s: SaveData) => {
    setSave({ ...s });
    writeSave(s);
  }, []);

  const play = (opts: LaunchOptions) => {
    setLaunch(opts);
    setScreen('game');
  };

  const exitGame = (s: SaveData) => {
    setSave({ ...s });
    setScreen('menu');
  };

  const back = () => setScreen('menu');
  let page: JSX.Element;
  switch (screen) {
    case 'game':
      return <GameView save={save} region={REGION} launch={launch} onExit={exitGame} />;
    case 'garage':
      page = <Garage save={save} onChange={update} onBack={back} onDrive={() => play({})} />;
      break;
    case 'career':
      page = <CareerMenu save={save} onBack={back} onStart={(mission, lesson) => play({ mission, lesson })} />;
      break;
    case 'location':
      page = <LocationSelect index={index} onBack={back} onPick={(spawn, extra) => play({ spawn, ...extra })} />;
      break;
    case 'settings':
      page = (
        <SettingsScreen
          save={save}
          onChange={update}
          onBack={back}
          onReset={() => {
            const fresh = newSave();
            fresh.settings = save.settings;
            resetSave();
            update(fresh);
          }}
        />
      );
      break;
    case 'controls':
      page = <ControlsScreen save={save} onChange={update} onBack={back} />;
      break;
    default:
      page = (
        <MainMenu
          save={save}
          canContinue={hasSave() && !!save.lastPos}
          hasProgress={hasSave() && (save.stats.distanceKm > 0.2 || save.stats.missions > 0 || Object.keys(save.owned).length > 1)}
          mapError={mapError}
          index={index}
          onContinue={() => play({})}
          onNewGame={() => {
            const fresh = newSave();
            fresh.settings = save.settings;
            resetSave();
            update(fresh);
            play({ fresh: true });
          }}
          onFreeRoam={() => play({ spawn: index?.landmarks.find((l) => /sea view/i.test(l.n)) })}
          onNav={setScreen}
        />
      );
  }
  return (
    <div className="screen">
      <MenuBackdrop index={index} paused={screen === 'garage'} reducedMotion={save.settings.reducedMotion} />
      {page}
    </div>
  );
}
