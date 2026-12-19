import { MISSION_INFO, SCHOOL_LESSONS, type MissionType } from '../game/missions/MissionSystem';
import { formatPKR, type SaveData } from '../game/state/save';
import { Page } from './Screens';
import { Icon, missionIconName } from './icons';
import { JOB_PAY } from './PauseMenu';
import { uiSound } from './uiSound';

interface Props {
  save: SaveData;
  onBack(): void;
  onStart(mission: MissionType, lesson?: string): void;
}

const JOBS: MissionType[] = ['taxi', 'delivery', 'parking', 'timetrial', 'coastal'];

export function CareerMenu({ save, onBack, onStart }: Props) {
  const passed = SCHOOL_LESSONS.filter((l) => save.school[l.id]).length;
  const start = (m: MissionType, lesson?: string) => {
    uiSound.select();
    onStart(m, lesson);
  };
  return (
    <Page
      title="Career"
      onBack={onBack}
      right={
        <>
          <div className="stat"><div className="label">Cash</div><div className="value money">{formatPKR(save.money)}</div></div>
          <div className="stat"><div className="label">Missions passed</div><div className="value">{save.stats.missions}</div></div>
          <div className="stat"><div className="label">Total earned</div><div className="value">{formatPKR(save.stats.earnings)}</div></div>
        </>
      }
    >
      <div className="section-title">Jobs board</div>
      <div className="cards">
        {JOBS.map((j) => (
          <button key={j} className="card" onMouseEnter={() => uiSound.hover()} onClick={() => start(j)}>
            <div className="card-top">
              <Icon name={missionIconName(j)} />
              <span className="tag money">{JOB_PAY[j]}</span>
            </div>
            <h3>{MISSION_INFO[j].title}</h3>
            <p>{MISSION_INFO[j].desc}</p>
          </button>
        ))}
      </div>
      <div className="section-title" style={{ marginTop: 24 }}>
        Driving school · {passed} / {SCHOOL_LESSONS.length} passed{passed === SCHOOL_LESSONS.length ? ' · Licence earned' : ''}
      </div>
      <div className="cards">
        {SCHOOL_LESSONS.map((l) => (
          <button key={l.id} className="card" onMouseEnter={() => uiSound.hover()} onClick={() => start('school', l.id)}>
            <div className="card-top">
              <Icon name="cap" />
              <span className={`tag ${save.school[l.id] ? 'ok' : 'money'}`}>{save.school[l.id] ? 'Passed' : JOB_PAY.school}</span>
            </div>
            <h3>{l.title}</h3>
            <p>{l.text}</p>
          </button>
        ))}
      </div>
    </Page>
  );
}
