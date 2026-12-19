import { useRef, useState } from 'react';
import type { Game } from '../game/Game';
import type { InputAction } from '../game/input/Input';

/** On-screen controls for phones / tablets: steering pad (left), pedals + actions (right). */
export function TouchControls({ game }: { game: Game }) {
  const [active, setActive] = useState<Record<string, boolean>>({});
  const steerRef = useRef<HTMLDivElement>(null);
  const t = game.input.touch;

  const hold = (key: 'throttle' | 'brake' | 'handbrake') => ({
    onPointerDown: (e: React.PointerEvent) => {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      if (key === 'handbrake') t.handbrake = true;
      else t[key] = 1;
      setActive((a) => ({ ...a, [key]: true }));
    },
    onPointerUp: () => {
      if (key === 'handbrake') t.handbrake = false;
      else t[key] = 0;
      setActive((a) => ({ ...a, [key]: false }));
    },
    onPointerCancel: () => {
      if (key === 'handbrake') t.handbrake = false;
      else t[key] = 0;
      setActive((a) => ({ ...a, [key]: false }));
    },
  });
  const tap = (a: InputAction) => ({ onPointerDown: () => game.input.trigger(a) });

  const steer = (e: React.PointerEvent) => {
    const el = steerRef.current!;
    const r = el.getBoundingClientRect();
    t.steer = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2.2));
  };

  return (
    <div className="touch">
      <div
        ref={steerRef}
        className="tbtn"
        style={{ left: 24, bottom: 250, width: 230, height: 84 }}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          steer(e);
        }}
        onPointerMove={(e) => e.buttons && steer(e)}
        onPointerUp={() => (t.steer = 0)}
        onPointerCancel={() => (t.steer = 0)}
      >
        STEER
      </div>
      <div className={`tbtn ${active.throttle ? 'active' : ''}`} style={{ right: 30, bottom: 300 }} {...hold('throttle')}>GAS</div>
      <div className={`tbtn ${active.brake ? 'active' : ''}`} style={{ right: 120, bottom: 290 }} {...hold('brake')}>BRAKE</div>
      <div className={`tbtn small ${active.handbrake ? 'active' : ''}`} style={{ right: 210, bottom: 300 }} {...hold('handbrake')}>HAND</div>
      <div className="tbtn small" style={{ right: 20, top: 120 }} {...tap('camera')}>CAM</div>
      <div className="tbtn small" style={{ right: 80, top: 120 }} {...tap('map')}>MAP</div>
      <div className="tbtn small" style={{ right: 140, top: 120 }} {...tap('pause')}>PAUSE</div>
      <div className="tbtn small" style={{ right: 200, top: 120 }} {...tap('lights')}>LGT</div>
      <div
        className="tbtn small"
        style={{ right: 260, top: 120 }}
        onPointerDown={() => (t.horn = true)}
        onPointerUp={() => (t.horn = false)}
      >
        HORN
      </div>
    </div>
  );
}
